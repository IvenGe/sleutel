// Design C's rules tests (../c/rules.test.mjs) on a server whose every decision is a rule of api/lib/sync-rules.js
// (./c-server.mjs over ./rules-server.mjs), in place of the prototype's own server: SYNC-DESIGN 9.5. The devices stay
// design C's prototypes until the page part. The tests of the page's rules alone (mergeChat, merge3, planPull, the
// status line) run once, on the prototype; here only those with a server.
//   node --test test/unit/sync-sim/server/c-on-rules.test.mjs
await import('../c/rules.test.mjs?server=rules');
