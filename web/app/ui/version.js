// The version of Sleutel on the server and its updates from GitHub: two rows in Settings › General › This app, and a
// notice with Reload when the server has a newer page than the one that is open. The server writes what they show next
// to the page, and nginx serves it as it is (no API takes part, and the page never starts an update):
//   /version.json  { app, commit, at }  what install.sh installed: the version of the scripts (the folder they are in),
//                  the git commit (with +local for changes made on the server on top of it, or null) and when
//   /update.json   what the last run of sleutel-update found and did (update.sh, write_status)
// A page that install.sh put on a server loads its scripts from /app/<version>/; one served from /app/ without a
// version (the repository itself, the tests) has none, and then asks for neither file and shows nothing of this.
import { $, el, isSmall } from '../core/dom.js';
import { I } from '../core/icons.js';
import { app } from '../core/app.js';
import { SYNC } from '../core/sync.js';
import { settingRow } from './controls.js';

// The version of this page: the folder its scripts came from.
const MINE = (/\/app\/([0-9a-f]{12})\/ui\/version\.js$/.exec(new URL(import.meta.url).pathname) || [])[1] || '';
const REPO = 'https://github.com/IvenGe/sleutel';
const FIRST = 60000, EVERY = 30 * 60000;           // the first look 60 s after the start, then every half hour while shown
const WAIT = 8000;                                 // a file that has not come by then is not waited for any longer

// One of the two files, or null when it is not there or is something else: nginx answers a file it does not have with
// the page itself (try_files), and a server from before these files has neither. Never from a cache: the browser's is
// passed by, and the service worker leaves these files alone (web/sw.js answers only the page, its scripts and icons).
// An answer that does not come within WAIT counts as none: the next look asks again, and General is not held up.
async function read(file) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), WAIT);
  try {
    const res = await fetch(file, { cache: 'no-store', redirect: 'manual', signal: stop.signal });
    if (!res.ok) return null;
    const text = await res.text();
    if (!/^\s*\{/.test(text)) return null;
    const j = JSON.parse(text);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch { return null; } finally { clearTimeout(t); }
}
const isVersion = v => !!v && typeof v.app === 'string' && /^[0-9a-f]{12}$/.test(v.app);
const RESULTS = ['up-to-date', 'updated', 'failed', 'refused', 'skipped', 'error', 'off'];
const isStatus = u => !!u && typeof u.auto === 'boolean' && RESULTS.includes(u.result);
const str = v => typeof v === 'string' ? v : '';
const short = c => str(c).replace(/\+.*$/, '').slice(0, 7);
const base = c => str(c).replace(/\+.*$/, '');

// When, in words: "12 minutes ago". '' for a time that is not one.
function ago(at, now = Date.now()) {
  const t = Date.parse(str(at));
  if (!Number.isFinite(t)) return '';
  const m = Math.floor(Math.max(0, now - t) / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'} ago`;
  return m < 1 ? 'just now' : m < 60 ? n(m, 'minute') : h < 48 ? n(h, 'hour') : n(d, 'day');
}
const day = at => { const t = Date.parse(str(at)); return Number.isFinite(t) ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
// The repository the server updates from (REMOTE in update.env, without a name and password), as a name: "GitHub",
// the name of the server it is on, or the folder on this server; and its address on GitHub (null when it is not on
// GitHub). git takes an address (https://, ssh://, file://), git@host:owner/repo, and a folder.
function source(remote) {
  const r = str(remote).trim();
  if (!r) return { name: 'GitHub', web: REPO };
  let host = '', path = '';
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/.exec(r);
  if (scp) { host = scp[1]; path = '/' + scp[2]; }
  else try { const u = new URL(r); host = u.hostname; path = decodeURIComponent(u.pathname); } catch {}
  const gh = host.toLowerCase() === 'github.com', repo = path.replace(/\/+$/, '').replace(/\.git$/, '');
  return { name: gh ? 'GitHub' : host || path || r, web: gh && /^\/[^/]+\/[^/]+$/.test(repo) ? 'https://github.com' + repo : null };
}

// The line of the Version row: the commit, when it was installed, whether this window runs it yet, and a link to it on
// GitHub when GitHub has it.
function versionLine(v, u) {
  const c = str(v.commit), local = c.includes('+'), at = day(v.at);
  const what = c ? (local ? `${short(c)} with changes made on the server` : short(c)) : "This server's own copy";
  const f = document.createDocumentFragment();
  f.append(`${what}${at ? `, installed ${at}` : ''}.`);
  if (v.app !== MINE) f.append(' This window still runs another version: reload it to use this one.');
  const web = isStatus(u) ? source(u.remote).web : REPO;
  if (c && !local && web && /^[0-9a-f]{7,64}$/.test(c)) {
    const a = el('a'); a.href = `${web}/commit/${c}`; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'See on GitHub';
    f.append(' ', a);
  }
  return f;
}
// The line of the Updates row: how the server updates, and what its last look found, in plain words. v: what runs (the
// version file), when the server has it.
function updatesLine(u, now = Date.now(), v = null) {
  if (!u.auto || u.result === 'off') return 'Off. Updates come when install.sh is run on the server.';
  // What kind of refusal or error it was is in the words of sleutel-update (update.sh): its first line. What install.sh
  // said last comes on the lines after it, and is not read for that.
  const src = source(u.remote), branch = str(u.branch) || 'main', msg = str(u.message).split('\n')[0], checked = ago(u.checkedAt, now);
  const how = u.when === 'daily' ? 'daily at about 4:00 server time, ' : u.when === 'hourly' ? 'every hour, ' : '';
  const head = `Automatic, ${how}from ${src.name}${branch === 'main' ? '' : ` (branch ${branch})`}.`;
  // install.sh was run by hand after the last look (as a refusal or a failure asks): what that look found is old news.
  if (isVersion(v) && Date.parse(str(v.at)) > Date.parse(str(u.checkedAt)) && base(v.commit) !== base(u.installed)) {
    const at = ago(v.at, now);
    return `${head} Another version was installed on the server after the last check${at ? ` (${at})` : ''}; the next check says whether there is a newer one.`;
  }
  const last = `Last checked${checked ? ' ' + checked : ''}:`, when = checked ? ` (${checked})` : '';
  const latest = short(u.latest), failed = short(u.failed) || latest;
  let state;
  switch (u.result) {
    case 'up-to-date': { const upd = u.updatedAt ? ago(u.updatedAt, now) : ''; state = `${last} up to date.${upd ? ` Last updated ${upd}.` : ''}`; break; }
    case 'updated': { const upd = ago(u.updatedAt || u.checkedAt, now); state = `Updated to ${latest}${upd ? ' ' + upd : ''}.`; break; }
    case 'failed': {
      const at = checked ? ' ' + checked : '';
      if (/ran before was not known/.test(msg)) state = `The update to ${failed} failed${at}. Which version ran before is not known: run install.sh on the server.`;
      else if (/was stopped twice before install\.sh ended/.test(msg)) state = `The update to ${failed} was stopped twice before it was done${at}, so it will not be tried again; a newer one will.`;
      else if (/again failed too/.test(msg)) state = `The update to ${failed} failed${at}, and putting the version before it back failed too: run install.sh on the server.`;
      else state = `The update to ${failed} failed${at}; the version before it runs. It will not be tried again; a newer one will.`;
      break;
    }
    case 'skipped':
      state = u.failed && base(u.failed) === base(u.latest) ? `${last} the newest version, ${latest}, failed before and is not tried again; a newer one will be.`
        : `${last} ${latest} is newer and comes with the next update.`;
      break;
    case 'refused':
      if (/has no signature that git verify-commit accepts/.test(msg)) state = `Not updated: ${latest} has no signature that the server accepts.`;
      else {
        const why = / was set back on /.test(msg) ? `${branch} on ${src.name} was set back to an older version` : /the history on GitHub was rewritten/.test(msg) ? `${src.name}'s history no longer builds on this version`
          : /\) is not on /.test(msg) ? `the version that runs is not on ${branch} on ${src.name}` : '';
        state = why ? `Not updated: ${why}. Run install.sh on the server to choose.` : 'Not updated: sleutel-update --status on the server says why.';
      }
      break;
    default:      // error
      state = /could not be reached, or has no branch/.test(msg) ? `Could not reach ${src.name} at the last check${when}.`
        : /^sleutel-update stopped before it was done/.test(msg) ? `The last update was stopped before it was done${when}; the next one tries again.`
          : / could not be checked out in .*, so nothing was installed/.test(msg) ? `The last update could not be made ready on the server${when}, so nothing was installed; the next check tries again.`
          : `The settings of the updates on the server are wrong, so nothing was checked${when}. sleutel-update --status on the server says why.`;
  }
  return `${head} ${state}`;
}

// Its part of Settings (General › This app, after the install row): the Version and Updates rows, without controls.
// Nothing while the files are not there, or on a page without a version of its own.
export const versionSettings = { box: 'setVersion', fill: async box => {
  const [v, u] = MINE ? await Promise.all([read('/version.json'), read('/update.json')]) : [null, null];
  const rows = [];
  if (isVersion(v)) rows.push(settingRow({ name: 'Version', desc: versionLine(v, u) }).row);
  if (isStatus(u)) rows.push(settingRow({ name: 'Updates', desc: updatesLine(u, Date.now(), v) }).row);
  box.replaceChildren(...rows);
  if (isVersion(v)) heard(v.app);
} };

// ---- The notice: Sleutel was updated on the server ----
// It stands under the message box, as the line that asks for a key does, and stays until it is used or closed. It
// never takes the focus and never reloads by itself; its words are read out (role=status, a line that is there before
// they come). Closed, it stays away for that version of the server; a newer one brings it back.
let shownFor = '', closedFor = '', waiting = false, looking = null, held = '';
const NEWS = 'Sleutel was updated on the server.';
const WAITS = ' It reloads once the reply that is being written is done.';
const TYPED = ' It reloads once the message you are typing is sent.';
// A reply is being written: the page reloads after it, or the reply would be cut off.
const writing = () => !!app.streaming || app.asking > 0 || app.waiting.size > 0;
// A message is being typed: a reload would lose it (it is kept nowhere, and putting it away unsealed is no option).
const typing = () => { const i = $('input'); return !!i && i.value.trim() !== ''; };
const busy = () => writing() || typing();
const note = () => $('verNote');
const modalOpen = () => [...document.querySelectorAll('dialog[open]')].some(d => { try { return d.matches(':modal'); } catch { return true; } });

function paint() {
  const n = note(); if (!n) return;
  const said = n.querySelector('.ver-text'), on = !!shownFor, words = on ? NEWS + (waiting ? (!writing() && typing() ? TYPED : WAITS) : '') : '';
  if (said.textContent !== words) said.textContent = words;      // the same words again are not read out again
  n.classList.toggle('is-on', on);
  if (!on) { n.querySelectorAll('button').forEach(b => b.remove()); return; }
  if (n.querySelector('button')) { n.querySelector('.ver-reload').setAttribute('aria-disabled', String(waiting)); return; }
  const reload = el('button', 'link-btn ver-reload'), x = el('button', 'icon-btn ver-x', I.x);
  reload.type = x.type = 'button'; reload.textContent = 'Reload'; reload.setAttribute('aria-disabled', 'false');
  x.setAttribute('aria-label', 'Close message'); x.title = 'Close message';
  reload.addEventListener('click', askReload); x.addEventListener('click', close);
  n.append(reload, x);
}
// What the server has: a notice once it has another page than this one, and none once it has this one again. A Reload
// that waits for a reply goes on waiting when the server has a still newer page meanwhile: that page is loaded then.
function heard(theirs) {
  if (!MINE || !theirs) return;
  // Under a modal dialog the rest of the page is inert, and words that came there would not be read out: what the
  // server said last counts once the dialog is closed.
  if (modalOpen()) { held = theirs; document.addEventListener('close', afterDialog, true); return; }
  if (theirs === MINE) { if (shownFor) { shownFor = ''; waiting = false; paint(); } return; }
  if (theirs === shownFor || theirs === closedFor) return;
  shownFor = theirs; paint();
}
function afterDialog() {
  if (modalOpen()) return;
  document.removeEventListener('close', afterDialog, true);
  const theirs = held; held = ''; heard(theirs);
}
function close() {
  const n = note(), had = !!n && n.contains(document.activeElement);
  closedFor = shownFor; shownFor = ''; waiting = false; paint();
  if (had && !isSmall()) $('input').focus();
}
function askReload() {
  if (waiting) return;
  if (!busy()) { leave(); return; }
  waiting = true; paint();
  // Once no reply has been written and no message waits in the box for a moment (the steps of a work plan, the rounds
  // of agents follow each other with a short gap; a message that is sent gets its reply), the page reloads; closing
  // the notice meanwhile ends the wait. The words follow what it waits for.
  let quiet = 0;
  const t = setInterval(() => {
    if (!waiting) { clearInterval(t); return; }
    quiet = busy() ? 0 : quiet + 1;
    if (quiet >= 3) { clearInterval(t); leave(); return; }
    paint();
  }, 500);
}
// Reloads once what was just written is with the server (and the browser's own sealed copy has had its moment).
let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  try { if (SYNC.on()) await Promise.race([SYNC.push(), new Promise(done => setTimeout(done, 4000))]); } catch {}
  await new Promise(done => setTimeout(done, 400));
  location.reload();
}
// Asks the server which page it has; one look at a time.
function look() {
  if (looking) return looking;
  looking = read('/version.json').then(v => { if (isVersion(v)) heard(v.app); }).finally(() => { looking = null; });
  return looking;
}
// Whether a look is under way (its answer not taken in yet): for the tests, which cannot tell it from the requests.
export const lookUnderWay = () => !!looking;

// Starts the watch: 60 s after the start, whenever the page is shown again, and every half hour while it is shown.
export function watchVersion() {
  if (!MINE || note()) return;
  const n = el('div', 'ver-note'), said = el('span', 'ver-text');
  n.id = 'verNote'; said.setAttribute('role', 'status');
  n.appendChild(said);
  const box = $('composer'); if (!box) return;
  box.after(n);
  setTimeout(look, FIRST);
  setInterval(() => { if (document.visibilityState === 'visible') look(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') look(); });
}
