// The steps a Release 1 page (P1) takes in the probes' cases, put together from what subject.mjs hands over
// (SYNC-DESIGN 5.12). Only the safe twins use them. Chats have the page's shape: a message is
// {role, content: [{type: 'text', text}]}, as web/app writes them.
export const msg = (role, text, extra) => ({ role, content: [{ type: 'text', text }], ...extra });
// texts: strings (user and assistant by turns) or whole messages.
export const chat = (id, texts, extra = {}) => ({ id, title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1,
  messages: texts.map((t, i) => typeof t === 'string' ? msg(i % 2 ? 'assistant' : 'user', t) : t), ...extra });
export const add = (c, ...texts) => ({ ...c, updatedAt: c.updatedAt + 1,
  messages: [...c.messages, ...texts.map((t, i) => msg((c.messages.length + i) % 2 ? 'assistant' : 'user', t))] });
// H4: a text is kept when it is anywhere in what is shown, in a version of a message, or in the chat's asides.
export const holds = (x, text) => JSON.stringify(x === undefined ? null : x).includes(text);
// Today's notes: the signature of the copy last synced, legacyHash(lockTag + JSON) (5.12, without a lock).
export const sigOf = (R, c, tag = '') => R.legacyHash(tag + JSON.stringify(c));
const clone = x => structuredClone(x);

// The first start of a P1 page on the store of today's page whose chat list stopped being written (frozen), while
// its notes moved on: meta.sig[id] describes the newer copy the server holds. p1Start runs (no meta.pv), then the
// copy its fetch brings goes through p1Incoming, forced when p1Start asked for it.
export function startOnFrozen(R, { frozen, server, rev = 7, since = rev }) {
  const meta = { since, sig: { [server.id]: sigOf(R, server) }, set: '', proj: '' };
  const list = { chats: [[server.id, rev]], deleted: [], settings: 0, projects: 0, boot: 'b1' };
  const start = R.p1Start(clone(meta), [clone(frozen)], list);
  const ctx = { busy: false, forced: start.fetchIds.includes(server.id), lockTag: '', sig: (start.meta.sig || {})[server.id], rev: (start.meta.rev || {})[server.id] };
  const inc = R.p1Incoming(clone(frozen), { id: server.id, rev, hist: [[rev, 'w' + rev]], data: clone(server) }, ctx);
  return { start, inc };
}

// A P1 page whose copy the server had acknowledged at revision `mine` starts after the API restarted (a new boot),
// as after the server was put back from a backup: p1Start with the list the server gives now.
export function startAfterRestore(R, { local, mine, since = mine, list }) {
  const meta = { pv: 1, since, rev: { [local.id]: mine }, sig: { [local.id]: sigOf(R, local) }, del: {}, set: '', proj: '', setRev: 0, projRev: 0, boot: 'b1' };
  return R.p1Start(meta, [clone(local)], { deleted: [], settings: 0, projects: 0, boot: 'b2', ...list });
}
