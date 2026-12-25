'use strict';
// How the browser tests of sync see the server: they read it and write to it as a device of Release 1 does, with a
// label (pv: 1) and a tab of their own, so that the server neither keeps their writes aside as an old page's
// proposals nor holds back what they read as the echo of a tab's own write (SYNC-DESIGN 3.3).
//
//   const probe = require('./sync-probe');
//   const app = await stack({ repo: probe.repoUnderTest() });     // SYNC_REPO=<another checkout> runs that one instead
//   const copy = await probe.serverCopy(app);       // {chats: [{id, rev, k, hist, data}], deleted: [[id, rev]], settings,
//                                                   //  projects ({rev, k, hist, data} or null), lock, oldSeen, legacy, now,
//                                                   //  boot, maxChat, pages}: every page of a pull from 0
//   await probe.chatOnServer(app, id);              // the chat as the server keeps it, or null (absent or deleted)
//   await probe.settingsOnServer(app);              // the settings' data, or null
//   const phone = probe.asDevice(app, 'phone');     // another device: put(chat), del(id), settings(data), projects(data)
//   await phone.put(chat);                          // on the base it reads first; gives {rev}
//   await phone.editSettings(d => { d.theme = 'light'; });   // the server's copy, changed: editChat(id, fn) for a chat
//   await probe.pageCopy(ui.page);                  // the same read as serverCopy, made by the page with its own session
//   await probe.cursorOf(app);                      // where a pull from 0 ends now (today's server: its clock)
//   await probe.anew(app, ui, { list: 'skills' });  // another device changes the first skill, the page pulls: is it a new object?
//
// Against today's server (a run with SYNC_REPO at the commit before the sync server part), which knows no label, the
// same calls make today's requests and give the same shape: its pull answers in one go, a delete is listed without
// its revision (rev 0 here), and a record has no k and no hist ('' and []). Which server it is comes from /api/me:
// the server of Release 1 says sync: 1 there, today's says only the email.
// app is what stack() of test/ui/lib.js gives (its API at apiPort), what startApi() of test/helpers/api-proc.js gives
// (its url), or the address of an API. This file does not load lib.js, so that the tests under Node load it too.
const path = require('path'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const TAB = /^[A-Za-z0-9_-]{1,64}$/;      // the server's rule for the id of a tab (api/lib/storage.js)
const ID = /^[A-Za-z0-9_-]{4,64}$/;       // and for the id of a chat (api/lib/ids.js): another one it leaves out without a word
const MAX_PAGES = 10000;                  // a pull that does not end is a fault of the server, said as one

// The checkout whose page and API a test of sync runs: SYNC_REPO when it is set (OLD, to see a test fail there first),
// else this one.
const repoUnderTest = () => (process.env.SYNC_REPO ? path.resolve(process.env.SYNC_REPO) : ROOT);

const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const fail = (what, answer) => Object.assign(new Error(`${what}: ${answer.status} ${answer.json ? JSON.stringify(answer.json) : answer.text || ''}`.slice(0, 2000)),
  { status: answer.status, json: answer.json });
const probeTab = () => 'probe-' + crypto.randomBytes(6).toString('hex');
// A device's tab is its name, so that the same name is the same device in every call.
const tabOf = name => { const t = 'dev-' + String(name ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60); return TAB.test(t) && t !== 'dev-' ? t : 'dev-device'; };
// The account's lock as the server reads it from the settings (sync-rules lockOf): the salt of their lock, or ''.
const lockOfSettings = data => (isObject(data) && isObject(data.lock) && typeof data.lock.salt === 'string' ? data.lock.salt : '');

// The ways to the API. A transport is ask(method, route, body) → {status, json, text}, route without /api/.
function nodeTransport(app) {
  const base = typeof app === 'string' ? app.replace(/\/+$/, '') : app && app.apiPort ? 'http://127.0.0.1:' + app.apiPort : app && app.url ? String(app.url).replace(/\/+$/, '') : '';
  if (!base) throw new TypeError('sync-probe needs an app of stack() or startApi(), or the address of an API');
  return async (method, route, body) => {
    const res = await fetch(base + '/api/' + route, { method, redirect: 'manual', signal: AbortSignal.timeout(60000),
      headers: body === undefined ? {} : { 'content-type': 'application/json', 'x-sleutel': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text: json === null ? text.slice(0, 500) : '' };
  };
}
// A read made by the page itself: its fetch, its site, its session. The function goes to the browser as its source,
// so it holds all it needs.
function pageTransport(page) {
  return (method, route) => page.evaluate(async ([m, r]) => {
    const res = await fetch('/api/' + r, { method: m, cache: 'no-store', credentials: 'same-origin' });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text: json === null ? text.slice(0, 500) : '' };
  }, [method, route]);
}

// Which server answers: 'p1' (Release 1: /api/me says sync) or 'p0' (today's: only the email).
async function kindOf(ask) {
  const me = await ask('GET', 'me');
  if (me.status !== 200 || !isObject(me.json)) throw fail('GET /api/me', me);
  return Number.isFinite(me.json.sync) && me.json.sync >= 1 ? 'p1' : 'p0';
}
async function getOk(ask, route) {
  const a = await ask('GET', route);
  if (a.status !== 200 || !isObject(a.json)) throw fail('GET /api/' + route, a);
  return a.json;
}
const record = (r, extra) => ({ ...extra, rev: r.rev, k: typeof r.k === 'string' ? r.k : '', hist: Array.isArray(r.hist) ? r.hist : [], data: r.data });
const doc = r => {
  if (!isObject(r)) return null;
  if (r.same) throw new Error('the server answered "same" to a read of a probe, whose tab never wrote: ' + JSON.stringify(r));
  return record(r);
};

// Today's answer {now, chats: [{rev, data}], deleted: [id], settings?: {rev, data}, projects?} in the shape of a
// labelled pull.
function fromToday(answer) {
  const chats = (Array.isArray(answer.chats) ? answer.chats : []).filter(r => isObject(r) && isObject(r.data)).map(r => record(r, { id: r.data.id }));
  const settings = doc(answer.settings), projects = doc(answer.projects);
  return { chats, deleted: (Array.isArray(answer.deleted) ? answer.deleted : []).map(id => [id, 0]), settings, projects,
    lock: lockOfSettings(settings && settings.data), oldSeen: null, legacy: 0, boot: null, maxChat: null, now: answer.now, pages: 1 };
}

// Every page of a pull from since, as a device of Release 1 reads it: with a fresh tab, so that nothing comes as
// "same"; while more, from the page's now on. onPage(answer) is shown each answer as it came.
async function pull(ask, { since = 0, onPage } = {}) {
  if (await kindOf(ask) === 'p0') {
    const answer = await getOk(ask, 'sync?since=' + since);
    if (onPage) onPage(answer);
    return fromToday(answer);
  }
  const tab = probeTab(), chats = new Map(), deleted = new Map();
  let cursor = since, last = null, settings = null, projects = null, pages = 0;
  for (;;) {
    const answer = await getOk(ask, `sync?pv=1&tab=${tab}&since=${cursor}`);
    pages++;
    if (onPage) onPage(answer);
    for (const r of Array.isArray(answer.chats) ? answer.chats : []) {
      if (!isObject(r)) continue;
      if (r.same) throw new Error('the server answered "same" to a read of a probe, whose tab never wrote: ' + JSON.stringify(r));
      deleted.delete(r.id); chats.set(r.id, record(r, { id: r.id }));
    }
    for (const t of Array.isArray(answer.deleted) ? answer.deleted : []) { if (!Array.isArray(t)) continue; chats.delete(t[0]); deleted.set(t[0], t[1]); }
    if (answer.settings) settings = doc(answer.settings);
    if (answer.projects) projects = doc(answer.projects);
    last = answer;
    if (!answer.more) break;
    if (!(answer.now > cursor) || pages >= MAX_PAGES) throw new Error(`the pull does not get on: since ${cursor}, now ${answer.now}, page ${pages}`);
    cursor = answer.now;
  }
  const byRev = (x, y) => x[1] - y[1];
  return { chats: [...chats.values()].sort((x, y) => x.rev - y.rev), deleted: [...deleted.entries()].sort(byRev), settings, projects,
    lock: typeof last.lock === 'string' ? last.lock : '', oldSeen: last.oldSeen ?? null, legacy: Number.isFinite(last.legacy) ? last.legacy : 0,
    boot: last.boot ?? null, maxChat: last.maxChat ?? null, now: last.now, pages };
}

// The records named, whatever since is (ids=; the names settings and projects are those two), while some did not fit
// (left): {chats: Map id → record, deleted: Map id → rev, settings, projects, lock}.
async function named(ask, ids) {
  const out = { chats: new Map(), deleted: new Map(), settings: null, projects: null, lock: '' };
  const tab = probeTab();
  let want = [...ids];
  for (let n = 0; want.length; n++) {
    const answer = await getOk(ask, `sync?pv=1&tab=${tab}&since=0&ids=${want.map(encodeURIComponent).join(',')}`);
    for (const r of Array.isArray(answer.chats) ? answer.chats : []) if (isObject(r) && !r.same) out.chats.set(r.id, record(r, { id: r.id }));
    for (const t of Array.isArray(answer.deleted) ? answer.deleted : []) if (Array.isArray(t)) out.deleted.set(t[0], t[1]);
    if (answer.settings) out.settings = doc(answer.settings);
    if (answer.projects) out.projects = doc(answer.projects);
    out.lock = typeof answer.lock === 'string' ? answer.lock : '';
    const left = Array.isArray(answer.left) ? answer.left : [];
    if (left.length >= want.length || n >= MAX_PAGES) throw new Error('ids= does not get on: ' + left.join(','));
    want = left;
  }
  return out;
}

// The server's copy, read as a device of Release 1 reads it (see the top of this file). opts: since (0), onPage.
const serverCopy = (app, opts) => pull(nodeTransport(app), opts);
// The same read, made by the page (a Playwright page of open()) with its own fetch and session.
const pageCopy = (page, opts) => pull(pageTransport(page), opts);
// The chat id as the server keeps it (its data: sealed, if it was sealed), or null when it is not there or deleted.
async function chatOnServer(app, id) {
  const ask = nodeTransport(app);
  if (await kindOf(ask) === 'p0') { const r = fromToday(await getOk(ask, 'sync?since=0')).chats.find(c => c.id === id); return r ? r.data : null; }
  const r = (await named(ask, [id])).chats.get(id);
  return r ? r.data : null;
}
// The settings as the server keeps them (their data), or null when none were saved.
async function settingsOnServer(app) {
  const ask = nodeTransport(app);
  if (await kindOf(ask) === 'p0') { const s = fromToday(await getOk(ask, 'sync?since=0')).settings; return s ? s.data : null; }
  const s = (await named(ask, ['settings'])).settings;
  return s ? s.data : null;
}

// Another device of the same person, named name: what it writes goes up as a device of Release 1 sends it, labelled
// with a tab of its own, each change on the base it reads first by ids= (the revision the server holds of that record;
// 0 for one it never held). A write that meets a conflict (another device wrote in between) goes again on the
// revision the conflict names. Each call gives {rev}; a write the server does not take throws, with status, json and
// (for a refused chat) why. settings(data, {lock, force}): the word of a lock change ('on', 'off', 'change') comes from
// the lock the settings hold against the account's, unless given; force: true goes past old pages seen lately (409
// old-pages), as a person who was asked would. Against today's server: today's requests, without label or base.
function asDevice(app, name) {
  const ask = nodeTransport(app), tab = tabOf(name);
  let kind = null;
  const kindNow = async () => kind || (kind = await kindOf(ask));
  const send = async (method, route, body) => {
    const a = await ask(method, route, body);
    if (a.status !== 200 || !isObject(a.json)) throw fail(`${method} /api/${route} as ${tab}`, a);
    return a.json;
  };
  // A batch of one chat; a conflict goes again on the revision it names.
  async function batch(id, what, body) {
    if (!ID.test(id)) throw new TypeError(`${JSON.stringify(id)} is no id the server takes: 4 to 64 letters, digits, _ or -`);
    let base = null;
    for (let tries = 1; ; tries++) {
      if (base === null) { const r = await named(ask, [id]); base = r.chats.has(id) ? r.chats.get(id).rev : r.deleted.has(id) ? r.deleted.get(id) : 0; }
      const answer = await send('POST', 'batch', { pv: 1, tab, ...body, base: { [id]: base } });
      const refused = (answer.refused || []).find(x => x && x.id === id), conflict = (answer.conflicts || []).find(x => x && x.id === id);
      if (refused) throw Object.assign(new Error(`the server refused the ${what} of ${id} from ${tab}: ${refused.why}`), { why: refused.why, json: answer });
      if (conflict && tries < 5) { base = conflict.rev; continue; }
      if (!isObject(answer.revs) || !Object.prototype.hasOwnProperty.call(answer.revs, id)) throw Object.assign(new Error(`the ${what} of ${id} from ${tab} was not taken: ${JSON.stringify(answer)}`), { json: answer });
      return { rev: answer.revs[id] };
    }
  }
  // A save of the settings or the projects on its base; a conflict goes again on the revision it names.
  async function save(which, data, extra = {}) {
    const r = await named(ask, [which]);
    let base = r[which] ? r[which].rev : 0;
    for (let tries = 1; ; tries++) {
      const a = await ask('PUT', which, { pv: 1, tab, base, data, ...extra });
      if (a.status === 409 && isObject(a.json) && a.json.error === 'conflict' && tries < 5) { base = a.json.rev; continue; }
      if (a.status !== 200 || !isObject(a.json)) throw fail(`PUT /api/${which} as ${tab}`, a);
      return { rev: a.json.rev };
    }
  }
  return {
    tab,
    async put(chat) {
      if (!isObject(chat) || typeof chat.id !== 'string') throw new TypeError('put takes a chat with an id');
      if (await kindNow() === 'p0') { const j = await send('POST', 'batch', { put: [chat] }); return { rev: j.revs ? j.revs[chat.id] : undefined }; }
      return batch(chat.id, 'put', { put: [chat] });
    },
    async del(id) {
      if (await kindNow() === 'p0') { const j = await send('POST', 'batch', { del: [id] }); return { rev: j.revs ? j.revs[id] : undefined }; }
      return batch(id, 'delete', { del: [id] });
    },
    async settings(data, { lock, force } = {}) {
      if (await kindNow() === 'p0') return { rev: (await send('PUT', 'settings', { data })).rev };
      let word = lock;
      if (word === undefined) {
        const now = (await named(ask, ['settings'])).lock, next = lockOfSettings(data);
        word = now === next ? undefined : !now ? 'on' : !next ? 'off' : 'change';
      }
      return save('settings', data, { ...(word ? { lock: word } : {}), ...(force ? { force: true } : {}) });
    },
    async projects(data) {
      if (await kindNow() === 'p0') return { rev: (await send('PUT', 'projects', { data })).rev };
      return save('projects', data);
    },
    // The settings as the server keeps them now, changed by change(data) (a copy, to change in place; it may be async),
    // go up on the revision they were read at, as a person's change on this device does. Met by a conflict (a write in
    // between), they are read again and change makes its change on those. change gives false to send nothing. Gives
    // {rev}, or null when nothing was sent: no settings on the server, or change gave false. A lock that changes goes
    // with its word, as settings() works it out.
    async editSettings(change) {
      if (await kindNow() === 'p0') {
        const s = fromToday(await getOk(ask, 'sync?since=0')).settings;
        if (!s || !isObject(s.data)) return null;
        const data = structuredClone(s.data);
        if ((await change(data)) === false) return null;
        return { rev: (await send('PUT', 'settings', { data })).rev };
      }
      for (let tries = 1; ; tries++) {
        const r = await named(ask, ['settings']);
        if (!r.settings || !isObject(r.settings.data)) return null;
        const data = structuredClone(r.settings.data);
        if ((await change(data)) === false) return null;
        const next = lockOfSettings(data), word = r.lock === next ? undefined : !r.lock ? 'on' : !next ? 'off' : 'change';
        const a = await ask('PUT', 'settings', { pv: 1, tab, base: r.settings.rev, data, ...(word ? { lock: word } : {}) });
        if (a.status === 409 && isObject(a.json) && a.json.error === 'conflict' && tries < 5) continue;
        if (a.status !== 200 || !isObject(a.json)) throw fail(`PUT /api/settings as ${tab}`, a);
        return { rev: a.json.rev };
      }
    },
    // The same for the chat id: its live copy on the server, changed by change(chat), goes up on its revision. null when
    // the server has no live copy (never had it, or it was deleted: an edit does not bring a chat back).
    async editChat(id, change) {
      if (!ID.test(id)) throw new TypeError(`${JSON.stringify(id)} is no id the server takes: 4 to 64 letters, digits, _ or -`);
      if (await kindNow() === 'p0') {
        const r = fromToday(await getOk(ask, 'sync?since=0')).chats.find(c => c.id === id);
        if (!r) return null;
        const data = structuredClone(r.data);
        if ((await change(data)) === false) return null;
        const j = await send('POST', 'batch', { put: [data] });
        return { rev: j.revs ? j.revs[id] : undefined };
      }
      for (let tries = 1; ; tries++) {
        const rec = (await named(ask, [id])).chats.get(id);
        if (!rec || !isObject(rec.data)) return null;
        const data = structuredClone(rec.data);
        if ((await change(data)) === false) return null;
        const answer = await send('POST', 'batch', { pv: 1, tab, put: [data], base: { [id]: rec.rev } });
        const refused = (answer.refused || []).find(x => x && x.id === id), conflict = (answer.conflicts || []).find(x => x && x.id === id);
        if (refused) throw Object.assign(new Error(`the server refused the edit of ${id} from ${tab}: ${refused.why}`), { why: refused.why, json: answer });
        if (conflict && tries < 5) continue;
        if (!isObject(answer.revs) || !Object.prototype.hasOwnProperty.call(answer.revs, id)) throw Object.assign(new Error(`the edit of ${id} from ${tab} was not taken: ${JSON.stringify(answer)}`), { json: answer });
        return { rev: answer.revs[id] };
      }
    },
  };
}

// Where a pull from 0 ends now: the account's revision on the server of Release 1 (a pull that started after a write
// ends at least there), the reading of the clock on today's server. A test that waits until a page has taken in the
// news waits until the page's cursor (since) is at least this.
const cursorOf = async app => (await pull(nodeTransport(app), { since: Number.MAX_SAFE_INTEGER })).now;

// Whether a page holds a new object for an item once another device of the same person changed it and the page pulled.
// A test that guards code that holds an object across a sync (it has to find the object anew once the server's copy
// takes its place) needs that copy to come. The server of Release 1 brings no echo of what a page sent itself, so here
// another device changes one harmless field of the item, and the page pulls. u: a page of open() (anything with
// sl(fn, arg) that runs fn in the page). what:
//   {list, id}: an item of a list of the settings ('skills', 'connectors', 'prompts', 'council.agents', 'sandbox.envs'),
//     by its id (default: the first item of the list). Its field mark, which no code reads, is changed;
//   {chat, title}: the chat of that id. Its title becomes title, with the time of the change.
// The page sends what it has first: the other device starts from the server's copy, which then holds this page's item.
// It is asked again (a push or a pull asked for while sync is busy waits for later) until the page holds a new object
// or ms have gone by. opts: device (the name of the other device), ms.
// Since Release 1 applies the settings path by path (core/sync.js, step E2), an item of the settings that the other
// device changed stays the object it was, with the change in it: for {list, id} the change counts as come when the
// page holds a new object or its item's mark is no longer the one it had (the pull brought the other device's
// change). A page without any echo still gives false.
const HOLD = w => {
  const sl = window.__sl, list = w.chat ? sl.app.chats : String(w.list).split('.').reduce((o, k) => (o == null ? o : o[k]), sl.S);
  const it = !Array.isArray(list) ? undefined : w.chat ? list.find(c => c && c.id === w.chat) : w.id == null ? list[0] : list.find(x => x && x.id === w.id);
  window.__probeHeld = it; window.__probeMark = it ? it.mark : undefined;
  return it && it.id != null ? it.id : null;
};
const ANEW = async w => {
  await window.__sl.sync.pull();
  const sl = window.__sl, list = w.chat ? sl.app.chats : String(w.list).split('.').reduce((o, k) => (o == null ? o : o[k]), sl.S);
  const it = Array.isArray(list) ? list.find(x => x && x.id === w.id) : undefined;
  return !!it && (it !== window.__probeHeld || (!w.chat && it.mark !== window.__probeMark));
};
const itemIn = (data, list, id) => { const l = String(list).split('.').reduce((o, k) => (o == null ? o : o[k]), data); return Array.isArray(l) ? l.find(x => isObject(x) && x.id === id) : undefined; };
async function anew(app, u, what, { device = 'phone', ms = 20000 } = {}) {
  const w = isObject(what) && typeof what.chat === 'string' ? { chat: what.chat } : { list: isObject(what) ? what.list : undefined, id: isObject(what) && what.id != null ? what.id : null };
  if (!w.chat && typeof w.list !== 'string') throw new TypeError('anew takes {list, id} or {chat, title}');
  const id = await u.sl(HOLD, w);
  if (id == null) throw new Error(w.chat ? `the page holds no chat ${w.chat}` : `the page holds no item ${w.id == null ? '(the first)' : w.id} of ${w.list}`);
  const dev = asDevice(app, device), title = isObject(what) && typeof what.title === 'string' ? what.title : 'Changed on another device';
  for (let round = 1, end = Date.now() + ms; ; round++) {
    await u.sl(() => window.__sl.sync.push());
    if (w.chat) await dev.editChat(id, c => { if (c.enc) return false; c.title = title; c.updatedAt = Math.max(Date.now(), (Number(c.updatedAt) || 0) + 1); });
    else await dev.editSettings(d => { const it = itemIn(d, w.list, id); if (!it) return false; it.mark = `${device} ${Date.now()} ${round}`; });
    if (await u.sl(ANEW, { ...w, id })) return true;
    if (Date.now() > end) return false;
    await new Promise(r => setTimeout(r, 150));
  }
}

module.exports = { repoUnderTest, serverCopy, chatOnServer, settingsOnServer, asDevice, pageCopy, cursorOf, anew };
