// PROTOTYPE of design A, not the product's rules. Copied unchanged (but for this comment, and an export of one history for sim.test.mjs) from the design work,
// sync-design/work-A/proto/sim.mjs, where it tried design A before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings
// test/unit/sync-sim in line with the specification in later steps (the page's rules in step 2, the real engine in
// step 4); until then this shows what design A did, holes included (../probes says which).
// Many random histories of three devices and one server. After every history, when all devices are online again and
// have synced, the promises of the design are checked:
//   1. every device holds exactly what the server holds, and knows it (the count and digest agree);
//   2. everything a person wrote is still somewhere on the server, unless that person deleted or replaced it;
//   3. a chat is gone only when a person deleted it;
//   4. settings: lists keep what was added, counters add up, a text that lost is in the asides.
//   node sim.mjs [histories] [first seed]
import * as R from './rules.mjs';
import { Server, Device, uid } from './model.mjs';
import { pathToFileURL } from 'node:url';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const sortById = l => [...l].sort((a, b) => a.id < b.id ? -1 : 1);
let stats = { forks: 0, kept: 0, runs: 0, ops: 0, dels: 0, stale: 0, tasks: 0 };

// opts.Server: the server the devices talk to (the prototype's by default; ../server/a-server.mjs puts the rules of
// api/lib/sync-rules.js in its place). opts.events: the events only that server knows (SYNC-DESIGN 9.5), on top of the
// prototype's: the process killed in the middle of a change, a restart (a new boot: each page runs its start check at
// its next pull), the pages of a pull (each history picks a page size), days that pass (the clock, the clean-up of the
// trash); and after the history, the revision floor (no revision below the clock it was given at, each above the one
// before) and no cursor handed out above the account's revision. Without opts.events a history is what it always was.
export function history(seed, opts = {}) { return run(seed, opts); }
const killed = e => !!(e && e.constructor && e.constructor.name === 'Crash');
function run(seed, { Server: Srv = Server, events = false } = {}) {
  const rnd = rng(seed), pick = l => l[Math.floor(rnd() * l.length)], chance = p => rnd() < p;
  const server = events ? new Srv({ page: pick([200, 600, 2500, 1 << 24]), trashDays: 2, trashMax: 6000 }) : new Srv(), devs = ['A', 'B', 'C'].map(n => new Device(n, server));
  const flaky = chance(0.5);
  devs.forEach(d => { d.loseAck = () => flaky && chance(0.08); });
  let tn = 0; const token = () => '<' + seed + '.' + (++tn) + '>';
  const written = new Set(), mayBeGone = new Set(), created = new Set(), deleted = new Set(), skills = new Set(), skillsGone = new Set();
  let spent = 0, clock = 1, staleSeen = false;
  const write = () => { const t = token(); written.add(t); return t; };
  const tokensOf = c => (JSON.stringify(c).match(/<\d+\.\d+>/g) || []);
  const ops = [
    [14, d => { const c = { id: uid(), title: 'New chat', pinned: false, createdAt: clock, updatedAt: clock++, messages: [{ role: 'user', text: write() }] }; created.add(c.id); d.st.chats.push(c); }],
    [22, d => { const c = pick(d.st.chats.filter(c => !d.busy.has(c.id))); if (!c) return; c.messages = [...c.messages, { role: 'user', text: write() }]; c.updatedAt = clock++; if (chance(0.5)) d.busy.add(c.id); else c.messages = [...c.messages, { role: 'assistant', text: write() }]; }],
    [10, d => { const id = pick([...d.busy]); if (!id) return; const c = d.chat(id); d.busy.delete(id); if (c && chance(0.7)) { c.messages = [...c.messages, { role: 'assistant', text: write() }]; c.updatedAt = clock++; } }],   // the reply ends, or an edit is given up
    [4, d => { const c = pick(d.st.chats); if (c) d.busy.add(c.id); }],                                                                     // a message is opened for editing
    [5, d => { const c = pick(d.st.chats.filter(c => c.messages.length && !d.busy.has(c.id))); if (!c) return; const last = c.messages[c.messages.length - 1]; mayBeGone.add(last.text); c.messages = [...c.messages.slice(0, -1), { ...last, text: write() }]; c.updatedAt = clock++; }],
    [6, d => { const c = pick(d.st.chats); if (!c) return; tokensOf(c.title).forEach(t => mayBeGone.add(t)); c.title = write(); }],
    [6, d => { const c = pick(d.st.chats); if (c) c.pinned = !c.pinned; }],
    [5, d => { const c = pick(d.st.chats.filter(c => !d.busy.has(c.id))); if (!c) return; tokensOf(c).forEach(t => mayBeGone.add(t)); deleted.add(c.id); stats.dels++; const note = R.deleteNote(c); if (note) d.st.del[c.id] = note; d.st.chats.splice(d.st.chats.indexOf(c), 1); }],
    [4, d => { const s = { id: uid(), name: 'Skill', on: false, instructions: write() }; skills.add(s.id); d.st.S.skills = [...d.st.S.skills, s]; }],
    [2, d => { const s = pick(d.st.S.skills); if (!s) return; tokensOf(s).forEach(t => mayBeGone.add(t)); skillsGone.add(s.id); d.st.S.skills = d.st.S.skills.filter(x => x !== s); }],
    [2, d => { const s = pick(d.st.S.skills); if (!s) return; mayBeGone.add(s.instructions); d.st.S.skills = d.st.S.skills.map(x => x === s ? { ...s, instructions: write() } : x); }],
    [3, d => { tokensOf(d.st.S.system).forEach(t => mayBeGone.add(t)); d.st.S.system = write(); }],
    [6, d => { const day = 'd' + Math.floor(rnd() * 3), n = 1 + Math.floor(rnd() * 5), days = { ...d.st.S.spend.days }; days[day] = { n: ((days[day] || {}).n || 0) + n }; d.st.S.spend = { days }; spent += n; }],
    [3, d => { d.st.S.effort = pick(['low', 'medium', 'high']); }],
    [3, d => { const a = (d.st.S.asides || [])[0]; if (a) { mayBeGone.add(a.value); d.st.S.asides = d.st.S.asides.slice(1); } }],          // the person discards a kept text
    [4, () => { const id = pick(Object.keys(server.files)); if (!id) return; const texts = [write(), write()]; try { if (server.task(id, texts, clock++)) stats.tasks++; } catch (e) { if (!killed(e)) throw e; texts.forEach(t => mayBeGone.add(t)); } }],   // a scheduled task writes its result into a chat, on the server (a run the process died in may leave none)
    [8, d => { d.online = !d.online; }],
    [3, d => { d.small = d.small ? null : () => () => chance(0.5); }],                                                                     // the storage gets full, or has room again
    [4, d => { d.reload(); }],
    [3, d => { const old = d.history.filter(h => h.base); if (d.unsent() === 0 && !d.busy.size && old.length) { d.reload(pick(old)); stats.stale++; staleSeen = true; } }],             // an old copy of the storage comes back
    [22, d => { d.round(); return true; }],
    [14, d => { d.only('push'); return true; }],
    [8, d => { d.only('pull'); return true; }],
  ];
  // A page whose pull brings a boot it has not seen runs its start check (5.12 p1Start): design A's devices do theirs
  // through the server's list (partial, R.reconcile).
  const startCheck = d => { d.st.partial = true; d.stored.partial = true; };
  if (events) ops.push(
    [3, () => { server.core.crashNext(Math.floor(rnd() * 6)); }],                                                   // the process is killed in the next change that writes, after some of its writes
    [2, () => { server.core.restart(); if (chance(0.3)) server.core.crashNext(Math.floor(rnd() * 4)); }],            // the process starts again (and is killed again in its repair)
    [2, () => { server.core.tick(86400e3 * (1 + Math.floor(rnd() * 2))); try { server.core.cleanUp(); } catch (e) { if (!killed(e)) throw e; } }],   // a day or two pass; the trash is cleaned up
  );
  let boot = events ? server.core.boot : 0;
  const total = ops.reduce((n, o) => n + o[0], 0), steps = 40 + Math.floor(rnd() * 160);
  for (let i = 0; i < steps; i++) {
    const d = pick(devs); let x = rnd() * total, op = ops.find(o => (x -= o[0]) < 0);
    if (!op[1](d)) d.save();                                                        // every change is stored in the browser (a round stores by itself)
    stats.ops++;
    if (events) { server.core.tick(1 + Math.floor(rnd() * 3)); if (server.core.boot !== boot) { boot = server.core.boot; devs.forEach(startCheck); stats.restarts = (stats.restarts || 0) + 1; } }
  }
  // Everybody comes back: replies end, connections work, and the devices sync until nothing moves.
  for (const d of devs) { d.online = true; d.small = null; d.loseAck = () => false; for (const id of [...d.busy]) { const c = d.chat(id); d.busy.delete(id); if (c && chance(0.5)) c.messages = [...c.messages, { role: 'assistant', text: write() }]; } d.save(); }
  if (events) { server.core.crash = undefined; if (server.core.boots > 1) devs.forEach(startCheck); }     // every page has seen the last boot by now
  let quiet = 0;
  for (let i = 0; i < 60 && quiet < 2; i++) { const before = server.rev; devs.forEach(d => d.round()); quiet = devs.every(d => d.unsent() === 0) ? quiet + 1 : 0; }
  const fail = m => { throw new Error(`seed ${seed}: ${m}`); };
  if (quiet < 2) fail('did not come to rest');
  const onServer = sortById(Object.values(server.files).map(f => f.data));
  for (const d of devs) {
    if (!R.eq(sortById(d.st.chats.map(R.wire)), onServer)) { if (globalThis.TRACE) { const mine = sortById(d.st.chats.map(R.wire)); for (const c of mine) { const s = onServer.find(x => x.id === c.id); if (!s || !R.eq(c, s)) console.log('DIFF', d.name, JSON.stringify(d.chat(c.id)), '\n  server', JSON.stringify(server.files[c.id]), server.idx.deleted[c.id]); } for (const s of onServer) if (!mine.find(x => x.id === s.id)) console.log('MISSING on', d.name, JSON.stringify(s)); } fail(`device ${d.name} differs from the server`); }
    if (!d.verified) fail(`device ${d.name} does not know it is complete`);
    if (!R.eq(R.syncedView(d.st.S), server.blobs.settings ? server.blobs.settings.data : R.syncedView(d.st.S))) fail(`settings of ${d.name} differ from the server`);
    if (Object.keys(d.st.del).length) fail('a delete is still waiting');
  }
  const all = JSON.stringify(server.files) + JSON.stringify(server.blobs);
  for (const t of written) if (!mayBeGone.has(t) && !all.includes(t)) fail(`lost: ${t}`);
  for (const id of created) if (!server.idx.chats[id] && !deleted.has(id)) fail(`chat ${id} is gone and nobody deleted it`);
  for (const id of Object.keys(server.idx.deleted)) if (!deleted.has(id)) fail(`chat ${id} was deleted on the server and nobody deleted it`);
  const S = server.blobs.settings ? server.blobs.settings.data : devs[0].st.S;
  for (const id of skills) if (!skillsGone.has(id) && !S.skills.some(s => s.id === id)) fail(`skill ${id} is gone`);
  const sum = Object.values(S.spend.days).reduce((n, d) => n + d.n, 0);
  // An old copy of the storage that comes back, or an upload whose answer got lost and that another device built on,
  // may be counted twice: never too little.
  // A process killed before its answer went out is an answer lost as well.
  if (staleSeen || flaky || (events && server.core.boots > 1) ? sum < spent : sum !== spent) fail(`spend counts ${sum}, ${spent} was spent`);
  if (events) {
    let last = 0;
    for (const [rev, at] of server.core.writes) { if (!(rev >= at)) fail(`revision ${rev} is below the clock it was given at, ${at}`); if (!(rev > last)) fail(`revision ${rev} is not above the one before, ${last}`); last = rev; }
    if (server.core.cursors > server.rev) fail(`a cursor ${server.core.cursors} was handed out above the account's revision ${server.rev}`);
  }
  stats.forks += onServer.filter(c => c.conflictOf).length; stats.kept += devs.reduce((n, d) => n + d.notices.filter(x => x.startsWith('kept')).length, 0); stats.runs++;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {          // node sim.mjs [histories] [first seed]
  const RUNS = +process.argv[2] || 2000, SEED0 = +process.argv[3] || 1;
  let bad = 0;
  for (let s = SEED0; s < SEED0 + RUNS; s++) { try { run(s); } catch (e) { bad++; if (bad <= 60) console.log(e.message); } }
  console.log(JSON.stringify({ histories: RUNS, failed: bad, ...stats }));
  process.exit(bad ? 1 : 0);
}
