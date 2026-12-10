#!/bin/sh
# Breaks one rule of design A's prototype (./a) at a time and checks that a test notices it: the random histories of
# sim.mjs (400, fixed seeds) or the scenarios of scenarios.test.mjs. SYNC-DESIGN 9.5: run by hand after a change to
# the rules.   bash test/unit/sync-sim/mutants.sh      (MUTANT_HISTORIES=2000 for more histories per mutant)
# From the design work (sync-design/work-A/proto/mutants.sh), changed in two ways: the sources are copied into a
# folder made by mktemp -d and broken there, never in the checkout; and it ends with a verdict.
# Three mutants survive on the prototype, and they are known: each breaks a rule of the page's engine (when an upload
# may be repeated, what a refused upload means, two tabs), which neither the histories nor the scenarios drive. They
# are named below. The script exits non-zero when any other mutant survives, a pattern is no longer found, or the
# unbroken copy already fails.
set -u
HERE=$(cd "$(dirname "$0")" && pwd) || exit 2
SRC=$HERE/a
TMP=$(mktemp -d "${TMPDIR:-/tmp}/sync-sim-mutants.XXXXXX") || exit 2
trap 'rm -rf "$TMP"' EXIT
trap 'exit 130' INT TERM
HISTORIES=${MUTANT_HISTORIES:-400}
KNOWN='an upload is repeated before the earlier one is settled
a refused upload still counts as sent
two tabs: a changed chat of another tab does not cancel a delete'
n=0; bad=0; caught=0; known=0

copy() { mkdir -p "$1" && cp "$SRC/rules.mjs" "$SRC/model.mjs" "$SRC/sim.mjs" "$SRC/scenarios.test.mjs" "$1/"; }
# How many histories and how many scenarios fail in a folder ("crash" when a run gave no count).
check() {
  h=$(cd "$1" && node sim.mjs "$HISTORIES" 1 2>/dev/null | tail -1 | sed -n -E 's/.*"failed":([0-9]+).*/\1/p')
  s=$(cd "$1" && node --test scenarios.test.mjs 2>/dev/null | sed -n -E 's/^# fail ([0-9]+)$/\1/p')
  echo "${h:-crash} ${s:-crash}"
}

copy "$TMP/control"
set -- $(check "$TMP/control")
if [ "$1" != 0 ] || [ "$2" != 0 ]; then
  echo "the unbroken prototype already fails ($1 of $HISTORIES histories, $2 scenarios): no mutant can be judged"; exit 2
fi
echo "unbroken: 0 of $HISTORIES histories fail; 0 scenarios fail"

run() {
  name=$1; file=$2; old=$3; new=$4; n=$((n + 1)); dir=$TMP/m$n
  copy "$dir"
  if ! OLD="$old" NEW="$new" FILE="$dir/$file" node -e 'const fs = require("fs"), f = process.env.FILE, s = fs.readFileSync(f, "utf8"); if (!s.includes(process.env.OLD)) process.exit(1); fs.writeFileSync(f, s.replace(process.env.OLD, process.env.NEW));'; then
    printf '%-84s pattern not found in %s\n' "$name" "$file"; bad=$((bad + 1)); rm -rf "$dir"; return
  fi
  set -- $(check "$dir"); h=$1; s=$2
  if [ "$h" = 0 ] && [ "$s" = 0 ]; then
    if printf '%s\n' "$KNOWN" | grep -qxF "$name"; then verdict='survives (known: a rule of the page engine)'; known=$((known + 1))
    else verdict='SURVIVES'; bad=$((bad + 1)); fi
  else
    verdict=caught; caught=$((caught + 1))
    if printf '%s\n' "$KNOWN" | grep -qxF "$name"; then verdict='caught (listed as a known survivor: take it off the list)'; fi
  fi
  printf '%-84s %s of %s histories fail; %s scenarios fail: %s\n' "$name" "$h" "$HISTORIES" "$s" "$verdict"
  rm -rf "$dir"
}

run "a changed chat is replaced by the server's copy" rules.mjs "return isDirty(local) ? 'merge' : 'take';" "return 'take';"
run "two different conversations: the server's wins, no copy" rules.mjs "      else fork = true;" "      else v = S[k];"
run "the server writes a chat without looking at the base" model.mjs "if (cur ? base !== cur : tomb ? base !== tomb : !!base) {" "if (false) {"
run "the server deletes without looking at the base" model.mjs "if (base !== cur) { conflicts.push(clone(this.files[id])); continue; }" ""
run "the server writes settings without looking at the base" model.mjs "if ((cur ? cur.rev : 0) !== base) return { status: 409, rev: cur.rev, by: cur.by, data: clone(cur.data) };" ""
run "settings: the server's copy replaces this device's" rules.mjs "const merged = merge3(base ? strip(base) : undefined, strip(mine), strip(theirs), '', ctx);" "const merged = strip(theirs);"
run "a record that waits for a busy chat is forgotten" model.mjs "else if (act === 'defer') local._behind = rec.rev;" "else if (act === 'defer') {}"
run "a waiting delete forgets what the person deleted" rules.mjs "return c._rev || c._sent || c._behind ? { base: c._rev || 0, ...(c._sent ? { sent: c._sent } : {}) } : null;" "return c._rev ? { base: c._rev } : null;"
run "counters: equal numbers count as nothing to add" rules.mjs "if (!counts && eq(m, t)) return t;" "if (eq(m, t)) return t;"
run "a key that is only on this device is dropped" rules.mjs "  if (t === undefined) return m;" ""
run "an upload is repeated before the earlier one is settled" model.mjs "if (st.sent || st.chats.some(c => c._sent) || Object.values(st.del).some(d => d.sent)) this.pull();" ""
run "a refused upload still counts as sent" model.mjs "if (c) delete c._sent; }      // refused: it did not arrive" "}"
run "a task result is not joined: this device's version replaces it" rules.mjs "      else if (k === 'messages' && taskAdded) { v = [...sm, ...lm.slice(n)]; dirty = true; }" "      else if (k === 'messages' && taskAdded) { v = lm; dirty = true; }"
run "counters: a counter that is not there keeps the other side's whole number" rules.mjs "{ const v = mergeCount(get(b, k), get(m, k), get(t, k), ctx); if (v !== undefined) out[k] = v; }" "{ const v = get(t, k) === undefined ? get(m, k) : get(m, k) === undefined ? get(t, k) : mergeCount(get(b, k), get(m, k), get(t, k), ctx); if (v !== undefined) out[k] = v; }"
run "a slim copy counts as changed" rules.mjs "if (c._slim) b.messages = c._slim; return" "return"
run "storage: an unsent chat may be stored without its attachments" rules.mjs "  const safe = c => !isUnsent(c) && !c._behind;" "  const safe = c => true;"
run "two tabs: a record of another tab is not folded in" model.mjs "if (R.foldRescue(this.st, clone(this.disk.rescue[tab]), () => uid(), this.busy, tab === writer)) done.push(tab);" "done.push(tab);"
run "two tabs: the record of the snapshot's writer is not taken first" model.mjs ".sort((a, b) => (b === writer) - (a === writer));" ".sort((a, b) => (a === writer) - (b === writer));"
run "two tabs: a changed chat of another tab does not cancel a delete" rules.mjs "    delete st.del[t.id];                                                 // changed in one tab, deleted in another: the change stays" ""
run "two tabs: the copy here always stays, the other becomes a copy" rules.mjs "  const [lo, hi] = later(t, m) ? [m, t] : [t, m];" "  const [lo, hi] = [t, m];"
run "two tabs: a record is folded while a reply is written into its chat" rules.mjs "  if (waits) return null;" ""
run "storage full: the record of the same tab is merged like another tab's" model.mjs "this.busy, tab === writer)) done.push(tab);" "this.busy, false)) done.push(tab);"
run "a chat that only waits to be sent again in the current form counts as unsent work" rules.mjs "export const isUnsent = c => isDirty(c._send === 'form' ? { ...c, _send: undefined } : c);" "export const isUnsent = c => isDirty(c);"
run "storage full: a delete in the record of the same tab is weighed like another tab's" rules.mjs "    if (sameTab) { if (m) st.chats.splice(st.chats.indexOf(m), 1); st.del[id] = d; continue; }" ""

echo "$n mutants: $caught caught, $known known survivors (page rules), $bad other survivors or patterns not found"
[ "$bad" -eq 0 ]
