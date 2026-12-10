// PROTOTYPE of design C, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-C/proto/rules.mjs, where it tried design C before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings it
// in line with the specification in later steps: Q rules instead of stubs, wid and hist, asides, restore; until then
// this shows what design C did, holes included (../probes says which).
// The rules of sync as pure functions: a prototype of what design-C.md describes, small enough to read in one go.
// Nothing here touches a browser, a store or the network, so every rule can be tested under plain Node.

export const UNKNOWN = Symbol('unknown');   // "there is no copy of what both sides started from"

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// Equal in content: the order of keys does not count and a key that holds undefined counts as absent.
export function eq(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => eq(a[k], b[k]));
}

// ---------- chats ----------

const stripV = m => { const { versions, vi, ...rest } = m; return rest; };
const tailFrom = (msgs, i) => msgs.slice(i).map((m, k) => k === 0 ? stripV(m) : m);
export const lcp = (a, b) => { let i = 0; while (i < a.length && i < b.length && eq(a[i], b[i])) i++; return i; };
const isPrefix = (a, b) => a.length <= b.length && lcp(a, b) === a.length;

// The versions a list of messages has at place i, with the one that is shown filled in as it is shown now
// (the app only refreshes that entry when the person switches away from it).
function versionsAt(msgs, i) {
  const m = msgs[i];
  if (!m.versions) return { list: [tailFrom(msgs, i)], vi: 0 };
  const list = m.versions.slice(); list[m.vi] = tailFrom(msgs, i);
  return { list, vi: m.vi };
}

// Two devices went different ways from message f on: both ways become versions of that message, the same thing
// the app already makes when someone edits a question or asks for another answer. Theirs come first, so the
// numbers other devices know stay what they were; the way this device shows stays the one that is shown.
function fork(mine, theirs, f) {
  const T = versionsAt(theirs, f), M = versionsAt(mine, f), list = T.list.slice();
  let active = 0;
  M.list.forEach((tail, k) => {
    let at = list.findIndex(t => isPrefix(tail, t));                       // already there, or the start of one that is
    if (at < 0) { at = list.findIndex(t => isPrefix(t, tail)); if (at >= 0) list[at] = tail; else at = list.push(tail) - 1; }
    if (k === M.vi) active = at;
  });
  const head = theirs.slice(0, f), tail = list[active];
  if (list.length === 1) return [...head, ...tail];
  return [...head, { ...tail[0], versions: list, vi: active }, ...tail.slice(1)];
}

// How a field of a chat (other than its messages) is settled when both sides changed it to different things.
const CHOICE = new Set(['title', 'titled', 'pinned', 'archived', 'projectId', 'envId', 'brief', 'taskId', 'createdAt']);
const SETS = new Set(['labels', 'maskWords']);
const MAPS = new Set(['maskMap']);
const NOT_KEPT = new Set(['_slim']);       // marks of the old storage code, never part of a chat

function mergeSet(b, m, t) {
  const has = (l, x) => Array.isArray(l) && l.some(y => eq(x, y));
  const out = t.filter(x => has(m, x) || b === UNKNOWN || !has(b, x));
  for (const x of m) if (!has(t, x) && (b === UNKNOWN || !has(b, x))) out.push(x);
  return out;
}

// base: the copy both sides started from, or null when there is none. mine: the chat on this device.
// theirs: the chat on the server. Gives { kind, chat, copy?, notes }:
//   same | theirs | mine: one of the two is the answer as it is.
//   merged | forked: chat holds what both sides did; it has to be uploaded.
//   copy: something that cannot be put together was changed on both sides; chat is theirs and copy is mine,
//         to be kept as a chat of its own.
export function mergeChat(base, mine, theirs) {
  const notes = [];
  for (const k of NOT_KEPT) { if (k in mine) { mine = { ...mine }; delete mine[k]; } }
  if (eq(mine, theirs)) return { kind: 'same', chat: theirs, notes };
  if (base && eq(mine, base)) return { kind: 'theirs', chat: theirs, notes };
  if (base && eq(theirs, base)) return { kind: 'mine', chat: mine, notes };

  const M = mine.messages || [], T = theirs.messages || [], B = base ? base.messages || [] : null;
  const p = lcp(M, T);
  let messages, forked = false;
  if (eq(M, T)) messages = T;
  else if (B && eq(M, B)) messages = T;                    // only they changed the conversation
  else if (B && eq(T, B)) messages = M;                    // only I did
  else if (p === M.length) messages = T;                   // they have all I have and more
  else if (p === T.length) messages = M;
  else if (T.slice(p).every(m => m.task)) messages = [...M, ...T.slice(p)];   // the server added results of a scheduled task
  else { messages = fork(M, T, p); forked = true; }

  const chat = { ...theirs };
  let copy = false;
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs), ...(base ? Object.keys(base) : [])]);
  for (const k of keys) {
    if (k === 'messages' || k === 'id') continue;
    const m = mine[k], t = theirs[k], b = base ? base[k] : UNKNOWN;
    let v;
    if (eq(m, t)) v = t;
    else if (b !== UNKNOWN && eq(m, b)) v = t;
    else if (b !== UNKNOWN && eq(t, b)) v = m;
    else if (b === UNKNOWN && (m === undefined || t === undefined)) v = m === undefined ? t : m;
    else if (k === 'updatedAt') v = Math.max(m || 0, t || 0);
    else if (k === 'unread') v = !!(m || t);
    else if (SETS.has(k)) v = mergeSet(b, m || [], t || []);
    else if (MAPS.has(k)) v = merge3(b === UNKNOWN ? UNKNOWN : b || {}, m || {}, t || {}, { counter: () => false, choice: () => true }).value;
    else if (CHOICE.has(k)) { v = m === undefined ? t : m; if (k === 'title' && t !== undefined) notes.push({ code: 'title', theirs: t }); }
    else { copy = true; break; }
    if (v === undefined) delete chat[k]; else chat[k] = v;
  }
  if (copy) return { kind: 'copy', chat: theirs, copy: mine, notes };
  chat.messages = messages;
  if (eq(chat, theirs)) return { kind: 'theirs', chat: theirs, notes };
  if (eq(chat, mine)) return { kind: 'mine', chat: mine, notes };
  if (forked) notes.push({ code: 'forked', at: p });
  return { kind: forked ? 'forked' : 'merged', chat, notes };
}

// A copy from which the old storage code left out the attachments gets them back from the server's copy,
// wherever the message around them is otherwise the same. Only the upgrade needs this.
export function unslim(mine, theirs) {
  const T = theirs.messages || [];
  const messages = (mine.messages || []).map((m, i) => {
    const t = T[i];
    if (!t || !Array.isArray(m.content) || !Array.isArray(t.content) || m.content.length !== t.content.length || !m.content.some(b => b && b.dropped)) return m;
    const same = m.content.every((b, k) => b && b.dropped ? t.content[k] && t.content[k].fileName === b.fileName : eq(b, t.content[k]));
    return same && eq({ ...m, content: 0 }, { ...t, content: 0 }) ? t : m;
  });
  const { _slim, ...rest } = mine;
  return { ...rest, messages };
}

// ---------- settings and projects ----------

// Puts together what two devices did to one record of settings or projects.
// policy.counter(path): this number is a count that both sides add to. policy.choice(path, mine, theirs): when both
// sides set this to different things one of them may simply stand (a switch, a pick from a list); anything else
// is something a person wrote, and my version of it is handed back in aside.
// Gives { value, aside: [{ path, value }] }.
export function merge3(base, mine, theirs, policy, path = '', aside = []) {
  const done = value => ({ value, aside });
  if (base !== UNKNOWN && eq(mine, base)) return done(theirs);
  if (base !== UNKNOWN && eq(theirs, base)) return done(mine);
  // Both changed it. "Both are the same now" only settles it where nothing below is a count: two devices that
  // each added one to a count show the same number, and the answer is two more, not one.
  if (base === UNKNOWN && eq(mine, theirs)) return done(theirs);
  if (mine === undefined || theirs === undefined) return done(mine === undefined ? theirs : mine);   // removed against changed: the change stays
  if (typeof mine === 'number' && typeof theirs === 'number' && policy.counter(path)) {
    if (base === UNKNOWN) return done(Math.max(mine, theirs));
    return done(mine + theirs - (typeof base === 'number' ? base : 0));
  }
  const sub = (b, key) => b === UNKNOWN ? UNKNOWN : isObj(b) ? b[key] : undefined;
  if (isObj(mine) && isObj(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge3(sub(base, k), mine[k], theirs[k], policy, path ? path + '.' + k : k, aside).value;
      if (v !== undefined) out[k] = v;
    }
    return done(out);
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const withIds = l => l.every(x => isObj(x) && typeof x.id === 'string');
    if (withIds(mine) && withIds(theirs)) {
      const find = (l, id) => Array.isArray(l) ? l.find(x => isObj(x) && x.id === id) : undefined, out = [];
      for (const id of new Set([...theirs, ...mine].map(x => x.id))) {
        const v = merge3(base === UNKNOWN ? UNKNOWN : find(base, id), find(mine, id), find(theirs, id), policy, path + '#' + id, aside).value;
        if (v !== undefined) out.push(v);
      }
      return done(out);
    }
    if ([...mine, ...theirs].every(x => x === null || typeof x !== 'object')) return done(mergeSet(base === UNKNOWN ? UNKNOWN : Array.isArray(base) ? base : [], mine, theirs));
  }
  if (eq(mine, theirs)) return done(theirs);
  if (!policy.choice(path, mine, theirs)) aside.push({ path, value: mine });
  return done(theirs);
}

const CHOICES = /^(model|provider|theme|look|effort|imageModel|modelPicked|localUrl|maxTokens|voice\.[^.]+|research\.[^.]+|sandbox\.(on|internet|env)|compare\.on|council\.on)$/;
export const SETTINGS_POLICY = {
  counter: p => /^spend\.days\.[^.]+\..+\.(in|out|n)$/.test(p) || /^saved\.[^.]+$/.test(p),
  choice: (p, a, b) => [a, b].every(x => typeof x === 'boolean' || typeof x === 'number') || CHOICES.test(p),
};
export const PROJECTS_POLICY = { counter: () => false, choice: (p, a, b) => [a, b].every(x => typeof x === 'boolean' || typeof x === 'number') };

// ---------- the steps of one round of sync ----------

// What to do with the list of changes the server gave: [[id, rev, gone]].
// recs: { id: { rev, dirty } } of the chats this device has. tombs: { id: { base } } of the chats deleted here
// and not yet on the server. streaming: ids of chats that are being answered right now.
// Gives { ops, fetch: { id: why }, unfetch: [ids], notices }.
export function planPull(changes, recs, tombs, streaming = new Set()) {
  const ops = [], fetch = {}, unfetch = [], notices = [];
  for (const [id, rev, gone] of changes) {
    const rec = recs[id], tomb = tombs[id];
    if (gone) {
      unfetch.push(id);
      if (tomb) { ops.push({ op: 'removeTomb', id }); continue; }           // deleted there as well: nothing left to send
      if (!rec || rec.rev > rev) continue;
      if (rec.dirty || streaming.has(id)) { ops.push({ op: 'rebase', id, rev }); notices.push({ code: 'kept-deleted-elsewhere', id }); }
      else ops.push({ op: 'removeChat', id });
    } else if (tomb) {
      // Deleted here, changed there after the version that was deleted: the change is kept and the chat comes back.
      if (tomb.base !== rev) { ops.push({ op: 'removeTomb', id }); fetch[id] = 'changed'; notices.push({ code: 'delete-undone', id }); }
    } else if (!rec || rec.rev < rev) fetch[id] = rec ? 'changed' : 'new';
  }
  return { ops, fetch, unfetch, notices };
}

// What to do with a chat that came from the server. rec: { rev, dirty } of the copy here, or null.
export function decideIncoming(rec, incoming, ctx = {}) {
  if (ctx.canOpen === false) return 'undecodable';
  if (!rec || rec.stub) return 'take';                     // nothing here, or only the marks of it
  if (rec.rev === incoming.rev) return 'known';
  if (ctx.streaming) return 'defer';
  return rec.dirty ? 'merge' : 'take';
}

// What to send. recs: { id: { rev, dirty, seq, size, pending, sealedWith } }, tombs: { id: { base } },
// notes.fetch: chats that first have to be put together with the server's copy.
export function planPush(recs, tombs, docs, notes, limits, lock = { kid: '' }) {
  const chats = [], skipped = [];
  for (const [id, r] of Object.entries(recs)) {
    if (!r.dirty || r.stub) continue;
    if (r.pending) skipped.push({ id, why: 'answering' });
    else if (notes.fetch && notes.fetch[id]) skipped.push({ id, why: 'merge-first' });
    else if (r.size > limits.maxChat) skipped.push({ id, why: 'too-big', size: r.size });
    else if ((r.sealedWith || '') !== (lock.kid || '')) skipped.push({ id, why: 'other-key' });
    else chats.push({ id, base: r.rev, seq: r.seq, size: r.size || 0 });
  }
  const del = Object.entries(tombs).map(([id, t]) => ({ id, base: t.base }));
  const out = { chats, del, skipped };
  for (const name of ['settings', 'projects']) { const d = docs[name]; if (d && d.dirty) out[name] = { base: d.rev, seq: d.seq }; }
  return out;
}

// What the answer to an upload means. sent: what planPush gave. recs/tombs: as they are now (the person may
// have gone on while the request was under way). Gives ops and the ids to fetch.
export function afterPush(sent, answer, recs, tombs) {
  const ops = [], fetch = {}, refused = {};
  for (const c of sent.chats) {
    const rev = answer.revs && answer.revs[c.id], rec = recs[c.id];
    if (rev) {
      if (!rec) { if (tombs[c.id]) ops.push({ op: 'putTomb', tomb: { ...tombs[c.id], base: rev } }); }   // deleted here meanwhile
      else if (rec.seq === c.seq) ops.push({ op: 'clean', id: c.id, rev });
      else ops.push({ op: 'synced', id: c.id, rev });      // changed again since: what was sent is the new base
    }
  }
  for (const id of answer.conflicts || []) fetch[id] = 'conflict';
  for (const r of answer.refused || []) refused[r.id] = r.why;
  for (const d of sent.del) {
    if (answer.revs && d.id in answer.revs) ops.push({ op: 'removeTomb', id: d.id });
    else if ((answer.conflicts || []).includes(d.id)) ops.push({ op: 'removeTomb', id: d.id });   // changed there: it comes back
  }
  return { ops, fetch, refused };
}

// The one line under the list of chats, and why. state: { locked, offline, auth, oldServer, busy, toFetch, dirty,
// tombs, unstored, refused: { id: why }, docsDirty, lastOk, encrypted }.
export function statusOf(s) {
  const waiting = (s.dirty || 0) + (s.tombs || 0) + (s.docsDirty || 0);
  const big = Object.values(s.refused || {}).filter(w => w === 'too-big').length;
  if (s.oldServer) return { level: 'bad', text: 'The server is older than this page. Nothing is synced; everything stays on this device.' };
  if (s.unstored) return { level: 'bad', text: `Browser storage is full: ${s.unstored} ${s.unstored === 1 ? 'chat is' : 'chats are'} only in this tab${waiting ? ' and not on the server yet' : ''}.` };
  if (s.locked) return { level: 'waiting', text: waiting ? `Locked. ${waiting} ${waiting === 1 ? 'change waits' : 'changes wait'} for your passphrase.` : 'Locked.' };
  if (s.auth) return { level: 'waiting', text: `Your session ended. ${waiting ? waiting + ' changes are only on this device. ' : ''}Reload to sign in again.` };
  if (s.offline) return { level: 'waiting', text: waiting ? `Offline. ${waiting} ${waiting === 1 ? 'change is' : 'changes are'} only on this device.` : 'Offline.' };
  if (s.busy || s.toFetch) return { level: 'busy', text: s.toFetch ? `Downloading ${s.toFetch} ${s.toFetch === 1 ? 'chat' : 'chats'}` : 'Syncing' };
  if (big) return { level: 'bad', text: `${big} ${big === 1 ? 'chat is' : 'chats are'} too big for the server and only on this device.` };
  if (waiting) return { level: 'waiting', text: `${waiting} ${waiting === 1 ? 'change is' : 'changes are'} not on the server yet.` };
  if (s.unkept) return { level: 'waiting', text: `${s.unkept} ${s.unkept === 1 ? 'chat does' : 'chats do'} not fit on this device; ${s.unkept === 1 ? 'it is' : 'they are'} on the server.` };
  return { level: 'ok', text: `Everything is on the server${s.encrypted ? ', encrypted' : ''}.` };
}

// ---------- the upgrade ----------

// The hash the old code kept per chat, exactly as it made it, so that the upgrade can tell which chats the
// server already has as they are here.
export const legacyHash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };

// What the first run of the new code does with what the old code left in localStorage.
// legacy: { chats: [..], sig: { id: hash }, since, lockSalt }. Gives per chat how it starts in the new store, and
// the ids the old notes knew that are not here (they are fetched, never deleted).
export function planImport(legacy) {
  const tag = legacy.lockSalt || '', sig = legacy.sig || {}, recs = [], fetch = {};
  for (const c of legacy.chats || []) {
    if (!c || !c.id || c.private) continue;
    const { _slim, ...body } = c;
    const known = sig[c.id] !== undefined, clean = known && !c._slim && sig[c.id] === legacyHash(tag + JSON.stringify(c));
    recs.push({ id: c.id, body, rev: 0, dirty: 1, seq: 1, start: clean ? 'clean' : known ? 'check' : 'new', slim: !!c._slim });
  }
  const here = new Set(recs.map(r => r.id));
  for (const id of Object.keys(sig)) if (!here.has(id)) fetch[id] = 'missing-here';
  return { recs, fetch, since: legacy.since || 0 };
}
