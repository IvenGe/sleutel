'use strict';
// Shared chats: a read-only copy of a chat that anyone with the link can open. Here: the copies on disk, the
// list each user has of their own links, the public page, the routes to make, list, update and withdraw a link, taking
// back the links of a chat that is deleted, how long a link lives (its end, and the sweep that takes ended links off
// the disk), and when it was last opened. Not here: what the page looks like (sharepage.js).
const path = require('path');
const crypto = require('crypto');
const { isId } = require('./ids');
const { sharePageSoon, endedPage } = require('./sharepage');
const { zoned, fromZoned } = require('./schedule');
const { noRoom } = require('./file-rules');

const DAY = 864e5, MINUTE = 60e3;
// How long a new link works, by the word the page sends: a day, a week, a month, or until it is stopped (none). Only
// these words count, as they are written (own keys of this table: no name every object has); anything else, and a page
// of before that sends none, gets a week, so that no new link stays public for ever unless someone chose that.
const LIVES = { day: DAY, week: 7 * DAY, month: 30 * DAY, none: null };
const lifeOf = ttl => (typeof ttl === 'string' && Object.hasOwn(LIVES, ttl) ? LIVES[ttl] : LIVES.week);
// When a link made at `at` with that lifetime ends, or null for one until stopped. The days are those of the calendar of
// the person who shares, when the page sends its time zone (tz): a link made at noon ends at noon that many days later
// there, also when a change of summer time makes one of them 23 or 25 hours long (a time the clocks skip that day gives
// the same time after the jump, schedule.js fromZoned). A zone that is none (a page of before) gives days of 24 hours.
// The zone only counts here: nothing keeps it.
const zoneOk = tz => { if (typeof tz !== 'string' || !tz || tz.length > 64) return false; try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
function endOf(at, ttl, tz) {
  const life = lifeOf(ttl);
  if (life === null) return null;
  if (!zoneOk(tz)) return at + life;
  const z = zoned(at, tz);
  return fromZoned(z.y, z.mo, z.d + life / DAY, z.h, z.mi, tz) + (at % MINUTE);
}
// Has the copy or the line in the list x ended at time t? One without an end (every link of before) lives until it is
// stopped; one whose end is there but no number (damaged, written by hand) counts as ended: a link that cannot say until
// when it may be public is not public.
const ended = (x, t) => Object.hasOwn(x, 'endsAt') && !(Number.isFinite(x.endsAt) && t < x.endsAt);
// What stays of a link once the sweep took it (its tombstone): only its end, so that its address says for 30 days that
// it ended, and then that it does not exist. The sweep comes every 10 minutes at most.
const TOMB_DAYS = 30 * DAY, SWEEP_EVERY = 10 * MINUTE;
const TOMB = /^[A-Za-z0-9_-]{16,32}\.ended\.json$/;
// The file of a copy (not a tombstone, not the note of when it was opened, not a file being written), by its link.
const COPY = /^([A-Za-z0-9_-]{16,32})\.json$/;
// When a link was last opened is noted at most once a minute per link, so that a link opened by many does not write
// the disk at every visit; the moments of the notes are kept in memory, and once there are this many the ones older
// than a minute go (they would allow a note anyway).
const NOTES_KEPT = 1000;
// Why a chat cannot be shared, or null: the same for a new link and for an update of one.
function refusalOf(c) {
  if (!Array.isArray(c.messages) || !c.messages.length) return 'Nothing to share';
  if (c.messages.some(m => !m || typeof m !== 'object')) return 'Every message of a shared chat has to be an object.';
  return null;
}
// What a copy keeps of the chat the browser sent: only what the page shows, each part cut to size. It keeps the last
// messages, so that the link shows how the chat goes on now: at most 500 of them and at most 8,000,000 characters of
// text in all, each text counted as the copy keeps it (textOf). Walking back from the last message, a message that would
// take the total past 8,000,000 ends the copy; the last message is always kept. So one view of the largest copy holds a
// few tens of MB, not the half a gigabyte 500 messages of 200,000 characters took. left: how many messages came before
// the ones kept, which the page says (sharepage.js; only when there were some): those the page left out itself before
// it sent the copy (before, from 0 to a billion; web/app/features/shares.js copyOf keeps the same rules), and those
// left out here. A message longer than 200,000 characters keeps its first 200,000 and a line that says the rest is not
// in the copy. A copy made before these rules is shown as it is.
const MOST_MESSAGES = 500, MOST_TEXT = 200000, MOST_CHARS = 8000000, MOST_BEFORE = 1e9, REST = '\n\n[The rest of this message is not in the shared copy.]';
// Whether a text ends inside a code block, as the share page reads code blocks (sharepage.js mdHtml: a line that starts
// with ``` opens one, a line of ``` alone closes it).
const FENCE = '`'.repeat(3), OPENS = /^`{3}/, CLOSES = /^`{3}\s*$/;
const inCode = t => { let open = false; for (const l of t.split('\n')) open = open ? !CLOSES.test(l) : OPENS.test(l); return open; };
// A reply cut inside a code block has it closed before the line about the rest, so that the page shows that line as a
// note and not as a line of the code; a question of one's own is shown as it was written (never as Markdown).
const textOf = m => {
  const t = String(m.text || '');
  if (t.length <= MOST_TEXT) return t;
  const head = t.slice(0, MOST_TEXT);
  return head + (m.role !== 'user' && inCode(head) ? '\n' + FENCE : '') + REST;
};
const beforeOf = n => (Number.isSafeInteger(n) && n >= 0 && n <= MOST_BEFORE ? n : 0);
const cleanOf = (c, before) => {
  const kept = []; let chars = 0;
  for (let i = c.messages.length - 1; i >= 0 && kept.length < MOST_MESSAGES; i--) {
    const m = c.messages[i], text = textOf(m);
    if (kept.length && chars + text.length > MOST_CHARS) break;
    chars += text.length;
    kept.push({ role: m.role === 'user' ? 'user' : 'assistant', text, files: Array.isArray(m.files) ? m.files.slice(0, 20).map(f => String(f).slice(0, 200)) : [], model: m.model ? String(m.model).slice(0, 80) : '' });
  }
  const left = beforeOf(before) + c.messages.length - kept.length;
  return { title: String(c.title || '').slice(0, 120), messages: kept.reverse(), ...(left ? { left } : {}) };
};
// What the answer of a new or updated link adds when the copy left messages out: how many (cut), so that the page says so.
const cutOf = clean => (clean.left ? { cut: clean.left } : {});
// The mark of a link of one reply (the body of POST /share, a copy), as its copy and its line keep it: only part: true.
const partOf = x => (x && x.part === true ? { part: true } : {});
// The first words of what a link of one reply shares, which its line in the list keeps (label), so that Settings can tell
// several replies of one chat apart: of the first message of the copy with text (the question, or the reply when the
// question holds only files), its first 60 characters on one line, a longer text cut with '…' (never inside a
// character). The copy holds that text already; a line made again from the copies gets it again (readList).
const LABEL = 60;
function labelOf(chat) {
  const m = (chat && Array.isArray(chat.messages) ? chat.messages : []).find(x => x && typeof x.text === 'string' && x.text.trim());
  if (!m) return '';
  const t = [...m.text.trimStart().slice(0, 4 * LABEL).replace(/\s+/g, ' ').trim()];
  return t.length > LABEL ? t.slice(0, LABEL - 1).join('').trimEnd() + '…' : t.join('');
}
// What the line of a link says of it besides its chat and its end: part and label for a link of one reply, else nothing.
const lineMark = (x, chat) => { if (x.part !== true) return {}; const label = labelOf(chat); return { part: true, ...(label ? { label } : {}) }; };

// dir: the folder that holds the copies, one file per link. log(...): where a failure is written down that the
// visitor only sees as a link that is not there. dirs(): the folders of the users, and at(dir): the account in one
// (accounts.dirs, accounts.at), for the sweep; without at the sweep goes through no folder.
// queueFrom: from how many bytes a copy is long enough that its visit waits its turn (servePublic). free(dir), minFree:
// the free space of the data disk (file-store.js free) and FILES_MIN_FREE_MB: a new copy and an update keep the floor of
// sync (file-rules.js noRoom), as chats and settings do; without free nothing is refused for room. keptPages, keptPage:
// how many bytes of drawn pages are kept in memory in all (64 MB), and the largest page that is kept (16 MB; serveNow).
module.exports = function createShares({ dir: sharesDir, files, now, log = () => {}, dirs = () => [], at = null, queueFrom = 1 << 20, free = null, minFree = 0,
  keptPages = 64 << 20, keptPage = 16 << 20 }) {
  const SHARE_ID = /^[A-Za-z0-9_-]{16,32}$/;
  const copyFile = id => path.join(sharesDir, id + '.json'), tombFile = id => path.join(sharesDir, id + '.ended.json');
  // The note of when a link was last opened: { at } and nothing else, nothing about who opened it.
  const openedFile = id => path.join(sharesDir, id + '.opened.json');
  const head = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
  // A link whose end has come, before the sweep took it (its copy says so) or after (its tombstone, for 30 days). The
  // page never waits for the sweep: an ended link answers so from the moment it ends.
  function endedAt(id, sh, t) {
    if (sh && typeof sh === 'object') return ended(sh, t);
    const tomb = files.readJson(tombFile(id), null);
    return !!tomb && typeof tomb === 'object' && !(Number.isFinite(tomb.endsAt) && tomb.endsAt + TOMB_DAYS <= t);
  }
  // Answers a visitor who opened a link. pathname: the path of the address, as it came in. The page is drawn a message at
  // a time (sharepage.js sharePageSoon), so that the API answers everyone else while a long shared chat is drawn.
  // Visitors who open links at the same moment have their pages drawn one at a time, in the order they came: the API
  // then holds the copy and the page of one visit at a time, not of each (a few visitors of one long chat drawn side by
  // side ran it out of memory), and the first visitors get their page while the later ones wait, not all of them at the
  // end. A visit's copy is read only when its turn comes, a visitor who left while waiting is drawn nothing, and a visit
  // that fails fails alone: the one after it still has its turn. Only the visit of a long copy waits its turn: one whose
  // copy is short (under queueFrom bytes) or not there (a link that does not exist, or that ended and was swept) draws a
  // short page or none, so it is answered at once and never waits behind the long pages of others.
  // A visit whose page is kept for the version of its copy on the disk draws nothing either (serveNow), so it never waits.
  let turns = Promise.resolve();
  function servePublic(res, pathname) {
    const m = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(pathname), id = m && SHARE_ID.test(m[1]) ? m[1] : null;
    if (!id) return serveNow(res, pathname);
    const v = versionOf(id);
    if (v.size < queueFrom || keptFor(id, v)) return serveNow(res, pathname);
    const mine = turns.then(() => (res.destroyed ? undefined : serveNow(res, pathname)));
    turns = mine.catch(() => {});
    return mine;
  }
  // The page drawn of a copy is kept in memory by its link, for the version of its copy file on the disk (its size and
  // time of change), with the end of the copy: a visit of that version is answered from it, once the link is checked not
  // to have ended (by that end and the clock), and the check of the version says that its copy is still there (a link
  // stopped, of a deleted chat or swept has none: it is answered as before, 404 or 410, and its page is dropped). At most
  // keptPages bytes in all: the page shown least recently goes first (a Map keeps the order in which its keys were set,
  // and a page shown is set again); a page over keptPage is never kept. Stop sharing, Update link, the delete of a chat
  // and the sweep drop the page of their link at once (changed), and every such change counts (changes), so that a page
  // drawn while a link changed is not kept for a version it may not show. Nothing of it is written to the disk.
  const kept = new Map(); let keptBytes = 0, changes = 0;
  const versionOf = id => ({ size: files.size(copyFile(id)), time: files.modified(copyFile(id)) });
  // The ETag of a version names it and tells nothing of it: a hash of the link, the size and the time of change of its
  // copy file with a secret made when the API starts (the size and time themselves would tell any visitor the moment the
  // link was made or last updated, which the page does not say). After a restart a visitor gets the page once again.
  const tagSalt = crypto.randomBytes(16);
  const tagOf = (id, v) => '"' + crypto.createHash('sha256').update(tagSalt).update(`${id}\0${v.size}\0${v.time}`).digest('base64url').slice(0, 22) + '"';
  const keptFor = (id, v) => { const k = kept.get(id); return k && v.size > 0 && k.size === v.size && k.time === v.time ? k : null; };
  function unkeep(id) { const k = kept.get(id); if (k) { kept.delete(id); keptBytes -= k.html.length; } }
  function changed(id) { unkeep(id); changes++; }
  function keepPage(id, v, sh, html) {
    if (!Buffer.isBuffer(html) || html.length > keptPage || html.length > keptPages) return;
    unkeep(id);
    while (kept.size && keptBytes + html.length > keptPages) { const [oldest] = kept.keys(); unkeep(oldest); }
    kept.set(id, { size: v.size, time: v.time, end: Object.hasOwn(sh, 'endsAt') ? { endsAt: sh.endsAt } : {}, html });
    keptBytes += html.length;
  }
  // Does the visit name the version it has (If-None-Match, as a browser or a proxy sends it back)? '*' names any page
  // there is (star): once a page of the version is drawn, not before it, as a copy that cannot be drawn has none.
  const named = (res, etag, star = true) => {
    const h = res.req && res.req.headers ? res.req.headers['if-none-match'] : undefined;
    return typeof h === 'string' && h.split(',').some(t => { const x = t.trim().replace(/^W\//, ''); return (star && x === '*') || x === etag; });
  };
  // The answer of a link that shows: 304 and no body to a visit that has this version, else the page; both with the
  // version (ETag) and the headers of the page, and both an open.
  function show(res, id, etag, html) {
    opened(id);
    if (named(res, etag)) { const { 'content-type': _type, ...rest } = head; res.writeHead(304, { ...rest, etag }); return res.end(); }
    res.writeHead(200, { ...head, etag }); res.end(html);
  }
  async function serveNow(res, pathname) {
    const m = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(pathname), id = m && SHARE_ID.test(m[1]) ? m[1] : null;
    const v = id ? versionOf(id) : null, k = id ? keptFor(id, v) : null;
    if (k) {
      if (ended(k.end, now())) { unkeep(id); res.writeHead(410, head); return res.end(endedPage()); }
      kept.delete(id); kept.set(id, k);                // shown now: the last to go
      return show(res, id, tagOf(id, v), k.html);
    }
    if (id) unkeep(id);                                // another version, or no copy any more
    const sh = id ? files.readJson(copyFile(id), null) : null, drew = changes;
    // An ended link says so, with nothing of the chat, and with the headers of a link that is not there.
    if (id && endedAt(id, sh, now())) { res.writeHead(410, head); return res.end(endedPage()); }
    // A visit that has the version it asks for (its exact tag: '*' counts only for a page drawn) needs no page: it is not drawn.
    if (sh && sh.chat && typeof sh.chat === 'object' && Array.isArray(sh.chat.messages) && named(res, tagOf(id, v), false)) return show(res, id, tagOf(id, v), null);
    // The page is made before the answer begins, so a copy that cannot be shown (a damaged file) never leaves half
    // an answer behind: for the visitor it is a link that is not there.
    let html = null;
    try { if (sh && sh.chat && typeof sh.chat === 'object') html = await sharePageSoon(sh, () => res.destroyed); } catch (e) { log('the shared copy', m[1], 'cannot be shown:', e.message); }
    // A visitor who left while the page was drawn is drawn no more of it, and their visit is no open.
    if (res.destroyed) return;
    // A long chat takes a while to draw: a link stopped meanwhile is not there any more, and one that ended meanwhile, or
    // that the sweep took, says so, as it does to whoever opens it now.
    if (html !== null) {
      const still = files.exists(copyFile(id)) ? sh : null;
      if (endedAt(id, still, now())) { res.writeHead(410, head); return res.end(endedPage()); }
      if (!still) html = null;
    }
    if (html === null) { res.writeHead(404, head); return res.end('<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>'); }
    // Kept for the next visit only when nothing of any link changed while it was drawn, and its copy is still the version
    // that was read (the visit itself gets the page it drew, as before).
    const now2 = versionOf(id);
    if (changes === drew && now2.size === v.size && now2.time === v.time) keepPage(id, v, sh, html);
    show(res, id, tagOf(id, v), html);
  }
  // Notes that the link id was opened now, so that its owner sees when it was last read; every open counts, the owner's
  // and a link preview's too. Only the time is written: the request (its address, browser, sign-in) never comes here. The
  // moment is kept before the write is tried, so that a disk that refuses it is logged once a minute per link, not at
  // every visit; the visitor gets the page all the same.
  const notes = new Map();
  function opened(id) {
    const t = now(), last = notes.get(id);
    if (last !== undefined && t >= last && t - last < MINUTE) return;
    if (notes.size >= NOTES_KEPT) for (const [k, v] of notes) if (!(t >= v && t - v < MINUTE)) notes.delete(k);
    notes.set(id, t);
    try { files.writeJson(openedFile(id), { at: t }); } catch (e) { log('when shared link', id, 'was opened could not be noted:', e.message); }
  }
  // When the link of this line was last opened, as its note says; undefined for one never opened (or a damaged note).
  const lastOpenedOf = x => {
    if (typeof x.id !== 'string' || !SHARE_ID.test(x.id)) return undefined;
    const note = files.readJson(openedFile(x.id), null);
    return note && typeof note === 'object' && Number.isFinite(note.at) ? note.at : undefined;
  };
  // A link taken back or swept: its copy goes, and the note of when it was opened with it, and the page kept of it.
  const removeLink = id => { files.remove(copyFile(id)); files.remove(openedFile(id)); changed(id); };

  // The list a user has of their own links. A file that is not there, or that holds something else than a list of
  // links, counts as an empty list: a damaged file must not keep someone from sharing, or from taking a link back. A
  // read the disk refuses for a moment (EMFILE, EIO) throws: taken for an empty list, the list written after it would
  // hold only the new link, and the person's other links could never be taken back. strict (the sweep): a file that is
  // there but holds no list it can read throws too, as it may name links that work (a list cut off by a crash).
  function listOf(a, strict = false) {
    const text = files.readText(a.blob('shares'));
    let kept = null;
    try { kept = text === null ? null : JSON.parse(text); } catch (e) { if (strict || !(e instanceof SyntaxError)) throw e; }
    const list = kept && kept.list;
    if (strict && text !== null && !Array.isArray(list)) throw Object.assign(new Error('the list of links cannot be read'), { notList: true });
    return Array.isArray(list) ? list.filter(x => x && typeof x === 'object') : [];
  }
  const saveList = (a, list) => files.writeJson(a.blob('shares'), { list });
  // The list a new link is added to. A list that is there but cannot be read as one (cut off by a crash) would be written
  // anew with the new link alone, and the sweep would then take the person's other links for copies nobody has: their
  // lines are made again from the copies of this folder (each names its owner, and since IMPROVE3 its chat), ended ones
  // too, so that the sweep leaves their tombstones. A copy of a chat deleted meanwhile gets no line: the sweep takes it
  // away. A read the disk refuses (EMFILE, EIO), of the list or of the copies, goes on as an error, as with listOf.
  function listToAdd(a) { const { list, mended } = readList(a); return mended ? list.filter(x => !(x.chatId && deleted(a, x.chatId))) : list; }
  // The list as it is, or made again from the copies when it cannot be read (mended: true). A made-again list holds the
  // links of chats deleted meanwhile too: listToAdd leaves them out, listToChange takes them back.
  function readList(a) {
    try { return { list: listOf(a, true), mended: false }; } catch (e) { if (!(e instanceof SyntaxError) && !e.notList) throw e; }
    // The listing and the reads are strict: a line left out because the disk refused a read for a moment would be lost for good.
    const owner = path.basename(a.dir), list = [];
    for (const f of files.namesStrict(sharesDir)) {
      const m = COPY.exec(f); if (!m) continue;
      let copy; try { copy = files.readJsonIfThere(path.join(sharesDir, f)); } catch (e) { if (e instanceof SyntaxError) continue; throw e; }   // a damaged copy names no one
      const c = copy && copy.chat;
      if (!copy || typeof copy !== 'object' || copy.owner !== owner || !c || typeof c !== 'object') continue;
      const chatId = isId(copy.chatId) ? copy.chatId : '';
      list.push({ id: m[1], title: String(c.title || '').slice(0, 120), chatId, at: Number.isFinite(copy.at) ? copy.at : now(),
        ...(Object.hasOwn(copy, 'endsAt') ? { endsAt: copy.endsAt } : {}), ...(Number.isFinite(copy.updatedAt) ? { updatedAt: copy.updatedAt } : {}), ...lineMark(copy, c) });
    }
    return { list: list.sort((x, y) => x.at - y.at), mended: true };
  }
  // The list that Stop sharing, Update link, the delete of a chat and the list of links work on. A list that was cut off
  // is made again (readList) and written at once, and the copies of chats deleted meanwhile go with it: else a link the
  // page still shows would be answered 404 (which the page takes for 'already stopped') while it keeps opening. soft (the
  // list of links): a write of the list the disk refuses is logged, and the list is shown all the same.
  function mendList(a, soft = false) {
    const { list, mended } = readList(a);
    if (!mended) return { list, stale: [] };
    const stale = list.filter(x => x.chatId && deleted(a, x.chatId)), kept = list.filter(x => !stale.includes(x));
    for (const x of stale) removeLink(x.id);
    try { saveList(a, kept); } catch (e) { if (!soft) throw e; log('the list of links in', a.dir, 'was made again but could not be written:', e.message); }
    return { list: kept, stale };
  }
  const listToChange = (a, soft) => mendList(a, soft).list;
  // Takes back the links of this user that pass a test: the copies and their lines in the list. Gives how many
  // there were; when there were none, nothing is written.
  function drop(a, test) {
    const { list, stale } = mendList(a), gone = list.filter(test), before = stale.filter(test).length;   // before: taken back as the list was made again
    if (!gone.length) return before;
    for (const x of gone) if (typeof x.id === 'string' && SHARE_ID.test(x.id)) removeLink(x.id);
    saveList(a, list.filter(x => !gone.includes(x)));
    return before + gone.length;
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

  // Takes the links that ended off the disk: in every folder the lines that ended leave the list (in one write), and the
  // copy of each becomes its tombstone, which holds only its end (the copy's, else the line's, else now when neither is a
  // number); the tombstone is written before the copy goes, so that the address says it ended all the way. Then the
  // tombstones 30 days past their end, or with no end, go. A folder that fails is logged and the others are swept all the
  // same. It is all synchronous: no request comes between a read of a list and its write. A copy that no list names (a
  // failure between the two writes of an older POST) holds a whole chat that nobody can take back: it goes once its file
  // is a day old, and only in a sweep that read the list of every folder (named: the links they name), so that a link
  // that works is never taken for one that nobody has. Gives how many links were taken.
  let swept = null;
  function sweep() {
    const t = now(), named = new Set(); let n = 0, all = [], whole = !!at;
    swept = t;
    if (at) try { all = dirs(); } catch (e) { whole = false; log('the folders of the users could not be read for the sweep of ended links:', e.message); }
    // No folder at all while copies are on the disk: the listing of users/ failed (accounts.dirs gives none then), so no list was read.
    if (!all.length) whole = false;
    for (const dir of all) try { n += sweepList(at(dir), t, named); } catch (e) { whole = false; log('the ended links in', dir, 'could not be swept:', e.message); }
    for (const f of files.names(sharesDir)) {
      const copy = COPY.exec(f);
      if (copy) { if (whole && !named.has(copy[1]) && t - files.modified(path.join(sharesDir, f)) > DAY) removeLink(copy[1]); continue; }
      if (!TOMB.test(f)) continue;
      const tomb = files.readJson(path.join(sharesDir, f), null);
      if (!(tomb && Number.isFinite(tomb.endsAt)) || tomb.endsAt + TOMB_DAYS <= t) files.remove(path.join(sharesDir, f));
    }
    return n;
  }
  function sweepList(a, t, named) {
    const list = listOf(a, true), gone = list.filter(x => ended(x, t));
    for (const x of list) if (typeof x.id === 'string') named.add(x.id);
    if (!gone.length) return 0;
    for (const x of gone) {
      if (typeof x.id !== 'string' || !SHARE_ID.test(x.id)) continue;
      const copy = files.readJson(copyFile(x.id), null), end = [copy && copy.endsAt, x.endsAt].find(Number.isFinite);
      files.writeJson(tombFile(x.id), { endsAt: end === undefined ? t : end });
      removeLink(x.id);
    }
    saveList(a, list.filter(x => !gone.includes(x)));
    return gone.length;
  }
  // From the API's 30-second interval: the sweep once 10 minutes have passed since the last one (or none ran yet, or the
  // clock went back), as the clean-up of the trash goes (trash.js tick).
  function tick() {
    const t = now();
    if (swept === null || t < swept || t - swept >= SWEEP_EVERY) sweep();
  }

  // A device that has not heard of the delete yet would make (or bring up to date) a link that nothing takes back any more.
  const DELETED = 'This chat was deleted, so it cannot be shared.';
  // A link of one reply and the question before it (Share this reply, web/app/features/shares.js): its copy and its line
  // say part: true (only that value counts), so that the list says so and no Update link puts the whole chat under an
  // address that was given out for one reply.
  const PART = 'This link shares one reply; make a new link for it instead.';
  const routes = [
    // Only the links that still work, as they are stored, and when each was last opened where it was: one that ended
    // is no longer anyone's to copy or stop.
    ['GET', '/shares', ({ account: a, reply }) => {
      const t = now();
      reply(200, { shares: listToChange(a, true).filter(x => !ended(x, t)).map(x => { const o = lastOpenedOf(x); return o === undefined ? x : { ...x, lastOpened: o }; }) });
    }],
    ['POST', '/share', async ({ account: a, body, reply }) => {
      const b = await body(), c = b.chat || {}, refused = refusalOf(c);
      if (refused) return reply(400, { error: refused });
      if (deleted(a, c.id)) return reply(409, { error: DELETED });
      const clean = cleanOf(c, b.before);
      // the list is read before the copy is written: a copy without a line in the list could never be taken back. A link
      // until stopped keeps no end at all, as the links of before. The copy names its owner and its chat, so that its line
      // can be made again from it (listToAdd).
      const list = listToAdd(a), id = crypto.randomBytes(15).toString('base64url'), at = now(), ends = endOf(at, b.ttl, b.tz), end = ends === null ? {} : { endsAt: ends };
      const chatId = isId(c.id) ? c.id : '', part = partOf(b), copy = { at, ...end, owner: path.basename(a.dir), chatId, ...part, chat: clean };
      if (noRoom(free, a.dir, Buffer.byteLength(JSON.stringify(copy)), minFree)) return reply(507, { error: 'disk' });      // the disk is down to the floor of sync
      files.writeJson(copyFile(id), copy);
      // A copy whose line could not be written (a full disk, EIO) could never be taken back: it goes, and the error goes on.
      // The line of a link of one reply names what it shares (label), and the answer gives it for the page's own list.
      const mark = lineMark(part, clean);
      try { saveList(a, [...list, { id, title: clean.title, chatId, at, ...end, ...mark }]); }
      catch (e) { removeLink(id); throw e; }
      return reply(200, { id, url: '/share/' + id, ...end, ...cutOf(clean), ...(mark.label ? { label: mark.label } : {}) });
    }],
    // Update link: the chat as it is now under the same address, with the day it was first shared and its end as they
    // were. Only the one who shared it, only with that same chat, and only while the link works.
    ['PUT', /^\/share\/([A-Za-z0-9_-]{16,32})$/, async ({ account: a, match, body, reply }) => {
      const b = await body(), c = b.chat || {}, refused = refusalOf(c);
      if (refused) return reply(400, { error: refused });
      // The moment the body is there counts: a link that ended while it came is not brought up to date.
      const id = match[1], list = listToChange(a), line = list.find(x => x.id === id), t = now(), kept = files.readJson(copyFile(id), null);
      // An ended link says so also once the sweep took its line: its address says so to anyone (servePublic). The copy is
      // what the address shows, so a copy that says it ended is never brought back by a line that lost its end.
      if ((line && ended(line, t)) || endedAt(id, kept, t)) return reply(410, { error: 'This link has ended.' });
      // A delete of the chat on another device takes its links along (dropChat): the page has to hear that the chat is
      // gone, and fetch that news, not that someone stopped the link.
      if (!line) return deleted(a, c.id) ? reply(409, { error: DELETED }) : reply(404, { error: 'Not found' });
      // A link of one reply, by its line or by its copy (what the address shows, also when the line lost its mark).
      if (line.part === true || (kept && typeof kept === 'object' && kept.part === true)) return reply(409, { error: PART });
      if (!line.chatId) return reply(409, { error: 'This link belongs to no chat, so it cannot be updated.' });
      if (c.id !== line.chatId) return reply(409, { error: 'This link is of another chat.' });
      if (deleted(a, c.id)) return reply(409, { error: DELETED });
      const clean = cleanOf(c, b.before), end = Object.hasOwn(line, 'endsAt') ? { endsAt: line.endsAt } : {};
      const copy = { at: line.at, updatedAt: t, ...end, owner: path.basename(a.dir), chatId: line.chatId, chat: clean };
      if (noRoom(free, a.dir, Buffer.byteLength(JSON.stringify(copy)), minFree)) return reply(507, { error: 'disk' });      // as POST
      // As POST: the copy first, then its line, which says when it was brought up to date. The page kept of the copy before
      // goes at once.
      files.writeJson(copyFile(id), copy); changed(id);
      saveList(a, list.map(x => (x === line ? { ...x, title: clean.title, updatedAt: t } : x)));
      return reply(200, { id, url: '/share/' + id, ...end, updatedAt: t, ...cutOf(clean) });
    }],
    ['DELETE', /^\/share\/([A-Za-z0-9_-]{16,32})$/, ({ account: a, match, reply }) => {
      const list = listToChange(a); if (!list.some(x => x.id === match[1])) return reply(404, { error: 'Not found' });
      removeLink(match[1]);
      saveList(a, list.filter(x => x.id !== match[1])); return reply(200, { ok: true });
    }],
  ];
  // The page is public: server.js decides that it is answered without signing in.
  return { publicPage: { under: '/share/', serve: servePublic }, dropChat, dropDeleted, retry, sweep, tick, routes };
};
