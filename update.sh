#!/usr/bin/env bash
# Keeps Sleutel on this server up to date with GitHub. install.sh puts this script in place as
# /usr/local/sbin/sleutel-update, and its timer (sleutel-update.timer) runs it every hour or every day.
#
# Usage:  sleutel-update            fetch the newest version and install it when it is newer (what the timer runs)
#         sleutel-update --check    fetch the newest version and say what would happen; nothing is installed
#         sleutel-update --status   say what the last run found and did
#
# A run fetches the branch (main) of the repository on GitHub into a clone of its own, /var/lib/sleutel/update/src,
# so a checkout of yours on this server is never touched, and a change in it never stops an update. The newest
# version is installed only when it follows from the one that runs (its history goes through it). After a force
# push on GitHub nothing is installed: run bash install.sh by hand in the checkout you choose. A version is installed
# by the install.sh of that version: with --page when only the page changed (web/ and index.html), not at all when only
# the Sleutel clients changed (clients/ but for clients/VERSION; it is written down as what runs), and otherwise
# with the options of INSTALL_ARGS. When install.sh does not end with "Done.", the version that ran before is
# installed again the same way (by the next run, when this one is stopped on that way back), and the version that
# failed is not tried again; a newer one is. A version whose install was stopped twice before it ended is not tried
# again either, and a way back to the version before that was stopped twice is not started again: then nothing is
# installed until bash install.sh is run by hand.
#
# Settings, one NAME=value per line, in /etc/sleutel/update.env (install.sh writes it; only root may change it).
# What is not there is what is in brackets here.
#   REMOTE        the repository (https://github.com/IvenGe/sleutel.git)
#   BRANCH        its branch (main)
#   WHEN          hourly, daily or off (hourly). Off: nothing is fetched or installed. install.sh sets the timer.
#   INSTALL_ARGS  the options install.sh gets for a full install: --no-dev, or none (none). Anything else stops the run.
#   VERIFY        1: only a version whose signature git verify-commit accepts, with the keys of root, is installed (0)
#   HTML          the folder nginx serves; the state of the updates goes to sleutel/update.json in it, for the page
#
# While a device is paired with this server (README: Paired devices), a run behaves as with VERIFY=1, whatever
# update.env says: a version without such a signature is not installed, as a new page could use what those devices
# allow. Whether one is paired, the running API says (docker exec sleutel_api reads paired/count in its data folder);
# when it cannot be asked, the answer of the last run that could ask it counts (/var/lib/sleutel/update/paired).
#
# What the last run found and did is in /var/lib/sleutel/update/status.json; what the last 10 runs said, and what
# install.sh said in them, is in /var/lib/sleutel/update/runs. While install.sh or another update runs, a run does
# nothing. The exit status is 1 when an install failed or GitHub could not be asked, and 0 otherwise.
set -euo pipefail

MODE=run
[ $# -le 1 ] || { echo "Give one option at most. See: sleutel-update --help"; exit 1; }
case "${1:-}" in
  "") ;;
  --check) MODE=check ;;
  --status) MODE=status ;;
  -h|--help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"; exit 0 ;;
  *) echo "Unknown option $1. See: sleutel-update --help"; exit 1 ;;
esac
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }

# For the tests of this script (test/install/update.test.js): everything it writes on this machine then goes under
# that folder, as for install.sh. On a server this is not set.
ROOT=${SLEUTEL_TEST_ROOT:-}
UPD=$ROOT/var/lib/sleutel/update      # all that is the updater's own: its clone, what is installed, the status, the logs
SRC=$UPD/src
RUNS=$UPD/runs
ENVF=$ROOT/etc/sleutel/update.env
LOCK=$ROOT/run/sleutel-update.lock    # install.sh takes the same lock
KEEP_LOGS=10

# git never asks for a password here: a run with nobody to answer would wait for good.
export GIT_TERMINAL_PROMPT=0
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE

LOG=""; LOCKED=0; STATUSED=0; LATEST=""; WRONG=""

# --------------------------------------------------------------------------------------------- saying and keeping

# A line for whoever runs this, and for the log of the run.
say() { [ -z "$LOG" ] || printf '%s\n' "$*" >> "$LOG"; printf '%s\n' "$*" 2>/dev/null || true; }
# The first line of a file without spaces, or nothing when it is not there.
first_line() { [ ! -f "$1" ] || head -n 1 "$1" | tr -d '[:space:]'; }
# A file of the updater, replaced in one step: a run that stops half-way, or a disk that is full, never leaves half a
# file. False when it could not be written; the file is then as it was.
put() {
  local tmp
  tmp=$(mktemp "$1.XXXXXX") || return 1
  { printf '%s\n' "$2" > "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$1"; } 2>/dev/null || { rm -f "$tmp"; return 1; }
}
# The first seven characters of a commit, and what follows it (+local).
short() { local c=${1%%+*}; printf '%s' "${c:0:7}"; [[ $1 != *+* ]] || printf '+%s' "${1#*+}"; }
# The address of the repository without a name and password in it, if it has those.
shown() { sed -E 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/@[:space:]]*@#\1#g'; }
remote() { shown <<<"$REMOTE"; }
# The last line that is not empty.
last_line() { printf '%s\n' "$1" | sed -n '/[^[:space:]]/h; ${x;p}'; }
# A text as a JSON string; nothing gives null. Control characters go: they are no use on a page.
json() {
  local s=$1
  [ -n "$s" ] || { printf 'null'; return 0; }
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\t'/ }; s=${s//$'\r'/}; s=${s//$'\n'/\\n}
  s=$(printf '%s' "$s" | tr -d '\000-\037\177')
  printf '"%s"' "$s"
}
# The newest version of the branch that a fetch has seen, or nothing.
seen() {
  [ -d "$SRC/.git" ] && [ -z "$WRONG" ] || return 0
  git -C "$SRC" rev-parse --verify -q "refs/remotes/origin/$BRANCH^{commit}" 2>/dev/null || true
}

# The status: what this run found and did, for --status, and a copy of it for the page (<HTML>/sleutel/update.json).
#   result   up-to-date | updated | failed | refused | skipped (a newer version was not installed: it failed before,
#            or only --check ran) | error (GitHub could not be asked, or the settings are wrong) | off
write_status() {
  local result=$1 message=$2 now updated latest tmp text
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  updated=$(sed -n 's/^  "updatedAt": "\([0-9TZ:-]*\)",\{0,1\}$/\1/p' "$UPD/status.json" 2>/dev/null | head -n 1 || true)
  [ "$result" != updated ] || updated=$now
  latest=${LATEST:-$(seen)}
  text=$(
    echo "{"
    echo "  \"auto\": $([ "$WHEN" = off ] && echo false || echo true),"
    echo "  \"when\": $(json "$WHEN"),"
    echo "  \"remote\": $(json "$(remote)"),"
    echo "  \"branch\": $(json "$BRANCH"),"
    echo "  \"installed\": $(json "$(first_line "$UPD/installed")"),"
    echo "  \"latest\": $(json "$latest"),"
    echo "  \"checkedAt\": $(json "$now"),"
    echo "  \"updatedAt\": $(json "$updated"),"
    echo "  \"result\": $(json "$result"),"
    echo "  \"message\": $(json "$message"),"
    echo "  \"failed\": $(json "$(first_line "$UPD/failed")")"
    echo "}"
  )
  # Written whole or not at all: on a full disk the status of the run before stays, and so does the page's copy.
  tmp=""
  if ! { mkdir -p "$UPD" && tmp=$(mktemp "$UPD/.status.json.XXXXXX") && printf '%s\n' "$text" > "$tmp" && chmod 644 "$tmp" &&
         mv -f "$tmp" "$UPD/status.json"; } 2>/dev/null; then
    [ -z "$tmp" ] || rm -f "$tmp"
    printf '%s\n' "!! $UPD/status.json could not be written (is the disk full?): it still says what an earlier run found." >&2
    return 1
  fi
  STATUSED=1
  [ -n "$HTML" ] || return 0
  if [ ! -d "$HTML/sleutel" ]; then say "!! There is no $HTML/sleutel (HTML in $ENVF), so the page cannot show the state of the updates."; return 0; fi
  tmp=""
  { tmp=$(mktemp "$HTML/sleutel/.update.json.XXXXXX") && cp "$UPD/status.json" "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$HTML/sleutel/update.json"; } 2>/dev/null \
    || { [ -z "$tmp" ] || rm -f "$tmp"; say "!! $HTML/sleutel/update.json could not be written: the page shows what an earlier run found."; }
}

# The end of a run: the status, the same words for whoever runs this, and the exit status.
finish() { write_status "$1" "$2"; say "$2"; exit "$3"; }

# A run that stops where this script has no words for it still leaves a status that says so.
on_exit() {
  local code=$?
  set +e; trap '' INT TERM
  rm -rf "$SRC.new" 2>/dev/null
  [ "$LOCKED" = 0 ] || [ "$STATUSED" = 1 ] || write_status error "sleutel-update stopped before it was done (exit status $code)${LOG:+; what it said is in $LOG}. The next run tries again."
}
on_err() { [ "$BASHPID" != "$$" ] || say "!! sleutel-update stopped: line $2 did not work (exit status $1)."; }

# --------------------------------------------------------------------------------------------------- --status

# The status in plain words.
show_status() {
  local f=$UPD/status.json when updated failed installed latest
  if [ ! -f "$f" ]; then
    echo "sleutel-update has not run on this server yet."
    echo "Its settings are in $ENVF; what it does: sleutel-update --help"
    return 0
  fi
  when=$(text when)
  if [ "$(field auto)" = false ]; then echo "Automatic updates: off (WHEN=off in $ENVF)"
  else echo "Automatic updates: $when, from $(text remote), branch $(text branch)"; fi
  installed=$(text installed); latest=$(text latest)
  echo "Installed:         ${installed:-not known}"
  echo "Newest on GitHub:  ${latest:-not known}"
  echo "Last run:          $(at "$(text checkedAt)"): $(words "$(text result)")"
  updated=$(text updatedAt)
  echo "Last update:       $([ -n "$updated" ] && at "$updated" || echo 'none by sleutel-update yet')"
  failed=$(text failed)
  [ -z "$failed" ] || echo "Not tried again:   $failed (installing it failed)"
  echo
  text message; echo
  echo
  echo "What the last runs said, and what install.sh said in them: $RUNS"
}
# A field of the status as it is written there, and a string field as text.
field() { sed -n "s/^  \"$1\": //p" "$UPD/status.json" | head -n 1; }
text() {
  local s; s=$(field "$1")
  [[ $s =~ ^\"(.*)\",?$ ]] || return 0
  s=${BASH_REMATCH[1]}; s=${s//\\\\/$'\001'}; s=${s//\\\"/\"}; s=${s//\\n/$'\n'}; s=${s//$'\001'/\\}
  printf '%s' "$s"
}
at() { date -d "$1" '+%Y-%m-%d %H:%M %Z' 2>/dev/null || echo "$1"; }
words() {
  case "$1" in
    up-to-date) echo "up to date" ;; updated) echo "updated" ;; failed) echo "an update failed" ;;
    refused) echo "the newest version was refused" ;; skipped) echo "the newest version was not installed" ;;
    error) echo "GitHub could not be asked" ;; off) echo "automatic updates are off" ;; *) echo "$1" ;;
  esac
}

if [ $MODE = status ]; then show_status; exit 0; fi

# ------------------------------------------------------------------------------------------------ paired devices

# Whether devices are paired with this server (README: Paired devices, updates). The API keeps their number in
# paired/count of its data folder (api/lib/paired.js), raised before a device can be used and lowered once it is gone.
# It is read in the running sleutel_api with docker exec, as install.sh asks that container for DEV_EMAIL: no network,
# and a script that only reads. An API from before paired devices has no paired folder: none is paired. A paired folder
# without a count is no answer. Each answer is kept in $UPD/paired with its time, and when the API cannot be asked (it
# is down, Docker is, or it gives no answer), the last one counts. PAIRED: the number, or nothing when none is known;
# PAIRED_AT: the time of that last answer, when it is the one that counts.
PAIRED=""; PAIRED_AT=""
ask_paired() {
  local out rc=0 n="" at=""
  out=$(timeout -k 5 30 docker exec sleutel_api sh -c 'd="${DATA_DIR:-/data}/paired"; if [ -f "$d/count" ]; then head -n 1 "$d/count"; elif [ -e "$d" ]; then exit 3; else echo 0; fi' 2>/dev/null) || rc=$?
  out=${out//[[:space:]]/}
  if [ $rc = 0 ] && [[ $out =~ ^[0-9]{1,9}$ ]]; then
    PAIRED=$((10#$out)); PAIRED_AT=""
    put "$UPD/paired" "$PAIRED $(date -u +%Y-%m-%dT%H:%M:%SZ)" || say "!! $UPD/paired could not be written: a later run that cannot ask the API does not know this answer."
    return 0
  fi
  [ ! -f "$UPD/paired" ] || read -r n at < "$UPD/paired" || true
  if [[ $n =~ ^[0-9]{1,9}$ ]]; then PAIRED=$((10#$n)); PAIRED_AT=$at; fi
  return 0
}

# --------------------------------------------------------------------------------------------------- the settings

REMOTE=https://github.com/IvenGe/sleutel.git; BRANCH=main; WHEN=hourly; INSTALL_ARGS=""; VERIFY=0; HTML=""
# The file is read, never run. It decides what runs as root, so one that others may change is not used at all.
read_settings() {
  local line name value words word
  [ -e "$ENVF" ] || return 0
  if [ -n "$(find "$ENVF" -maxdepth 0 -perm /022 2>/dev/null)" ] || { [ -z "$ROOT" ] && [ "$(stat -c %u "$ENVF")" != 0 ]; }; then
    WRONG="$ENVF may be changed by others than root, and it decides what runs as root, so it is not used and nothing was fetched or installed. Make it root's alone: chown root:root $ENVF; chmod 644 $ENVF"
    return 0
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*(REMOTE|BRANCH|WHEN|INSTALL_ARGS|VERIFY|HTML)[[:space:]]*=[[:space:]]*(.*)$ ]] || continue
    name=${BASH_REMATCH[1]}; value=${BASH_REMATCH[2]}
    value=${value%"${value##*[![:space:]]}"}
    if [[ $value =~ ^\"(.*)\"$ ]] || [[ $value =~ ^\'(.*)\'$ ]]; then value=${BASH_REMATCH[1]}; fi
    [ -z "$value" ] || printf -v "$name" '%s' "$value"
  done < "$ENVF"
  case "$WHEN" in hourly|daily|off) ;; *) WRONG="WHEN=$WHEN in $ENVF must be hourly, daily or off. Nothing was fetched or installed." ;; esac
  case "$VERIFY" in 0|1) ;; *) WRONG=${WRONG:-"VERIFY=$VERIFY in $ENVF must be 0 or 1. Nothing was fetched or installed."} ;; esac
  { [[ $BRANCH != -* ]] && git check-ref-format --branch "$BRANCH" >/dev/null 2>&1; } \
    || WRONG=${WRONG:-"BRANCH=$BRANCH in $ENVF is not the name of a branch. Nothing was fetched or installed."}
  [[ $REMOTE != -* ]] || WRONG=${WRONG:-"REMOTE=$REMOTE in $ENVF is not the address of a repository. Nothing was fetched or installed."}
  # Each word goes to install.sh as it is (never as shell code). install.sh takes a word that is no option for the AUD
  # tag of the sign-in, and --page, --nginx or --help would make every update something else than a full install:
  # --no-dev is the one option a full install gets.
  read -r -a words <<<"$INSTALL_ARGS"
  for word in ${words[@]+"${words[@]}"}; do
    [ "$word" = --no-dev ] || WRONG=${WRONG:-"INSTALL_ARGS=$INSTALL_ARGS in $ENVF may hold --no-dev and nothing else. Nothing was fetched or installed."}
  done
}

# ------------------------------------------------------------------------------------------- GitHub and the clone

# The clone is the updater's alone: made on the first run, and fetched into on every run after it.
get_clone() {
  local why rc=0
  if [ -d "$SRC/.git" ] && git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
    # Root's alone: REMOTE may hold a name and password, and .git/config has it.
    chmod 700 "$SRC"
    # A run that was killed (SIGKILL, a power cut) can leave the lock files of git behind, and git then refuses every
    # fetch and checkout after it. Only this script uses the clone, and this run holds the lock: none is in use.
    find "$SRC/.git" -name '*.lock' -type f -delete 2>/dev/null || true
    [ "$(git -C "$SRC" remote get-url origin 2>/dev/null || true)" != "$REMOTE" ] || return 0
    say "the clone now fetches from $(remote)"
    git -C "$SRC" remote set-url origin "$REMOTE" 2>/dev/null || git -C "$SRC" remote add origin "$REMOTE"
    return 0
  fi
  rm -rf "$SRC" "$SRC.new"
  say "making a clone of $(remote) in $SRC (only sleutel-update uses it)"
  # A git that does not stop when it is told to is killed 30 seconds after that.
  why=$(timeout -k 30 300 git clone --quiet --no-checkout -- "$REMOTE" "$SRC.new" 2>&1) || rc=$?
  [ -z "$why" ] || shown <<<"$why" >> "$LOG"
  if [ $rc = 0 ]; then chmod 700 "$SRC.new"; mv "$SRC.new" "$SRC"; return 0; fi
  rm -rf "$SRC.new"
  unreachable $rc "$why"
}

fetch_branch() {
  local why rc=0
  why=$(timeout -k 30 300 git -C "$SRC" fetch --quiet --no-tags origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" 2>&1) || rc=$?
  [ -z "$why" ] || shown <<<"$why" >> "$LOG"
  [ $rc = 0 ] || unreachable $rc "$why"
  LATEST=$(git -C "$SRC" rev-parse --verify "refs/remotes/origin/$BRANCH^{commit}")
}

unreachable() {
  local line
  line=$(last_line "$2" | shown)
  case "$1" in 124|137) line="it did not answer within 5 minutes" ;; esac
  finish error "$(remote) could not be reached, or has no branch $BRANCH (git: ${line:-no answer}). Nothing was installed; the next run tries again." 1
}

# ------------------------------------------------------------------------------------------------------ deciding

# What to do with the newest version. Sets WHAT (up-to-date, refused, skipped, clients or install), WHY, and PAGE (1:
# the page alone changed). clients: only the Sleutel clients changed, which this server does not run. INSTALLED is what install.sh wrote down at its last full run (or this script, after it
# installed the page alone): a commit, with +local when the checkout it ran from had changes of its own; BASE is that
# commit, or nothing when it is not known.
decide() {
  local rc
  ask_paired
  INSTALLED=$(first_line "$UPD/installed")
  BASE=${INSTALLED%%+*}
  [[ $BASE =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || BASE=""
  FAILED=$(first_line "$UPD/failed")
  PAGE=0
  # A version that failed and runs now after all, or that what runs follows from, is behind: it need not be named.
  if [ -n "$FAILED" ] && [ -n "$BASE" ] && git -C "$SRC" merge-base --is-ancestor "$FAILED" "$BASE" >/dev/null 2>&1; then
    rm -f "$UPD/failed"; FAILED=""
  fi
  if [ -n "$BASE" ] && [ "$BASE" = "$LATEST" ]; then
    WHAT=up-to-date; WHY="Up to date: $(short "$LATEST") is the newest version on $BRANCH."
    [ "$INSTALLED" = "$BASE" ] || WHY="$WHY What runs has local changes on top of it."
    return 0
  fi
  if [ -n "$BASE" ]; then
    rc=0; git -C "$SRC" merge-base --is-ancestor "$BASE" "$LATEST" >>"$LOG" 2>&1 || rc=$?
    if [ $rc = 1 ] && git -C "$SRC" merge-base --is-ancestor "$LATEST" "$BASE" >/dev/null 2>&1; then
      WHAT=refused; WHY="$BRANCH was set back on GitHub to $(short "$LATEST"), a version before the one that runs ($(short "$INSTALLED")). Nothing was installed. To go back to it, run bash install.sh by hand in a checkout of it."
      return 0
    elif [ $rc = 1 ]; then
      WHAT=refused; WHY="The newest version on $BRANCH ($(short "$LATEST")) does not follow from the installed one ($(short "$INSTALLED")): the history on GitHub was rewritten. Nothing was installed. To choose what runs, run bash install.sh by hand in the checkout you want."
      return 0
    elif [ $rc != 0 ]; then
      WHAT=refused; WHY="The installed version ($(short "$INSTALLED")) is not on $BRANCH of $(remote), so whether the newest one ($(short "$LATEST")) follows from it is not known. Nothing was installed. To choose what runs, run bash install.sh by hand in the checkout you want."
      return 0
    fi
  fi
  if [ -n "$FAILED" ] && [ "$FAILED" = "$LATEST" ]; then
    WHAT=skipped; WHY="Installing $(short "$LATEST"), the newest version on $BRANCH, failed before, so it is not tried again; a newer version will be."
    return 0
  fi
  if [ "$VERIFY" = 1 ] && ! git -C "$SRC" verify-commit "$LATEST" >>"$LOG" 2>&1; then
    WHAT=refused; WHY="$(short "$LATEST"), the newest version on $BRANCH, has no signature that git verify-commit accepts with the keys of root (VERIFY=1 in $ENVF). Nothing was installed."
    return 0
  fi
  # Devices are paired: as with VERIFY=1 (see ask_paired). The words of the first sentence are those the page reads.
  if [ "${PAIRED:-0}" -gt 0 ] && ! git -C "$SRC" verify-commit "$LATEST" >>"$LOG" 2>&1; then
    WHAT=refused
    WHY="$(short "$LATEST"), the newest version on $BRANCH, has no signature that git verify-commit accepts with the keys of root. Devices are paired with this server, so only signed versions are installed (README: Paired devices, updates). Nothing was installed. To let it update by itself again, sign the commits of $BRANCH and import that public key into the GnuPG keyring of root on this server; to install this version anyway, run bash install.sh by hand in a checkout of it."
    [ -z "$PAIRED_AT" ] || WHY="$WHY The API could not be asked now: what it said last ($(at "$PAIRED_AT")) counts."
    return 0
  fi
  WHAT=install
  # With local changes on top of what runs, what differs from the new version beside the page is not known.
  if [ -n "$BASE" ] && [ "$INSTALLED" = "$BASE" ]; then
    if clients_only; then WHAT=clients; elif page_only; then PAGE=1; fi
  fi
  return 0
}

# Did only the Sleutel clients change (clients/, but for clients/VERSION, the client version the API names)? Nothing of
# them runs on the server: install.sh builds no image from them and starts nothing of them.
clients_only() {
  local changed f
  changed=$(git -C "$SRC" diff --no-renames --name-only "$BASE" "$LATEST") || return 1
  [ -n "$changed" ] || return 1
  while IFS= read -r f; do
    [[ $f == clients/* && $f != clients/VERSION ]] || return 1
  done <<<"$changed"
}

# Did only the page change between what runs and the newest version: web/ and index.html?
page_only() {
  local changed f
  changed=$(git -C "$SRC" diff --no-renames --name-only "$BASE" "$LATEST") || return 1
  while IFS= read -r f; do
    [ -z "$f" ] || [[ $f == web/* || $f == index.html ]] || return 1
  done <<<"$changed"
}

how() { [ "$1" = 1 ] && echo "the page only, install.sh --page" || echo "everything, install.sh${INSTALL_ARGS:+ $INSTALL_ARGS}"; }

# ---------------------------------------------------------------------------------------------------- installing

# Installs a version with its own install.sh, the way $2 says (1: the page only). True when install.sh ended with
# status 0 and "Done."; SAID then holds its last 5 lines, and WENT what went wrong. NOCO is 1 when the version could
# not even be checked out in the clone: install.sh did not run, and nothing changed on the server.
install_version() {
  local commit=$1 args=() start
  SAID=""; WENT=""; NOCO=0
  if [ "$2" = 1 ]; then args=(--page); else read -r -a args <<<"$INSTALL_ARGS"; fi
  if ! { git -C "$SRC" -c advice.detachedHead=false checkout --quiet --force --detach "$commit" &&
         git -C "$SRC" reset --quiet --hard "$commit" && git -C "$SRC" clean -ffdxq; } >>"$LOG" 2>&1; then
    WENT="it could not be checked out in $SRC"; NOCO=1; return 1
  fi
  say "== $(short "$commit"): install.sh${args[*]:+ ${args[*]}} runs now; what it says goes to $LOG"
  start=$(stat -c %s "$LOG")
  # install.sh knows that this run holds the lock; the lock stays taken while it runs. What it says goes to the log
  # alone, so it carries on when whoever reads what this script says goes away.
  local rc=0
  ( trap - PIPE; SLEUTEL_UPDATE_HELD=1 exec bash "$SRC/install.sh" "${args[@]}" ) >>"$LOG" 2>&1 </dev/null || rc=$?
  SAID=$(tail -c +$((start + 1)) "$LOG" | sed '/^[[:space:]]*$/d' | tail -n 5)
  if [ $rc != 0 ]; then WENT="install.sh stopped with exit status $rc"
  elif [[ $(tail -c +$((start + 1)) "$LOG" | tail -n 1) != Done.* ]]; then WENT='install.sh did not end with "Done."'
  else
    if [ "$(first_line "$UPD/installed")" != "$commit" ]; then
      put "$UPD/installed" "$commit"
      # install.sh --page leaves it alone: beside the page, what ran before runs. Here only the page changed.
      if [ "$2" = 1 ]; then say "only the page changed, so all of $(short "$commit") runs now; sleutel-update wrote that down"
      else say "install.sh did not write down what it installed; sleutel-update did: $(short "$commit")"; fi
    fi
    say "install.sh: $(last_line "$SAID")"
    return 0
  fi
  say "!! $WENT."
  return 1
}

update() {
  local said went back way again="" tries
  # A run that is stopped while install.sh runs (the timer stops a run after an hour) is no failure of the version,
  # but a version whose install was stopped twice (one that hangs) is not started a third time.
  tries=$(sed -n "s/^$LATEST \([0-9]\{1,\}\)$/\1/p" "$UPD/trying" 2>/dev/null | head -n 1 || true)
  tries=$(( ${tries:-0} + 1 ))
  if [ "$tries" -gt 2 ]; then
    put "$UPD/failed" "$LATEST"; rm -f "$UPD/trying"
    finish failed "Installing $(short "$LATEST") was stopped twice before install.sh ended (a run may take an hour at most), so it is not tried again; a newer version on $BRANCH is. What install.sh said is in $RUNS." 1
  fi
  put "$UPD/trying" "$LATEST $tries"
  if install_version "$LATEST" "$PAGE"; then
    rm -f "$UPD/failed" "$UPD/trying"
    if [ -n "$BASE" ]; then finish updated "Updated from $(short "$INSTALLED") to $(short "$LATEST") ($(how "$PAGE"))." 0
    else finish updated "Installed $(short "$LATEST"), the newest version on $BRANCH ($(how "$PAGE")). Which version ran before was not known." 0; fi
  fi
  rm -f "$UPD/trying"
  # Not checked out: install.sh did not run, so the version did not fail. The clone is made anew the next time.
  if [ "$NOCO" = 1 ]; then
    rm -rf "$SRC"
    finish error "$(short "$LATEST") could not be checked out in $SRC, so nothing was installed. The clone was removed; the next run makes it again and tries again." 1
  fi
  # Written down first: a run that stops on the way back does not try this version again either.
  put "$UPD/failed" "$LATEST"
  said=$SAID; went=$WENT
  if [ -z "$BASE" ]; then
    back="Which version ran before was not known, so there is no version to put back; install.sh puts back the containers it could not replace by itself."
  else
    say "== the way back: the version before, $(short "$BASE"), is installed again the same way"
    # Written down as well: a run that is stopped or killed on the way back leaves it to the next run (back_again).
    # The last number counts how often the way back was started.
    put "$UPD/back" "$BASE $PAGE $LATEST 1"
    if install_version "$BASE" "$PAGE"; then
      rm -f "$UPD/back"
      back="The version before, $(short "$BASE"), was installed again and runs."
      [ "$INSTALLED" = "$BASE" ] || back="The version before, $(short "$BASE"), was installed again and runs, without the local changes that were on top of it."
    else
      # Kept, marked as failed: the version that failed may run now, and the next run must not call it up to date.
      # install.sh run by hand removes the file.
      put "$UPD/back" "$BASE $PAGE $LATEST failed"
      back="Installing the version before, $(short "$BASE"), again failed too ($WENT): run bash install.sh by hand."
      again=$'\n'"What install.sh said last when the version before was installed again:"$'\n'"$SAID"
    fi
  fi
  way=$([ "$PAGE" = 1 ] && echo "the page only" || echo "everything")
  finish failed "The update to $(short "$LATEST") ($way) failed: $went. $back $(short "$LATEST") is not tried again; a newer version on $BRANCH is."$'\n'"What install.sh said last:"$'\n'"$said$again"$'\n'"(All of it: $LOG)" 1
}

# A way back that a run did not finish (it was stopped or killed while it put the version before back): the version
# that failed may run now, so the version before is installed again first. A run by hand of install.sh removes the
# file: what it installed runs, and stays.
back_again() {
  local back page from tries
  [ -f "$UPD/back" ] || return 0
  read -r back page from tries < "$UPD/back" || true
  if ! [[ $back =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ && $from =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]]; then rm -f "$UPD/back"; return 0; fi
  [ "$page" = 1 ] || page=0
  # A way back that failed: every run says so and installs nothing, until install.sh run by hand removes the file.
  if [ "$tries" = failed ]; then
    finish failed "The update to $(short "$from") failed. Installing the version before, $(short "$back"), again failed too: run bash install.sh by hand." 1
  fi
  # The run that wrote the file started the way back once.
  [[ $tries =~ ^[0-9]+$ ]] || tries=1
  # A way back whose install was stopped twice (one that hangs) is not started a third time, as a new version is not
  # (see update). The file stays: every run says so and installs nothing, until install.sh run by hand, which
  # chooses what runs, removes it.
  if [ "$tries" -ge 2 ]; then
    finish failed "The update to $(short "$from") failed, and the run that put the version before back was stopped. Installing the version before, $(short "$back"), again failed too (it was stopped both times before install.sh ended): run bash install.sh by hand." 1
  fi
  if [ $MODE = check ]; then
    finish skipped "Checked only: the update to $(short "$from") failed, and the run that put the version before, $(short "$back"), back was stopped. The next update installs $(short "$back") again." 0
  fi
  # Counted before it starts: a run that is stopped now leaves the count behind for the next one.
  put "$UPD/back" "$back $page $from $((tries + 1))"
  say "== the way back from $(short "$from") to $(short "$back") was not finished; it is done now"
  put "$UPD/failed" "$from"
  if install_version "$back" "$page"; then
    rm -f "$UPD/back"
    finish failed "The update to $(short "$from") failed, and the run that put the version before back was stopped. $(short "$back") was installed again now and runs. $(short "$from") is not tried again; a newer version on $BRANCH is."$'\n'"(All of it: $LOG)" 1
  fi
  # Not checked out: install.sh did not run, so nothing changed and this try does not count. The clone is made anew,
  # and the next run finishes the way back.
  if [ "$NOCO" = 1 ]; then
    put "$UPD/back" "$back $page $from $tries"
    rm -rf "$SRC"
    finish error "$(short "$back") could not be checked out in $SRC, so nothing was installed and the version before was not put back yet. The clone was removed; the next run makes it again and tries again." 1
  fi
  put "$UPD/back" "$back $page $from failed"
  finish failed "The update to $(short "$from") failed, and the run that put the version before back was stopped. Installing the version before, $(short "$back"), again failed too ($WENT): run bash install.sh by hand."$'\n'"What install.sh said last:"$'\n'"$SAID"$'\n'"(All of it: $LOG)" 1
}

# ------------------------------------------------------------------------------------------------------ a run

read_settings

mkdir -p "${LOCK%/*}"
exec 9>>"$LOCK"
flock -n 9 || { echo "An update or install.sh runs now, so this run does nothing."; exit 0; }
LOCKED=1
trap on_exit EXIT
# Ctrl-C and a stop of the timer end the run through on_exit. When whoever reads what it says goes away (a terminal
# that closes), the run carries on: all it says is in its log.
trap 'exit 130' INT; trap 'exit 143' TERM; trap '' HUP PIPE
set -E; trap 'on_err $? $LINENO' ERR

if [ -n "$WRONG" ]; then finish error "$WRONG" 1; fi
if [ "$WHEN" = off ]; then
  finish off "Automatic updates are off (WHEN=off in $ENVF): nothing was fetched or installed. To update by hand: git pull in your checkout, then bash install.sh." 0
fi

mkdir -p "$UPD" "$RUNS"; chmod 755 "$UPD"; chmod 700 "$RUNS"
LOG=$RUNS/$(date -u +%Y%m%d-%H%M%S-%N).log
: > "$LOG"
ls -1 "$RUNS" | grep -E '^[0-9]{8}-[0-9]{6}-[0-9]+\.log$' | LC_ALL=C sort -r | tail -n +$((KEEP_LOGS + 1)) \
  | while read -r f; do rm -f "$RUNS/$f"; done || true
say "== $(date -u '+%Y-%m-%d %H:%M:%S UTC'): sleutel-update$([ $MODE = check ] && echo ' --check' || true), from $(remote), branch $BRANCH"

get_clone
back_again
fetch_branch
decide
# Only the clients changed: nothing is installed or restarted (the API keeps what it holds in memory), and the new
# version is written down as what runs, so that the next run compares with it.
if [ "$WHAT" = clients ]; then
  if [ $MODE = check ]; then
    finish skipped "Checked only: $(short "$LATEST") changes only the Sleutel clients (clients/), which this server does not run. The next update writes it down as what runs, without installing anything." 0
  fi
  put "$UPD/installed" "$LATEST"; rm -f "$UPD/failed"
  finish updated "Updated from $(short "$INSTALLED") to $(short "$LATEST"): only the Sleutel clients changed (clients/), which this server does not run, so nothing was installed and nothing was restarted." 0
fi
if [ "$WHAT" != install ]; then finish "$WHAT" "$WHY" 0; fi
if [ $MODE = check ]; then
  finish skipped "Checked only: $(short "$LATEST") is newer than the version that runs ($([ -n "$BASE" ] && short "$INSTALLED" || echo 'not known')) and would be installed ($(how "$PAGE")). The next update installs it." 0
fi
update
