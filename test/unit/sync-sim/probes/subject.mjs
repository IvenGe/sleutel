// The rules the judges' probes hold to the safe outcome (SYNC-DESIGN 9.4): the adapter between the probes and the
// page's real rules.
//
// Every probe case in this folder is written twice:
//   - "hole on A" / "hole on C": the case against the prototype it was written for (../a, ../c). It asserts the hole the
//     judge found there, so it passes today and fails the day that prototype no longer shows it. A case that found no
//     hole asserts what the prototype does instead ("safe on C"), and a case that only reports says so ("information").
//   - "safe twin": the same case through the functions below, asserting the safe outcome (H1: no delete that nobody
//     made; H4: every text that was written is still in the chat, in a version or in an aside). It is todo while the
//     module it needs does not exist, and fails then because the import fails.
//
// Two groups of twins, each with its own todo switch:
//   todo.p1   the Release 1 page rules, web/app/core/sync-rules.js (SYNC-DESIGN 5.1 to 5.3, 5.4's descends, 5.12).
//             false since the page part built that module (step R6, 10.3 part 4): the 10.1 step 2 gate, probe-A cases
//             1, 2, 3 and 5 (9.4's "tests 1 to 4"), probe-C cases b, b2, c and e, a-stale-retry and stale-variants, runs
//             on the page's own rules. They needed no mapping: the names and the calls below are the page's.
//   todo.v2   version 2's store, web/app/core/store.js (4.3, Q1 to Q5 of 4.4). Step 4 (10.1) builds it and runs every
//             probe against version 2, "probe-C2 included": probe-C2 cases 1 and 2 and probe-C case a (the same stub
//             hole) stay todo until then, past the page part.
//
// THE CONTRACT. The probes call only what p1() and v2() return, with these shapes (the design's section in brackets).
// When a real function differs in name or arguments, map it here, in p1() or v2(), not in the probes.
//
// p1() →
//   UNKNOWN                                   "no base" (5.2)
//   legacyHash(s) → string                    today's FNV-1a plus the length (5.1); today's notes keep
//                                             meta.sig[id] = legacyHash(lockTag + JSON.stringify(chat))
//   mergeChat(base, mine, theirs) → {kind, chat, ...}   (5.2); a chat's asides live in chat.asides
//   unslim(mine, theirs) → chat               (5.2)
//   merge3(base, mine, theirs, schema) → {value, asides}   (5.3)
//   SETTINGS_SCHEMA                           (5.3)
//   descends(r, inc) → boolean                inc = {rev, hist: [[rev, wid], ...]} (5.4)
//   p1Start(meta, local, list) → {meta, fetchIds}   (5.12; the page's takes a 4th, ctx {lockTag}, '' without it)
//       meta   today's notes {since, sig, set, proj} and P1's {pv, rev, del, setRev, projRev, boot, stale}
//       local  the chats in memory, an array
//       list   the `list` of GET /api/sync?pv=1&list=1, {chats: [[id, rev]], deleted: [[id, rev]], settings, projects},
//              with that answer's `boot` added as list.boot
//   p1Incoming(local, rec, ctx) → {action, chat?}   (5.12)
//       rec    {id, rev, hist, data} of a pull page or an ids= answer, or {id, rev, same: 1}
//       ctx    {busy, forced, lockTag, sig: meta.sig[id], rev: meta.rev[id]}: row 5's descends reads meta.rev[id],
//              which the probes pass as ctx.rev
//   p1Push(chats, meta, limits, busy) → {put, base, del, held, needIds}   (5.12); limits {maxChat}; busy(id) → boolean
//                                             (the page's also gives sigs and steps, and takes a 5th, ctx)
//
// v2() →
//   memBackend({quota}) → backend             (4.3); the probes set backend.quota later and read backend.bytes(), the
//                                             bytes stored, as design C's MemStore allows
//   openStore({acct, backend}) → store        store.load(), store.get(id) → {marks, box}, store.apply(ops, notes) →
//                                             {ok} | {ok: false, reason} (4.3); each may answer a promise. A box
//                                             without a lock is {chat, base}.
const ROOT = new URL('../../../../', import.meta.url);
export const P1_RULES = new URL('web/app/core/sync-rules.js', ROOT);
export const V2_STORE = new URL('web/app/core/store.js', ROOT);

export const todo = {
  p1: false,                                            // the page part's step R6: the page's P1 rules exist
  v2: 'safe twin: needs version 2\'s store, web/app/core/store.js (SYNC-DESIGN 4.3, 4.4 Q1 to Q5); 10.1 step 4 drops this todo, not the page part',
};

const pick = (mod, file, names) => {
  const out = {};
  for (const n of names) {
    if (mod[n] === undefined) throw new Error(`${file} has no export ${n}: map it in test/unit/sync-sim/probes/subject.mjs`);
    out[n] = mod[n];
  }
  return out;
};

export async function p1() {
  const R = await import(P1_RULES.href);
  return pick(R, 'web/app/core/sync-rules.js', ['UNKNOWN', 'legacyHash', 'mergeChat', 'unslim', 'merge3', 'SETTINGS_SCHEMA', 'descends', 'p1Start', 'p1Incoming', 'p1Push']);
}

export async function v2() {
  const S = await import(V2_STORE.href);
  return pick(S, 'web/app/core/store.js', ['memBackend', 'openStore']);
}
