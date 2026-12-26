// Notifications (Settings › Notifications): messages from Sleutel while it is open in another tab or window: a reply is
// done, a command waits for an OK, a scheduled task has a result. They come from this page and its service worker
// (web/sw.js), not from the server, and only while the page is not in view. Set per device: each browser asks for its
// own permission, so what to show is kept in this browser's storage, not in the settings every device shares.
// Whatever the notifications are set to, the page itself says which chats want to be looked at: a reply that ended while
// nobody looked at it marks its chat as the result of a scheduled task does (unread: the row says '(new result)', and
// the mark syncs), and the tab's title counts those chats and those with a command that waits (ui/thread.js paintTop).
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { LSK, read } from '../core/storage.js';
import { answerOf } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { renderList } from '../ui/sidebar.js';
import { paintTop } from '../ui/thread.js';
import { badge, setStatus, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';
import { afterPaint } from '../ui/settings.js';
import { isIos, isStandalone, openWhenThere } from '../ui/install.js';

const KEY = () => LSK('notify.v1');
const DEFAULTS = { reply: true, waiting: true, tasks: true, words: false };
const prefs = () => { const p = read(KEY(), {}); return { ...DEFAULTS, ...(p && typeof p === 'object' ? p : {}) }; };
const keep = p => { try { localStorage.setItem(KEY(), JSON.stringify(p)); } catch { /* not kept: the defaults hold */ } };
// One switch of the page, saved the way every setting is (ui/settings-save.js), but on this device only.
const flag = (key, label, id) => ({ label, el: { id }, get: () => prefs()[key], set: v => keep({ ...prefs(), [key]: !!v }) });
const REPLY = flag('reply', 'A reply is done', 'notifyReply'), WAITING = flag('waiting', 'The computer waits for my OK', 'notifyWaiting');
const TASKS = flag('tasks', 'A scheduled task has a result', 'notifyTasks'), WORDS = flag('words', 'Show what was said', 'notifyWords');

// Whether this browser can show them, and what it said when asked: 'none', 'default', 'granted' or 'denied'.
const can = () => 'Notification' in window && 'serviceWorker' in navigator;
const permission = () => can() ? Notification.permission : 'none';
// What was said in a chat (its name, and the start of a reply or of a task's result) goes into a notification of any
// kind only when the person asked for it, with a switch of its own, never while encryption is on (a notification can
// be read on a locked screen), and never from a private chat.
const words = chat => prefs().words && !S.lock && !!chat && !chat.private;
const startOf = t => { const s = String(t || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[#*_>`|~[\]()]/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > 140 ? s.slice(0, 139).replace(/\s+\S*$/, '') + '…' : s; };

// Shows one notification. Android does not let a page make one (new Notification() throws there): it goes through the
// service worker, which also opens its chat when it is clicked (web/sw.js). A page without a service worker (Sleutel
// on a plain http address) makes its own. Gives whether it was shown.
async function show(title, body, chatId, tag) {
  if (permission() !== 'granted') return false;
  const opts = { body, tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { chat: chatId || '' } };
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return true; }
    const n = new Notification(title, opts);
    n.onclick = () => { n.close(); window.focus(); if (chatId) openWhenThere(chatId); };
    return true;
  } catch { return false; }
}
const chatById = id => (app.chats || []).find(c => c.id === id) || null;

// A reply that ended (told by chat/send.js through main.js) while nobody looked at it: Sleutel was in the background, or
// another chat (or none) was open. Its chat is marked; while Sleutel is in the background a notification says so too.
// A reply the person stopped is not news to them.
export function notifyReplyDone(chatId) {
  const chat = chatById(chatId), m = chat && [...chat.messages].reverse().find(x => x.role === 'assistant');
  if (!m || m.stopped) return;
  if (document.hidden || app.currentId !== chatId) { chat.unread = true; saveChats(); renderList(); paintTop(); }
  if (!document.hidden || !prefs().reply) return;
  const said = words(chat) && startOf(answerOf(m));
  show(said ? chat.title || 'Sleutel' : 'Sleutel', said || (m.error ? 'A reply could not be finished.' : 'A reply is done.'), chatId, 'reply-' + chatId);
}
// A command that waits for Run or Skip (sandbox/tool.js): the tab's title counts its chat (app.waiting holds it already;
// the end of the wait is drawn with the next title, at the latest when the reply ends), and while Sleutel is in the
// background a notification says so.
export function notifyWaiting(chatId) {
  paintTop();
  if (!document.hidden || !prefs().waiting) return;
  const chat = chatById(chatId);
  show(words(chat) ? chat.title || 'Sleutel' : 'Sleutel', 'A command waits for your OK.', chatId, 'waiting-' + chatId);
}
// The results of scheduled tasks are messages that the server adds to the chat of the task (api/lib/tasks.js); they
// reach this browser with a pull, which tells 'data-changed'. A result is news once: what this page already had when it
// started, or saw before, is not, and neither is what was made more than ten minutes before the page started.
const seen = new Set();
let since = 0;
function newResults() {
  const fresh = [];
  for (const c of app.chats || []) for (const m of c.messages || []) {
    if (m.role !== 'assistant' || !m.task) continue;
    const key = c.id + '|' + (m.at || '') + '|' + m.task;
    if (seen.has(key)) continue;
    seen.add(key);
    if (since && (m.at || 0) >= since) fresh.push({ chat: c, m });
  }
  return fresh;
}
// A pull may also bring a mark for the chat that is open here, from another device: in a tab in view that chat is being
// looked at, so the mark goes at once. The title is drawn again after every pull.
export function notifyTaskResults() {
  const open = !document.hidden && chatById(app.currentId);
  if (open && open.unread) { delete open.unread; saveChats(); renderList(); }
  paintTop();
  const fresh = newResults();
  if (!fresh.length || !document.hidden || !prefs().tasks) return;
  const [{ chat, m }] = fresh, said = fresh.length === 1 && words(chat) && startOf(answerOf(m));
  show(fresh.length > 1 ? 'Sleutel' : said ? chat.title || 'Sleutel' : 'Sleutel',
    fresh.length > 1 ? `${fresh.length} scheduled tasks have a result.` : said || 'A scheduled task has a result.', fresh.length > 1 ? '' : chat.id, 'task-' + chat.id);
}

// When the page starts: what is here is no news, and a click on a notification in the service worker opens its chat
// here, as the worker says: { type: 'open-chat', id }. Coming back to the tab reads the chat that is open in it (opening
// a chat reads it as well: ui/navigation.js openChat); either way the title is drawn again, as the open chat counts
// while the tab is in the background.
export function wireNotify() {
  newResults(); since = Date.now() - 10 * 60e3;
  document.addEventListener('visibilitychange', () => {
    const open = !document.hidden && chatById(app.currentId);
    if (open && open.unread) { delete open.unread; saveChats(); renderList(); }
    paintTop();
  });
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', e => {
    const d = e.data || {};
    if (d.type === 'open-chat' && typeof d.id === 'string' && d.id) openWhenThere(d.id);
  });
  if (navigator.serviceWorker.startMessages) navigator.serviceWorker.startMessages();
}

/* ---- Settings › Notifications ---- */
export const notifySettings = { box: 'setNotify', holds: [/^notify/], fill: fillNotify };
let told = null, watching = false;          // what Allow or Send a test came to, for the status line until Settings closes
function fillNotify(box) {
  if (!watching && $('settings')) { watching = true; $('settings').addEventListener('close', () => { told = null; }); }
  box.textContent = '';
  const state = permission(), row = o => settingRow(o).row;
  const here = settingSection({ id: 'notifyBrowser', title: 'This browser' });
  const ask = state === 'default' ? { label: 'Allow', id: 'notifyAllow', run: () => allow(box) }
    : state === 'granted' ? badge('Allowed', 'ok') : badge(state === 'denied' ? 'Blocked in the browser' : 'Not available in this browser', state === 'denied' ? 'warn' : '');
  const desc = state === 'denied' ? "Allow notifications for this site in your browser's site settings."
    : state === 'none' ? (isIos() && !isStandalone() ? 'Install Sleutel as an app first.' : 'This browser does not show notifications of websites.')
    : 'Your browser asks once; change it later in its site settings.';
  const perm = settingRow({ name: 'Notifications', desc, control: ask, id: state === 'default' ? 'notifyAllow' : 'notifyState', status: 'notifyStatus' });
  here.appendChild(perm.row);
  if (state === 'granted') here.appendChild(row({ name: 'Send a test', desc: 'Shows a notification now.', control: { label: 'Send a test', id: 'notifyTest', run: test } }));
  const when = settingSection({ id: 'notifyWhen', title: 'Notify me when' });
  const locked = !!S.lock;
  when.append(
    row({ name: 'A reply is done', desc: 'Only while Sleutel is in the background.', control: switchEl({ id: 'notifyReply', checked: REPLY.get(), onChange: v => saveSetting(REPLY, v) }) }),
    row({ name: 'The computer waits for my OK', desc: 'A command waits for Run or Skip.', control: switchEl({ id: 'notifyWaiting', checked: WAITING.get(), onChange: v => saveSetting(WAITING, v) }) }),
    row({ name: 'A scheduled task has a result', desc: 'When the result reaches this browser.', control: switchEl({ id: 'notifyTasks', checked: TASKS.get(), onChange: v => saveSetting(TASKS, v) }) }));
  // For every kind above: a row of its own, not under one of them.
  const what = settingSection({ id: 'notifyWhat', title: 'What they show' });
  what.appendChild(row({ name: 'Show what was said', desc: "Puts the chat's name, and the start of a reply or of a task's result, in the notification. Never for a private chat; always off while encryption is on.",
    control: switchEl({ id: 'notifyWords', checked: !locked && WORDS.get(), disabled: locked, onChange: v => saveSetting(WORDS, v) }) }));
  box.append(here, when, what);
  if (told) { const t = told; afterPaint(() => { const line = $('notifyStatus'); if (line) setStatus(line, t[0], t[1]); }); }
}
// The browser asks the person once. The page is drawn anew with the answer; the focus goes to Send a test, or to the
// row that says the answer.
async function allow(box) {
  let answer = 'default';
  try { answer = await Notification.requestPermission(); } catch { /* an old browser that takes a callback: it says no */ }
  told = answer === 'granted' ? ['ok', 'Notifications are allowed in this browser.'] : answer === 'denied' ? ['warn', 'The browser blocks notifications for this site.'] : ['', 'Nothing was allowed.'];
  fillNotify(box);
  const to = $('notifyTest') || $('notifyAllow') || $('ss-notifyBrowser');
  if (to) { if (!to.matches('button')) to.tabIndex = -1; to.focus(); }
}
async function test() {
  const ok = await show('Notifications work', 'This is how Sleutel lets you know.', '', 'test');
  told = ok ? ['ok', 'Sent. It shows at the edge of your screen, or in the list of notifications of your device.'] : ['bad', 'The notification could not be shown.'];
  const line = $('notifyStatus'); if (line) setStatus(line, told[0], told[1]);
}
