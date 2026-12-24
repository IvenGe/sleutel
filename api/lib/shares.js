'use strict';
// Shared chats: a read-only copy of a chat that anyone with the link can open. Here: the copies on disk, the
// list each user has of their own links, the public page, the routes to make, list and withdraw a link, and
// taking back the links of a chat that is deleted. Not here: what the page looks like (sharepage.js).
const path = require('path');
const crypto = require('crypto');
const { isId } = require('./ids');
const { sharePage } = require('./sharepage');

// dir: the folder that holds the copies, one file per link. log(...): where a failure is written down that the
// visitor only sees as a link that is not there.
module.exports = function createShares({ dir: sharesDir, files, now, log = () => {} }) {
  const SHARE_ID = /^[A-Za-z0-9_-]{16,32}$/;
  // Answers a visitor who opened a link. pathname: the path of the address, as it came in.
  function servePublic(res, pathname) {
    const m = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
    const sh = m && SHARE_ID.test(m[1]) ? files.readJson(path.join(sharesDir, m[1] + '.json'), null) : null;
    const head = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
    // The page is made before the answer begins, so a copy that cannot be shown (a damaged file) never leaves half
    // an answer behind: for the visitor it is a link that is not there.
    let html = null;
    try { if (sh && sh.chat && typeof sh.chat === 'object') html = sharePage(sh); } catch (e) { log('the shared copy', m[1], 'cannot be shown:', e.message); }
    if (html === null) { res.writeHead(404, head); return res.end('<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>'); }
    res.writeHead(200, head); res.end(html);
  }

  // The list a user has of their own links. A file that is not there, or that holds something else than a list of
  // links, counts as an empty list: a damaged file must not keep someone from sharing, or from taking a link back. A
  // read the disk refuses for a moment (EMFILE, EIO) throws: taken for an empty list, the list written after it would
  // hold only the new link, and the person's other links could never be taken back.
  function listOf(a) {
    const text = files.readText(a.blob('shares'));
    let kept = null;
    try { kept = text === null ? null : JSON.parse(text); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    const list = kept && kept.list;
    return Array.isArray(list) ? list.filter(x => x && typeof x === 'object') : [];
  }
  const saveList = (a, list) => files.writeJson(a.blob('shares'), { list });
  // Takes back the links of this user that pass a test: the copies and their lines in the list. Gives how many
  // there were; when there were none, nothing is written.
  function drop(a, test) {
    const list = listOf(a), gone = list.filter(test);
    if (!gone.length) return 0;
    for (const x of gone) if (typeof x.id === 'string' && SHARE_ID.test(x.id)) files.remove(path.join(sharesDir, x.id + '.json'));
    saveList(a, list.filter(x => !gone.includes(x)));
    return gone.length;
  }
  // Takes back every link to one chat of this user. For when that chat is deleted: who deletes a chat means it to
  // be gone, also for the people who have a link to it. A disk that refuses the list for a moment does not stop the
  // delete: it is logged, and the links stay owed until retry() (every half minute, server.js) takes them back.
  const owed = new Map();
  function dropChat(a, chatId) {
    if (!chatId) return 0;
    try { return drop(a, x => x.chatId === chatId); } catch (e) {
      owed.set(a.dir + '\0' + chatId, { a, chatId });
      log('the shared links of chat', chatId, 'in', a.dir, 'could not be taken back yet, they will be soon:', e.message);
      return 0;
    }
  }
  // Takes back the links that a delete could not take along yet. Gives how many went; what fails again stays owed.
  function retry() {
    let n = 0;
    for (const [key, { a, chatId }] of [...owed]) try { n += drop(a, x => x.chatId === chatId); owed.delete(key); } catch { /* still owed */ }
    return n;
  }
  // Is this chat of the user deleted? The index says so, the chat was not sent again since, and its file is gone.
  // (A file that is still there may be a chat that came back after all: its links stay.)
  const has = (o, id) => !!o && typeof o === 'object' && Object.hasOwn(o, id);
  const deleted = (a, id) => { const idx = a.idx || {}; return typeof id === 'string' && !!id && has(idx.deleted, id) && !has(idx.chats, id) && !files.exists(a.chatFile(id)); };
  // Takes back the links to chats that were deleted before a delete took its links along, as an older server left
  // them; server.js does this for all folders when it starts. dirs: the folders of the users; at(dir): the account
  // in a folder. A folder that fails is logged and the others are done all the same. Gives how many links went.
  function dropDeleted(dirs, at) {
    let n = 0;
    for (const dir of dirs) try { const a = at(dir); n += drop(a, x => deleted(a, x.chatId)); } catch (e) { log('the links of deleted chats in', dir, 'could not be taken back:', e.message); }
    return n;
  }

  const routes = [
    ['GET', '/shares', ({ account: a, reply }) => reply(200, { shares: listOf(a) })],
    ['POST', '/share', async ({ account: a, body, reply }) => {
      const b = await body(), c = b.chat || {};
      if (!Array.isArray(c.messages) || !c.messages.length) return reply(400, { error: 'Nothing to share' });
      if (c.messages.some(m => !m || typeof m !== 'object')) return reply(400, { error: 'Every message of a shared chat has to be an object.' });
      // A device that has not heard of the delete yet would make a link that nothing takes back any more.
      if (deleted(a, c.id)) return reply(409, { error: 'This chat was deleted, so it cannot be shared.' });
      const clean = { title: String(c.title || '').slice(0, 120), messages: c.messages.slice(0, 500).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: String(m.text || '').slice(0, 200000), files: Array.isArray(m.files) ? m.files.slice(0, 20).map(f => String(f).slice(0, 200)) : [], model: m.model ? String(m.model).slice(0, 80) : '' })) };
      // the list is read before the copy is written: a copy without a line in the list could never be taken back
      const list = listOf(a), id = crypto.randomBytes(15).toString('base64url'), at = now();
      files.writeJson(path.join(sharesDir, id + '.json'), { at, owner: path.basename(a.dir), chat: clean });
      saveList(a, [...list, { id, title: clean.title, chatId: isId(c.id) ? c.id : '', at }]);
      return reply(200, { id, url: '/share/' + id });
    }],
    ['DELETE', /^\/share\/([A-Za-z0-9_-]{16,32})$/, ({ account: a, match, reply }) => {
      const list = listOf(a); if (!list.some(x => x.id === match[1])) return reply(404, { error: 'Not found' });
      files.remove(path.join(sharesDir, match[1] + '.json'));
      saveList(a, list.filter(x => x.id !== match[1])); return reply(200, { ok: true });
    }],
  ];
  // The page is public: server.js decides that it is answered without signing in.
  return { publicPage: { under: '/share/', serve: servePublic }, dropChat, dropDeleted, retry, routes };
};
