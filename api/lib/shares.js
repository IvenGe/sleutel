'use strict';
// Shared chats: a read-only copy of a chat that anyone with the link can open. Here: the copies on disk, the
// list each user has of their own links, the public page, the routes to make, list and withdraw a link, and
// taking back the links of a chat that is deleted. Not here: what the page looks like (sharepage.js).
const path = require('path');
const crypto = require('crypto');
const { isId } = require('./ids');
const { sharePage } = require('./sharepage');

// dir: the folder that holds the copies, one file per link.
module.exports = function createShares({ dir: sharesDir, files, now }) {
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
    try { if (sh && sh.chat && typeof sh.chat === 'object') html = sharePage(sh); } catch {}
    if (html === null) { res.writeHead(404, head); return res.end('<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>'); }
    res.writeHead(200, head); res.end(html);
  }

  // The list a user has of their own links. A file that is not there, or that holds something else than a list of
  // links, counts as an empty list: a damaged file must not keep someone from sharing, or from taking a link back.
  function listOf(a) { const kept = files.readJson(a.blob('shares'), null), list = kept && kept.list; return Array.isArray(list) ? list.filter(x => x && typeof x === 'object') : []; }
  const saveList = (a, list) => files.writeJson(a.blob('shares'), { list });
  // Takes back every link to one chat of this user. For when that chat is deleted: who deletes a chat means it to
  // be gone, also for the people who have a link to it. Gives how many links there were.
  function dropChat(a, chatId) {
    const list = listOf(a), gone = list.filter(x => x.chatId === chatId);
    if (!chatId || !gone.length) return 0;
    for (const x of gone) if (typeof x.id === 'string' && SHARE_ID.test(x.id)) files.remove(path.join(sharesDir, x.id + '.json'));
    saveList(a, list.filter(x => !gone.includes(x)));
    return gone.length;
  }

  const routes = [
    ['GET', '/shares', ({ account: a, reply }) => reply(200, { shares: listOf(a) })],
    ['POST', '/share', async ({ account: a, body, reply }) => {
      const b = await body(), c = b.chat || {};
      if (!Array.isArray(c.messages) || !c.messages.length) return reply(400, { error: 'Nothing to share' });
      if (c.messages.some(m => !m || typeof m !== 'object')) return reply(400, { error: 'Every message of a shared chat has to be an object.' });
      const clean = { title: String(c.title || '').slice(0, 120), messages: c.messages.slice(0, 500).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: String(m.text || '').slice(0, 200000), files: Array.isArray(m.files) ? m.files.slice(0, 20).map(f => String(f).slice(0, 200)) : [], model: m.model ? String(m.model).slice(0, 80) : '' })) };
      const id = crypto.randomBytes(15).toString('base64url'), at = now();
      files.writeJson(path.join(sharesDir, id + '.json'), { at, owner: path.basename(a.dir), chat: clean });
      saveList(a, [...listOf(a), { id, title: clean.title, chatId: isId(c.id) ? c.id : '', at }]);
      return reply(200, { id, url: '/share/' + id });
    }],
    ['DELETE', /^\/share\/([A-Za-z0-9_-]{16,32})$/, ({ account: a, match, reply }) => {
      const list = listOf(a); if (!list.some(x => x.id === match[1])) return reply(404, { error: 'Not found' });
      files.remove(path.join(sharesDir, match[1] + '.json'));
      saveList(a, list.filter(x => x.id !== match[1])); return reply(200, { ok: true });
    }],
  ];
  // The page is public: server.js decides that it is answered without signing in.
  return { publicPage: { under: '/share/', serve: servePublic }, dropChat, routes };
};
