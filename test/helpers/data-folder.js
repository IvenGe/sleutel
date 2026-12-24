'use strict';
// Data folders written by hand, for the tests that start an API on what another version left behind:
//   today(dir, account)     the layout of the API before Release 1: index {chats, deleted}, files {rev, data}
//   release1(dir, account)  the layout of Release 1 (spec 3.1): index {rev, chats, deleted, p0, oldSeen}, heads
//                           {rev, by, wid, k, hist, shas, at, data} with data last, trash/ and legacy/
// account: { email, chats: [{ rev, data, ...head }], deleted: { id: rev }, settings: { rev, data }, projects: { rev, data },
//            index: { ...more fields }, trash: [{ id, rev, at, by, rec }], legacy: [{ pid, kind, id, ... }], files: { 'path': text } }
// Both give the folder of the account (users/<owner>), and read(dir) gives back what is in one.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { ownerOf, EMAIL } = require('./api-proc');

const put = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v), { mode: 0o600 }); };
const sha = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);

function begin(dir, email) {
  const user = path.join(dir, 'users', ownerOf(email));
  if (!fs.existsSync(path.join(user, 'meta.json'))) put(path.join(user, 'meta.json'), { email, createdAt: '2025-11-24T10:00:00.000Z' });
  return user;
}

// The layout every version before Release 1 writes.
function today(dir, { email = EMAIL, chats = [], deleted = {}, settings, projects, files = {} } = {}) {
  const user = begin(dir, email), idx = { chats: {}, deleted: { ...deleted } };
  for (const c of chats) { put(path.join(user, 'chats', c.data.id + '.json'), { rev: c.rev, data: c.data }); idx.chats[c.data.id] = c.rev; }
  put(path.join(user, 'index.json'), idx);
  if (settings) put(path.join(user, 'settings.json'), settings);
  if (projects) put(path.join(user, 'projects.json'), projects);
  for (const [f, text] of Object.entries(files)) put(path.join(user, f), text);
  return user;
}

// A head as Release 1 writes it: data is the last key.
const head = ({ rev, by = 'p1:tab-0', wid = '', k = '', hist = [], shas, at, data }) => ({ rev, by, wid, k, hist, shas: shas || [sha(data)], at: at || rev, data });

// The layout of Release 1.
function release1(dir, { email = EMAIL, chats = [], deleted = {}, settings, projects, index = {}, trash = [], legacy = [], files = {} } = {}) {
  const user = begin(dir, email), idx = { rev: 0, chats: {}, deleted: { ...deleted }, p0: 'open', oldSeen: 0, ...index };
  for (const c of chats) { put(path.join(user, 'chats', c.data.id + '.json'), head(c)); idx.chats[c.data.id] = c.rev; }
  if (settings) put(path.join(user, 'settings.json'), head(settings));
  if (projects) put(path.join(user, 'projects.json'), head(projects));
  // a trash entry was deleted at `at`: now unless the test says (a revision is no moment, and the clean-up of the trash
  // removes what was deleted TRASH_DAYS ago: SYNC-DESIGN 3.4)
  for (const t of trash) put(path.join(user, 'trash', `${t.id}@${t.rev}.json`), { at: t.at ?? Date.now(), by: t.by || 'p1:tab-0', rec: head(t.rec || { rev: t.rev, data: t.data }) });
  for (const p of legacy) put(path.join(user, 'legacy', p.pid + '.json'), { pid: p.pid, kind: p.kind, id: p.id, by: p.by || 'p0:0123456789ab', at: p.at || 1, k: p.k || '', sha: p.kind === 'del' ? p.id : sha(p.data), size: p.kind === 'del' ? 0 : JSON.stringify(p.data).length, ...(p.kind === 'del' ? {} : { data: p.data }) });
  const revs = [...Object.values(idx.chats), ...Object.values(idx.deleted), settings ? settings.rev : 0, projects ? projects.rev : 0];
  idx.rev = Math.max(idx.rev, ...revs);
  put(path.join(user, 'index.json'), idx);
  for (const [f, text] of Object.entries(files)) put(path.join(user, f), text);
  return user;
}

// What is in an account's folder: the index, every record file (parsed), and the names in trash/ and legacy/.
function read(user) {
  const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const names = d => { try { return fs.readdirSync(path.join(user, d)).sort(); } catch { return []; } };
  const chats = {}; for (const f of names('chats')) if (f.endsWith('.json')) chats[f.slice(0, -5)] = json(path.join(user, 'chats', f));
  return { index: json(path.join(user, 'index.json')), chats, settings: json(path.join(user, 'settings.json')), projects: json(path.join(user, 'projects.json')),
    trash: names('trash'), legacy: names('legacy').filter(f => f.endsWith('.json')).map(f => json(path.join(user, 'legacy', f))), all: names('.') };
}

module.exports = { today, release1, read, head, sha };
