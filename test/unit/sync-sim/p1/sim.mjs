// Random histories of three pages of Release 1 (./device.mjs, on the page's rules web/app/core/sync-rules.js) and one
// server (../server/rules-server.mjs, on the server's rules api/lib/sync-rules.js): SYNC-DESIGN 9.5 for P1. Design
// A's histories (../a/sim.mjs) gave the shape; the devices here make every decision with the page's own rules, so a
// history that breaks a promise names a fault of a pure rule (or of how 5.12 puts them together).
// The events: new chats, messages, a reply being written (busy) and its end, an edit of the last message, a Retry
// (versions), a rename, a pin, an attachment, a delete; the settings (a text, a counter, a list); a scheduled task's
// write on the server; going offline and back; an answer lost after the server did the work; the storage nearly full
// (shortened copies) and full (nothing but the notes, with the stale mark); a tab closed and opened again; an old copy
// of the storage that comes back; the server process killed in the middle of a change, started again (a new boot),
// put back from a backup; pull pages from 200 bytes; days that pass with the clean-up of the trash.
// After every history, when all devices are online again and have synced until nothing moves:
//   H1  no chat is deleted on the server that no person deleted;
//   H4  every text any device or task wrote is on the server (in a chat, a version or an aside, or the settings and
//       their asides), unless a person deleted, replaced or dismissed it, or a restore of the server took it and no
//       device still held it;
//   every device holds what the server holds (a shortened copy: the shortened copy of the server's), with nothing
//       unsent and no delete waiting, and the same settings;
//   a chat nobody deleted is on the server;
//   a counter never counts more than was spent (without a base two devices' counts are the larger, never the sum:
//       5.3 rule 5; adding up is version 2's, with its base copies);
//   the server's revisions never went below the clock, and no cursor was handed out above the account's revision.
// H8 (statusOf) waits for core/sync-status.js (step U1).
//   node test/unit/sync-sim/p1/sim.mjs [histories] [first seed]
import { pathToFileURL } from 'node:url';
import { RulesServer } from '../server/rules-server.mjs';
import { P1Device, rules as R } from './device.mjs';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const byId = l => [...l].sort((a, b) => (a.id < b.id ? -1 : 1));
const stripV = ({ versions: _v, vi: _i, ...rest }) => rest;
export const stats = { restoreDeletes: 0, runs: 0, ops: 0, kept: 0, deletes: 0, restores: 0, crashes: 0, restarts: 0, stale: 0, slim: 0, tasks: 0 };

export function history(seed, { trace } = {}) {
  const rnd = rng(seed), pick = l => l[Math.floor(rnd() * l.length)], chance = p => rnd() < p;
  const server = new RulesServer({ page: pick([200, 600, 2500, 1 << 24]), trashDays: 2, trashMax: 6000 });
  const devs = ['A', 'B', 'C'].map(n => new P1Device(n, server));
  const flaky = chance(0.5);
  devs.forEach(d => { d.loseAck = () => flaky && chance(0.08); });
  let tn = 0, cn = 0, clock = 1;
  const written = new Set(), mayBeGone = new Set(), created = new Set(), deleted = new Set(), skills = new Set(), skillsGone = new Set();
  const write = () => { const t = `<${seed}.${++tn}>`; written.add(t); return t; };
  const tokensOf = x => JSON.stringify(x === undefined ? null : x).match(/<\d+\.\d+>/g) || [];
  const gone = x => tokensOf(x).forEach(t => mayBeGone.add(t));
  const text = (role, t) => ({ role, content: [{ type: 'text', text: t }] });
  const free = d => d.chats.filter(c => !d.busy.has(c.id));
  const touch = (d, c, next) => { d.replace({ ...c, ...next, updatedAt: clock++ }); };
  const lostInRestore = new Set();
  let restoreBoot = 0;
  // The copies a device holds on a revision a restore of the server lost (acknowledged before it): '<device> <id> <rev>'.
  const atRisk = new Set();
  // A device that forgets what it held (its memory replaced by its storage) before it learnt of a restore of the
  // server (its notes' boot is older): what it held that the server lost, and nobody else holds, is gone with both.
  const forgets = (d, snap) => {
    if (!restoreBoot || !((d.meta.boot || 0) < restoreBoot)) return;
    const keep = JSON.stringify([...server.disk.chats].map(([, h]) => h.data)) + JSON.stringify(server.disk.docs) + JSON.stringify(snap.chats) + JSON.stringify(snap.S)
      + devs.filter(x => x !== d).map(x => JSON.stringify(x.mem.chats) + JSON.stringify(x.mem.S) + JSON.stringify(x.disk.chats) + JSON.stringify(x.disk.S)).join('');
    for (const t of tokensOf(d.mem.chats) .concat(tokensOf(d.mem.S))) if (!keep.includes(t)) mayBeGone.add(t);
    for (const c of d.chats) if (server.index().chats[c.id] === undefined && !(snap.chats || []).some(x => x.id === c.id) && !devs.some(x => x !== d && x.chat(c.id))) lostInRestore.add(c.id);
    // so is a skill only it held
    const skillIn = (S, id) => ((S && S.skills) || []).some(x => x.id === id);
    for (const sk of (d.mem.S && d.mem.S.skills) || []) if (!skillIn(snap.S, sk.id) && !skillIn(server.disk.docs.settings && server.disk.docs.settings.data, sk.id) && !devs.some(x => x !== d && (skillIn(x.mem.S, sk.id) || skillIn(x.disk.S, sk.id)))) skillsGone.add(sk.id);
  };
  let spent = 0, backup = null, backupTasks = new Set(), tasks = new Set();
  const ops = [
    [12, 'new chat', d => { const c = { id: `c${seed}-${++cn}`, title: 'New chat', pinned: false, createdAt: clock, updatedAt: clock++, messages: [text('user', write())] }; created.add(c.id); d.replace(c); }],
    [20, 'message', d => { const c = pick(free(d)); if (!c) return; const msgs = [...c.messages, text('user', write())];
      if (chance(0.5)) { d.busy.add(c.id); touch(d, c, { messages: msgs }); } else touch(d, c, { messages: [...msgs, text('assistant', write())] }); }],
    [9, 'reply ends', d => { const id = pick([...d.busy]); if (!id) return; d.busy.delete(id); const c = d.chat(id); if (c && chance(0.7)) touch(d, c, { messages: [...c.messages, text('assistant', write())] }); }],   // the reply ends (or is stopped)
    [3, 'edit box', d => { const c = pick(d.chats); if (c) d.busy.add(c.id); }],                                                                       // a message is opened for editing
    [4, 'edit last', d => { const c = pick(free(d).filter(c => c.messages.length)); if (!c) return; const last = c.messages[c.messages.length - 1]; gone(last.content); touch(d, c, { messages: [...c.messages.slice(0, -1), { ...last, content: [{ type: 'text', text: write() }] }] }); }],   // the last message is edited (its other versions stay)
    [4, 'retry', d => { const c = pick(free(d).filter(c => c.messages.length > 1 && c.messages[c.messages.length - 1].role === 'assistant')); if (!c) return;   // Retry: the answer gets a version
      const last = c.messages[c.messages.length - 1], fresh = text('assistant', write());
      const versions = Array.isArray(last.versions) ? [...last.versions.map((v, i) => (i === last.vi ? [stripV(last)] : v)), [fresh]] : [[stripV(last)], [fresh]];
      touch(d, c, { messages: [...c.messages.slice(0, -1), { ...fresh, versions, vi: versions.length - 1 }] }); }],
    [5, 'rename', d => { const c = pick(d.chats); if (!c) return; gone(c.title); d.replace({ ...c, title: write() }); }],
    [5, 'pin', d => { const c = pick(d.chats); if (c) d.replace({ ...c, pinned: !c.pinned }); }],
    [3, 'attach', d => { const c = pick(free(d)); if (!c) return; stats.slim++;
      touch(d, c, { messages: [...c.messages, { role: 'user', content: [{ type: 'text', text: write() }, { type: 'image', fileName: 'p.png', source: { type: 'base64', media_type: 'image/png', data: write() } }] }] }); }],
    [4, 'delete', d => { const c = pick(free(d)); if (!c) return; gone(c); if (c._slim) gone((server.disk.chats.get(c.id) || {}).data); deleted.add(c.id);
      // A limit of Release 1, named: after a restore, a delete of the copy the server went back to wins over a newer copy
      // another device acknowledged before the restore and has not sent again yet (a tombstone carries no base, so that
      // device takes it for a later delete of its own copy). Version 2's history of writers tells them apart. So it does
      // when a device put the chat on the revision the server went back to before it was deleted (the delete's base is
      // then that put, above the other device's revision): the other device's copy is on a revision the restore lost.
      const at = server.index().chats[c.id];
      for (const x of devs) { const y = x !== d && x.chat(c.id); if (restoreBoot && y && ((at !== undefined && (x.meta.rev[c.id] || 0) > at) || atRisk.has(`${x.name} ${c.id} ${x.meta.rev[c.id]}`))) { gone(y); stats.restoreDeletes++; } } stats.deletes++; d.remove(c.id); }],
    [4, 'skill add', d => { const s = { id: `s${seed}-${++cn}`, name: 'Skill', on: false, instructions: write() }; skills.add(s.id); d.mem.S = { ...d.S, skills: [...(d.S.skills || []), s] }; }],
    [2, 'skill remove', d => { const s = pick(d.S.skills || []); if (!s) return; gone(s); skillsGone.add(s.id);
      const was = (d.S._gone && d.S._gone.skills) || []; d.mem.S = { ...d.S, skills: d.S.skills.filter(x => x !== s), _gone: { ...(d.S._gone || {}), skills: [...was, s.id] } }; }],
    [2, 'skill edit', d => { const s = pick(d.S.skills || []); if (!s) return; gone(s.instructions); d.mem.S = { ...d.S, skills: d.S.skills.map(x => (x === s ? { ...s, instructions: write() } : x)) }; }],
    [3, 'system', d => { gone(d.S.system); d.mem.S = { ...d.S, system: write() }; }],
    [5, 'spend', d => { const day = 'd' + Math.floor(rnd() * 3), n = 1 + Math.floor(rnd() * 5), days = structuredClone((d.S.spend && d.S.spend.days) || {}); const dd = days[day] || (days[day] = {}), m = dd.m || (dd.m = {}); m.n = (m.n || 0) + n; d.mem.S = { ...d.S, spend: { days } }; spent += n; }],
    [3, 'effort', d => { d.mem.S = { ...d.S, effort: pick(['low', 'medium', 'high']) }; }],
    [2, 'dismiss aside', d => { const a = (d.S.asides || []).find(x => !('dismissed' in x)); if (!a) return; gone(a.value); d.mem.S = { ...d.S, asides: d.S.asides.map(x => (x === a ? { id: a.id, dismissed: clock++ } : x)) }; }],   // the person dismisses a kept text
    [4, 'task', () => { const ids = Object.keys(server.index().chats); const id = pick(ids); if (!id) return; const t = [write(), write()];   // a scheduled task writes into a chat on the server
      try { if (server.task(id, c => { c.messages = [...(c.messages || []), { ...text('user', t[0]), task: 't1' }, { ...text('assistant', t[1]), task: 't1' }]; c.updatedAt = clock++; c.unread = true; }) !== null) { stats.tasks++; t.forEach(x => tasks.add(x)); } }
      catch (e) { if (e.constructor.name !== 'Crash') throw e; t.forEach(x => mayBeGone.add(x)); } }],
    [8, 'offline', d => { d.online = !d.online; }],
    [3, 'small', d => { d.small = !d.small; }],                                                                                                     // the storage gets nearly full, or has room again
    [2, 'full', d => { d.full = !d.full; if (d.full) stats.stale++; }],                                                                            // the storage is full: only the notes can be written
    [4, 'reload', d => { if (!d.full || d.unsent() === 0) { forgets(d, d.disk); d.reload(); } }],                                                   // the tab is closed and opened (with storage full, the page warns while anything is unsent)
    [2, 'old store', d => { const old = d.history.filter(h => h.meta.pv), snap = pick(old); if (d.unsent() === 0 && !d.busy.size && old.length) { forgets(d, snap); d.reload(snap); } }],   // an old copy of the storage comes back
    [3, 'crash', () => { server.crashNext(Math.floor(rnd() * 6)); stats.crashes++; }],                                                                               // the process is killed in its next change that writes
    [2, 'restart', () => { server.restart(); stats.restarts++; if (chance(0.3)) server.crashNext(Math.floor(rnd() * 4)); }],
    [1, 'backup', () => { backup = server.backup(); backupTasks = new Set(tasks); }],
    [1, 'restore', () => { if (!backup) return; stats.restores++;                                                                                     // the server is put back from the backup, time goes on
      const now = JSON.stringify([...server.disk.chats].map(([, h]) => h.data)) + JSON.stringify(server.disk.docs), then = JSON.stringify(backup);
      const held = devs.map(d => JSON.stringify(d.mem.chats) + JSON.stringify(d.mem.S)).join('');
      for (const t of tokensOf(now)) if (!then.includes(t) && !held.includes(t)) mayBeGone.add(t);
      const kept = new Set(backup.index && backup.index.chats ? Object.keys(backup.index.chats) : []);
      for (const id of Object.keys(server.index().chats)) if (!kept.has(id) && !devs.some(d => d.chat(id))) lostInRestore.add(id);
      const was = new Set((((backup.docs || {}).settings || {}).data || {}).skills ? backup.docs.settings.data.skills.map(x => x.id) : []);
      for (const x of (server.disk.docs.settings && server.disk.docs.settings.data.skills) || []) if (!was.has(x.id) && !devs.some(d => (d.S.skills || []).some(y => y.id === x.id))) skillsGone.add(x.id);
      for (const t of tasks) if (!backupTasks.has(t)) mayBeGone.add(t);
      // The same limit for a delete made before the restore and sent after it: its base is the revision the backup
      // went back to, so the server takes it, and a device holding a newer acknowledged copy takes the tombstone for a
      // later delete of that copy.
      const atBackup = id => (backup.index && backup.index.chats ? backup.index.chats[id] : undefined);
      for (const d of devs) for (const [id, base] of Object.entries(d.meta.del || {})) {
        if (atBackup(id) === undefined || base !== atBackup(id)) continue;
        for (const x of devs) { const y = x !== d && x.chat(id); if (y && (x.meta.rev[id] || 0) > base) { gone(y); stats.restoreDeletes++; } }
      }
      // So it is for a delete a tab made before its own write's answer came (removedHere, no revision in meta.del yet):
      // when the backup holds that write, the echo of it after the restore gives the delete the backup's revision, and the
      // server takes it over a newer copy another device acknowledged before the restore (seed 136915).
      for (const d of devs) for (const id of d.removedHere) {
        const h = ((backup.chats || []).find(e => e[0] === id) || [])[1];
        if (Object.prototype.hasOwnProperty.call(d.meta.del || {}, id) || !h || h.by !== `p1:${d.tab}`) continue;
        for (const x of devs) { const y = x !== d && x.chat(id); if (y && (x.meta.rev[id] || 0) > h.rev) { gone(y); stats.restoreDeletes++; } }
      }
      // The copies acknowledged before the restore on a revision it loses (above the backup's): until the device sends
      // its copy again (its revision then changes), a later tombstone of the chat takes it away (the 'delete' op).
      for (const d of devs) for (const c of d.chats) { const r = d.meta.rev[c.id]; if (Number.isFinite(r) && r > (atBackup(c.id) || 0)) atRisk.add(`${d.name} ${c.id} ${r}`); }
      server.restoreBackup(backup); server.tick(86400e3); restoreBoot = server.boot; }],
    [2, 'days', () => { server.tick(86400e3 * (1 + Math.floor(rnd() * 2))); try { server.cleanUp(); } catch (e) { if (e.constructor.name !== 'Crash') throw e; } }],
    [20, 'round', d => { d.round(); return true; }],
    [12, 'push', d => { d.only('push'); return true; }],
    [7, 'pull', d => { d.only('pull'); return true; }],
  ];
  const total = ops.reduce((n, o) => n + o[0], 0), steps = 40 + Math.floor(rnd() * 160);
  for (let i = 0; i < steps; i++) {
    const d = pick(devs); let x = rnd() * total;
    const op = ops.find(o => (x -= o[0]) < 0);
    if (!op[2](d)) d.save();
    if (trace) trace(i, d.name, op[1], { server, devs });                                                       // every change is written to the browser's storage
    stats.ops++;
    server.tick(1 + Math.floor(rnd() * 3));
  }
  // Everybody comes back: replies end, connections and storage work, and the devices sync until nothing moves.
  server.crash = undefined;
  for (const d of devs) { d.online = true; d.small = false; d.full = false; d.loseAck = () => false;
    for (const id of [...d.busy]) { d.busy.delete(id); const c = d.chat(id); if (c && chance(0.5)) d.replace({ ...c, messages: [...c.messages, text('assistant', write())], updatedAt: clock++ }); }
    d.save(); }
  let quiet = 0;
  for (let i = 0; i < 40 && quiet < 2; i++) { devs.forEach(d => { d.round(); server.tick(61000); }); quiet = devs.every(d => d.unsent() === 0) ? quiet + 1 : 0; }
  const fail = m => { throw new Error(`seed ${seed}: ${m}`); };
  if (quiet < 2) fail('did not come to rest: ' + devs.map(d => `${d.name} ${d.unsent()} unsent`).join(', '));
  const idx = server.index(), onServer = byId(Object.keys(idx.chats).map(id => server.disk.chats.get(id)).filter(Boolean).map(h => h.data));
  const settings = server.disk.docs.settings ? server.disk.docs.settings.data : null;
  for (const d of devs) {
    const mine = byId(d.chats.filter(c => !c.private));
    const want = onServer.map(s => { const c = mine.find(x => x.id === s.id); return c && c._slim ? R.wire(R.slimChat(s, { lockTag: '' })) : s; });
    if (R.canon(mine.map(R.wire)) !== R.canon(want)) {
      const diff = [...new Set([...mine.map(c => c.id), ...onServer.map(c => c.id)])].filter(id => { const a = mine.find(c => c.id === id), b = want.find(c => c.id === id); return !a || !b || R.canon(R.wire(a)) !== R.canon(b); });
      fail(`device ${d.name} differs from the server in ${diff.join(', ')}`);
    }
    if (Object.keys(d.meta.del || {}).length) fail(`a delete of ${d.name} still waits`);
    if (settings && R.canon(d.S) !== R.canon(settings)) fail(`the settings of ${d.name} differ from the server's`);
  }
  const all = JSON.stringify(onServer) + JSON.stringify(settings);
  for (const t of written) if (!mayBeGone.has(t) && !all.includes(t)) fail(`lost: ${t}`);
  for (const id of created) if (idx.chats[id] === undefined && !deleted.has(id) && !lostInRestore.has(id)) fail(`chat ${id} is gone and nobody deleted it`);
  for (const id of Object.keys(idx.deleted)) if (!deleted.has(id)) fail(`chat ${id} was deleted on the server and nobody deleted it (H1)`);
  const S = settings || devs[0].S;
  for (const id of skills) if (!skillsGone.has(id) && !(S.skills || []).some(s => s.id === id)) fail(`skill ${id} is gone`);
  const sum = Object.values((S.spend && S.spend.days) || {}).reduce((n, day) => n + ((day.m && day.m.n) || 0), 0);
  if (sum > spent) fail(`spend counts ${sum}, ${spent} was spent: counted twice`);
  let last = 0;
  for (const [rev, at] of server.writes) { if (!(rev >= at)) fail(`revision ${rev} is below the clock it was given at, ${at}`); if (!(rev > last)) fail(`revision ${rev} is not above the one before, ${last}`); last = rev; }
  if (server.cursors > (idx.rev || 0)) fail(`a cursor ${server.cursors} was handed out above the account's revision ${idx.rev}`);
  stats.runs++; stats.kept += devs.reduce((n, d) => n + d.notices.filter(x => x.startsWith('kept')).length, 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {          // node sim.mjs [histories] [first seed]
  const RUNS = +process.argv[2] || 300, SEED0 = +process.argv[3] || 1;
  let bad = 0;
  for (let s = SEED0; s < SEED0 + RUNS; s++) { try { history(s); } catch (e) { bad++; if (bad <= 30) console.log(e && e.stack && !/^Error: seed/.test(e.stack) ? e.stack : e.message); } }
  console.log(JSON.stringify({ histories: RUNS, failed: bad, ...stats }));
  process.exit(bad ? 1 : 0);
}
