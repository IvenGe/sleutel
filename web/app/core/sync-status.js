// The line that says how sync is doing (SYNC-DESIGN 5.11, H8): one row for every state, the first that holds wins, so
// that "Everything is on the server" is said only when it is true. Pure: it reads what it is given and nothing else.

// s, what the engine knows (core/sync.js status()); every field may be missing:
//   phase 'local' (not signed in); net 'old-server' | 'sync2' | 'auth' (the session ended) | 'offline', and refused
//   (413 or 507) when the server answered but did not take the upload, the status (500 or more) of the Sleutel server
//   that answered with an error of its own, or the status (400 to 499) of the Sleutel server, or what stands in front of
//   it, that refused the round; quota true (the storage is full), 'no-store' or
//   'not-saved' (the encrypted copy in this browser could not be written for another reason, which saveWhy says);
//   tabNewer (chats newer in this tab than in the storage); lock 'ASK-ON' | 'ASK-CHANGED' | 'ASK-OFF' | 'ASK-ON-OR-OFF' | 'LOCKED';
//   busy, toFetch, converting (with decrypting when the lock went); held {tooBig, otherKey, conflict} and undecodable;
//   lostOnServer; unsent {chats, deletes, docs} (N, their sum); room; proposals; lastOk (when a round last ended well);
//   encrypted; maxChatMB; oldSeen (an older page used the account then, in the last day); names: the titles behind the
//   numbers, {unsent, docs ('settings', 'projects'), tooBig, otherKey, conflict}; timeOf(ms): the clock text, HH:MM.
// Gives {row, level, text, detail}: row is the number of 5.11's table, level 'info' | 'ok' | 'busy' | 'waiting' |
// 'bad', detail a list of sentences that name the chats behind the numbers.
const num = x => (Number.isFinite(x) && x > 0 ? x : 0);
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const hhmm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// A few chats by name, and what else there is, as one phrase: “A”, “B”, “C”, 2 more chats and your settings. At most
// three chats are named; the rest are counted.
function phrase(chats, others = []) {
  const named = chats.slice(0, 3), more = chats.length - named.length;
  const items = [...named, ...(more ? [others.length ? many(more, 'more chat', 'more chats') : `${more} more`] : []), ...others];
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '';
}
const quoted = list => (Array.isArray(list) ? list : []).map(t => `“${typeof t === 'string' && t.trim() ? t : 'Untitled chat'}”`);

// What the detail says: each kind of chat the line counts, by name, and an older page seen on the account.
function detailOf(s, at) {
  const n = s.names && typeof s.names === 'object' ? s.names : {}, out = [];
  const tooBig = quoted(n.tooBig), otherKey = quoted(n.otherKey), conflict = quoted(n.conflict);
  if (tooBig.length) out.push(`Too big to sync: ${phrase(tooBig)}. Make ${tooBig.length === 1 ? 'it' : 'them'} smaller.`);
  if (otherKey.length) out.push(`Sealed with an earlier passphrase: ${phrase(otherKey)}.`);
  if (conflict.length) out.push(`Could not be merged yet: ${phrase(conflict)}.`);
  const deletes = num(s.unsent && s.unsent.deletes);
  const chats = quoted(n.unsent), others = [...(Array.isArray(n.docs) ? n.docs : []).map(d => `your ${d}`), ...(deletes ? [`the delete of ${many(deletes, 'chat', 'chats')}`] : [])];
  if (chats.length || others.length) out.push(`Not on the server yet: ${phrase(chats, others)}.`);
  if (Number.isFinite(s.oldSeen) && s.oldSeen > 0) out.push(`An older version of the page was used with this account at ${at(s.oldSeen)}.`);
  return out;
}

export function statusOf(state) {
  const s = state && typeof state === 'object' ? state : {}, u = s.unsent || {}, h = s.held || {};
  const at = typeof s.timeOf === 'function' ? s.timeOf : hhmm;
  const N = num(u.chats) + num(u.deletes) + num(u.docs);
  const go = (row, level, text) => ({ row, level, text, detail: detailOf(s, at) });
  // "; 3 changes wait here", " 3 changes are only on this device." and the like, only when there are any.
  const wait = N ? `; ${many(N, 'change waits', 'changes wait')} here` : '';
  const only = where => (N ? ` ${many(N, 'change is', 'changes are')} only ${where}.` : '');
  if (s.phase === 'local') return go(1, 'info', 'Only on this device (not signed in).');
  if (s.net === 'old-server') return go(2, 'bad', 'The server is older than this page. Nothing is synced; everything stays on this device.');
  if (s.net === 'sync2') return go(3, 'waiting', 'This account now uses the newer sync. Reload the page to go on; nothing here is lost.');
  if (s.quota === 'no-store') return go(4, 'bad', 'This browser cannot keep chats; they are fetched at each start.');
  if (s.quota === 'not-saved') {
    const why = typeof s.saveWhy === 'string' && s.saveWhy ? `: ${s.saveWhy}` : '';
    return go(4, 'bad', `Encryption could not save${why}.${only('in this tab')} Download a backup to keep a copy.`);
  }
  if (s.quota) return go(4, 'bad', `Browser storage is full: nothing more can be saved on this device.${only('in this tab')} Download a backup or free space.`);
  if (num(s.tabNewer)) return go(5, 'bad', `Browser storage is full: ${many(num(s.tabNewer), 'chat is', 'chats are')} only in this tab${N ? ' and not on the server yet' : ''}.`);
  if (s.lock === 'ASK-ON') return go(6, 'waiting', `Encryption was turned on on another device. Enter the passphrase to go on syncing${wait}.`);
  if (s.lock === 'ASK-CHANGED') return go(7, 'waiting', `The passphrase was changed on another device. Enter the new passphrase${wait}.`);
  if (s.lock === 'ASK-OFF') return go(8, 'waiting', 'Encryption was turned off on another device. Enter your passphrase once to open what is stored here.');
  if (s.lock === 'ASK-ON-OR-OFF') return go(8, 'waiting', `Encryption is on on this device but not for your account. Choose to turn it on for the account or off here to go on syncing${wait}.`);
  if (s.lock === 'LOCKED') return go(9, 'waiting', `Locked.${N ? ` ${many(N, 'change waits', 'changes wait')} for your passphrase.` : ''}`);
  if (s.net === 'auth') return go(10, 'waiting', `Your session ended.${only('on this device')} Reload to sign in again.`);
  if (s.net === 'offline' && (s.refused === 413 || s.refused === 507)) {
    const why = s.refused === 413 ? 'it was too large for it' : 'it has no room left';
    return go(11, 'bad', `The server did not take the last upload, as ${why}; trying again.${only('on this device')}`);
  }
  // The Sleutel server answered with an error of its own (500 or more: the API failed, or nginx in front of it answered
  // 502 to 504 while it started again): the connection of this device is fine, so the line does not say Offline.
  if (s.net === 'offline' && Number.isFinite(s.refused) && s.refused >= 500) {
    return go(11, 'bad', `The Sleutel server is not answering right now (error ${s.refused}).${only('on this device')} Sleutel tries again every 20 seconds.`);
  }
  // The Sleutel server, or what stands in front of it, refused the round (400 to 499): a rate limit of nginx or Cloudflare
  // (429), a firewall page (403), a route the server refused. It answered, so the line does not say Offline either.
  if (s.net === 'offline' && s.refused === 429) {
    return go(11, 'bad', `The Sleutel server is refusing requests for a moment (error 429).${only('on this device')} Sleutel tries again every 20 seconds.`);
  }
  if (s.net === 'offline' && Number.isInteger(s.refused) && s.refused >= 400 && s.refused < 500) {
    return go(11, 'bad', `The Sleutel server refused to sync (error ${s.refused}).${only('on this device')} Sleutel tries again every 20 seconds.`);
  }
  if (s.net === 'offline') return go(11, 'waiting', `Offline.${only('on this device')}`);
  if (num(s.converting)) return go(12, 'busy', `${s.decrypting ? 'Decrypting' : 'Encrypting'} ${many(num(s.converting), 'chat', 'chats')}…`);
  if (num(s.toFetch)) return go(12, 'busy', `Downloading ${many(num(s.toFetch), 'chat', 'chats')}…`);
  // Before a round has ended well nothing is known to be on the server: the line says it is syncing.
  if (s.busy || !(Number.isFinite(s.lastOk) && s.lastOk > 0)) return go(12, 'busy', 'Syncing…');
  if (num(h.tooBig)) {
    const n = num(h.tooBig), mb = num(s.maxChatMB);
    return go(13, 'bad', `${many(n, 'chat is', 'chats are')} too big for the server${mb ? ` (over ${mb} MB)` : ''} and ${n === 1 ? 'is' : 'are'} only on this device.`);
  }
  const sealed = num(h.otherKey) + num(s.undecodable);
  if (sealed) return go(14, 'waiting', `${many(sealed, 'chat is', 'chats are')} sealed with an earlier passphrase and ${sealed === 1 ? 'waits' : 'wait'} for the device that changed it.`);
  if (num(h.conflict)) return go(15, 'waiting', `${many(num(h.conflict), 'chat', 'chats')} could not be merged yet; trying again.`);
  if (num(s.lostOnServer)) return go(16, 'bad', `The server lost ${many(num(s.lostOnServer), 'chat', 'chats')} that this device no longer holds in full.`);
  if (N) return go(17, 'waiting', `${many(N, 'change is', 'changes are')} not on the server yet.`);
  if (num(s.room)) return go(18, 'ok', `Everything is on the server. ${many(num(s.room), 'chat does', 'chats do')} not fit on this device; they are fetched when opened.`);
  if (num(s.proposals)) return go(19, 'ok', `Everything is on the server. Changes from an older version of the page wait for you (${num(s.proposals)}).`);
  return go(20, 'ok', `Everything is on the server${s.encrypted ? ', encrypted' : ''}. Checked at ${at(s.lastOk)}.`);
}
