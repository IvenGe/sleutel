// Settings › Computer: the switch and when to ask, the environments, and the sandboxes running now with their logs; and
// the Computer part of Settings › Tools, the same switch with a way to that page.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openPanel, pbtn } from '../ui/panel.js';
import { badge, moreFold, sectionHead, selectEl, settingList, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { bindField, saveSetting } from '../ui/settings-save.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';
import { openChat } from '../ui/navigation.js';
import { closeTo } from '../ui/dialog.js';
import { renderModes } from '../ui/modes.js';
import { ARTEX_ENV, envById, envName, envNet, envPkgs, envsChanged, freeEnvName, NET_TEXT, sbxEnvs, seedEnvs, useForNewChats } from './envs.js';
import { envSummary, sbxCall, sbxDownWords, sbxHas, sbxInfo, sbxLoad, sbxNew, sbxWords } from './api.js';
import { sbxState } from './tool.js';
import { editAllowed, editEnv, envFromRepo, envImport } from './editor.js';
import { openTerminal, termBoxes } from './terminal.js';
import { repaintAgents } from './agents.js';
import { pairedPart } from '../paired/settings.js';
import { logLine } from '../paired/words.js';

/* ---- Settings › Computer ---- */
// The box draws its own three sections. Its fill runs every time the page is shown or a change is made here, so every
// change ends with the page drawn again; Running now then asks the server once more what runs. The index of the page
// keeps the headings it links to, so a section drawn anew takes over the heading of the one it replaces.
export function fillSandbox(box) {
  const heads = new Map([...box.querySelectorAll('.set-section-title[id]')].map(h => [h.id, h]));
  const live = shownRunning && box.contains(shownRunning) ? shownRunning : null;
  box.textContent = '';
  const parts = [computerPart()];
  if (SYNC.on()) { seedEnvs(); parts.push(envPart(), ...pairedPart(() => refreshPart(sandboxSettings.box, 'news')), live ? askAgain(live) : runningPart(box)); }
  for (const s of parts) {
    const h = s.querySelector('.set-section-title'), old = heads.get(h.id);
    if (old && old !== h) { old.replaceChildren(...h.childNodes); h.replaceWith(old); }
  }
  box.append(...parts);
}
// What the sandbox has in Settings › Computer. holds names the fields it draws (Paired devices, paired/settings.js, among them), so that a way to one of them finds the page.
export const sandboxSettings = { box: 'setSandbox', holds: ['sbxApprove', /^sbx/, /^paired/], fill: fillSandbox };
// The / command that opens the page this is on.
export const environmentsCommand = { name: 'environments', note: 'sandbox environments and what runs on the server', run: () => openSettingsAt(sandboxSettings.box) };

// The one setting that the + menu, the pill, /computer and the switches on Computer and Tools share. Without the server
// no command can run, so the switch only shows how it stands. Agent programs, further down the Computer page, says what
// to do next by whether the computer is on, so it is drawn again with every change, Undo included.
function computerSwitch(id) {
  const sw = switchEl({ id, checked: !!S.sandbox.on, disabled: !SYNC.on() });
  if (SYNC.on()) bindField(sw, { label: 'Use the computer in chats', get: () => !!S.sandbox.on,
    set: v => { S.sandbox.on = v; renderModes(); repaintAgents(); } });
  return sw;
}
const ASK = [['never', 'Never: the model works on its own'], ['risky', 'Risky only: commands that send data out or delete kept work'],
  ['always', 'Always: you approve every command']];
const ABOUT = 'In a sandbox the model can run code, convert files, and build and test things. A sandbox cannot reach your server or your files, '
  + 'runs as an ordinary user with limits on memory, processor, processes and disk, and is removed after a while without use. Whatever you choose under '
  + 'Ask before a command runs, a command can never do more than its sandbox allows.';
function computerPart() {
  const sec = settingSection({ id: 'sbxComputer', title: 'Computer' });
  const on = settingRow({ name: 'Use the computer in chats', control: computerSwitch('sbxOn'),
    desc: SYNC.on() ? 'The model can run commands in a sandbox on your server. Same as + › Computer.' : 'Needs the Sleutel server.' }).row;
  on.querySelector('.set-row-text').appendChild(moreFold(ABOUT));
  sec.appendChild(on);
  if (!SYNC.on()) return sec;
  const ask = selectEl({ id: 'sbxApprove', options: ASK });
  bindField(ask.querySelector('select'), { label: 'Ask before a command runs', get: () => S.sandbox.approve || 'never', set: v => { S.sandbox.approve = v; } });
  sec.appendChild(settingRow({ name: 'Ask before a command runs', control: ask,
    desc: 'You read the command, then choose Run or Skip. An environment can have its own rule.' }).row);
  return sec;
}

/* ---- environments ---- */
// A row's ⋯ has an id made from its environment, which the editor finds again when the page is drawn anew, also after a
// rename, and Undo too.
const optsId = id => 'sbxOpts-' + (id || 'default');
const asks = e => e.approve ? ` · asks ${e.approve === 'always' ? 'before every command' : e.approve === 'risky' ? 'before risky commands' : 'nothing'}` : '';
// A change made here draws the page again, and the control that was used goes with it: its stand-in takes the focus.
function again(id) { refreshPart(sandboxSettings.box); const n = $(id); if (n) n.focus(); }
function addArtex() {
  if (!Array.isArray(S.sandbox.envs)) S.sandbox.envs = [];
  const a = ARTEX_ENV(); a.name = freeEnvName(a.name); S.sandbox.envs.push(a);
  envsChanged(); toast('The ARTEX environment is back');
  const n = $('sbxNewEnv'); if (n) n.focus();
}
// The internet of the default environment is a setting like any other: saved at once, with Undo in the foot. Its
// sandboxes on the server start over at their next command when it changes (the server makes them again for the new
// network), without their files: while any run, the server is asked first how many, and the person is asked before.
// Cancel changes nothing and gives the focus back to the ⋯ of the row. A server that does not answer, or lists none,
// gets no question. The line said what it would do when it was chosen, so that is what is saved. The server gets 2.5 s
// for a fresh answer, as a reply gives it (sandbox/tool.js sandboxOffer); after that what it said last counts, so that the
// line never hangs. Settings closed meanwhile: the person went on, and nothing is changed behind their back.
async function toggleInternet() {
  const next = !S.sandbox.internet, info = await Promise.race([sbxLoad(true), new Promise(r => setTimeout(() => r(sbxInfo), 2500))]);
  if (!$('settings').open) return;
  const n = (info && Array.isArray(info.sandboxes) ? info.sandboxes : []).filter(s => s && (!s.env || s.env === 'default')).length;
  if (n > 0) {
    const what = n === 1 ? 'The sandbox of the default environment starts over at its next command, without its files.'
      : `The ${n} sandboxes of the default environment start over at their next command, without their files.`;
    if (!(await confirmDialog(next ? 'Turn internet on?' : 'Turn internet off?', what, next ? 'Turn internet on' : 'Turn internet off'))) {
      const o = $(optsId('')); if (o) o.focus();
      return;
    }
  }
  saveSetting({ label: 'Internet in the default environment', get: () => !!S.sandbox.internet, set: v => { S.sandbox.internet = v; renderModes(); },
    el: { id: optsId('') } }, next);
  again(optsId(''));
}
function envPart() {
  const envs = sbxEnvs(), forNew = envById(S.sandbox.env || '') ? S.sandbox.env : '';
  const sec = settingSection({ id: 'sbxEnvs', title: 'Environments', count: envs.length + 1,
    desc: 'An environment decides what a sandbox starts with and what it may reach. '
      + 'A chat can use several: switch them on and off in + › Computer. New chats start with the one marked Default for new chats.',
    action: { label: '+ New ▾', id: 'sbxNewEnv', ariaLabel: 'New environment', menu: () => [
      { label: 'New environment', dialog: true, run: () => editEnv(null) },
      { label: 'From a Git repository', dialog: true, run: () => sbxLoad().then(envFromRepo) },
      { label: 'Import', dialog: true, run: envImport },
      // The one that came with Sleutel can be brought back after it was deleted.
      ...(!envById('artex') && (S.sandbox.seeded || {}).artex ? [{ label: 'Add ARTEX again', run: addArtex }] : []),
    ] } });
  // The default for new chats is a badge; another environment offers to become it. The button goes with the change, so
  // the focus goes to the ⋯ of its row.
  const use = id => forNew === id ? badge('Default for new chats', 'ok')
    : { label: 'Use for new chats', run: () => { useForNewChats(id, { id: optsId(id) }); const n = $(optsId(id)); if (n) n.focus(); } };
  const rows = [
    { key: 'default', name: 'Default', detail: `A fresh sandbox for every chat, in memory · ${NET_TEXT[envNet(null)]}`, actions: [use('')],
      // The commands that run without asking in Default (Always allow… under a question keeps them there): an
      // environment of one's own lists its own in its editor.
      menu: [{ label: 'Terminal', dialog: true, run: () => openTerminal(null) },
        { label: S.sandbox.internet ? 'Turn internet off' : 'Turn internet on', run: toggleInternet },
        { label: 'Commands that run without asking', dialog: true, run: () => editAllowed(null) }] },
    ...envs.map(e => ({ key: 'env:' + e.id, name: envName(e), detail: envSummary(e) + asks(e), actions: [use(e.id)],
      // The terminal and the editor find the environment by its id when the line is chosen: the settings come back from
      // the server as objects of their own, and this list is not drawn again while the focus is in it.
      menu: [{ label: 'Terminal', dialog: true, run: () => openTerminal(e) }, { label: 'Edit', dialog: true, run: () => editEnv(e) }] })),
  ];
  const list = settingList({ id: 'sbxEnvs', columns: ['Environment'], rows, search: 'Search environments' });
  list.querySelectorAll('.pn-row').forEach((r, i) => { const m = r.querySelector('.row-menu'); if (m) m.id = optsId(i ? envs[i - 1].id : ''); });
  sec.appendChild(list);
  return sec;
}

/* ---- running now ---- */
// The section Running now while Settings stays open. The page is drawn again then (after a sync, a change of an
// environment, or when it is shown again), and the section stays as it is until the server has answered: no 'Loading…'
// in between, so the list does not shrink and the page does not jump. Settings opened anew starts from 'Loading…'.
let shownRunning = null;
const watched = new WeakSet();
// The section and its body, which Refresh, Stop and Remove fill again; its head gets the count and the limit.
function runningPart(box) {
  const body = el('div', 'sbx-running');
  const sec = settingSection({ id: 'sbxRunning', title: 'Running now', action: { label: 'Refresh', id: 'sbxRefresh', run: () => fillRunning(body) } });
  sec.appendChild(body); fillRunning(body);
  // Settings closed: its open attribute goes at once, while the close event can come after Settings was opened again.
  const d = box.closest('dialog');
  if (d && !watched.has(d)) { watched.add(d); new MutationObserver(() => { if (!d.open) shownRunning = null; }).observe(d, { attributeFilter: ['open'] }); }
  return shownRunning = sec;
}
function askAgain(sec) { fillRunning(sec.querySelector(':scope > .sbx-running'), false, true); return sec; }
// The line under the heading: what the limit of the server means for the sandboxes in the list.
function describe(body, text) {
  const words = body.closest('.set-section').querySelector('.set-section-head > div');
  let d = words.querySelector('.set-section-desc');
  if (!text) { if (d) d.remove(); return; }
  if (!d) { d = el('p', 'set-section-desc'); words.appendChild(d); }
  d.textContent = text;
}
// The chat a sandbox belongs to: a reply keeps the sandbox its commands ran in (sandboxBox), the server only its name.
function owners() {
  const m = new Map();
  // A reply on several computers keeps the box of each (sandbox/tool.js computerOut), besides the one older pages read.
  for (const c of app.chats) for (const msg of c.messages || []) {
    if (msg && msg.sandboxBox) m.set(msg.sandboxBox, c);
    if (msg && msg.computerOut && typeof msg.computerOut === 'object') for (const o of Object.values(msg.computerOut)) if (o && typeof o.box === 'string') m.set(o.box, c);
  }
  return m;
}
const lost = () => !document.activeElement || document.activeElement === document.body;
// Asks the server what runs and draws it; aria-busy says it is asking. Only the answer to the last question is drawn. quiet:
// what the body shows stays until then. A fold someone opened stays open; when the button with the focus goes with the
// list drawn anew, the focus goes to Refresh.
const asked = new WeakMap(), refocusing = new WeakSet();
async function fillRunning(body, refocus, quiet) {
  const line = t => { const p = el('p', 'list-empty'); p.textContent = t; return p; };
  const fold = () => body.querySelector(':scope > details.set-more'), n = (asked.get(body) || 0) + 1, wasOpen = !!(fold() && fold().open);
  asked.set(body, n); body.setAttribute('aria-busy', 'true');
  if (refocus || body.contains(document.activeElement)) refocusing.add(body);
  if (!quiet || !body.firstChild) { body.textContent = ''; body.appendChild(line('Loading…')); sectionHead(body, { count: null }); }
  const info = await sbxLoad(true, true);
  if (!body.isConnected || asked.get(body) !== n) return;
  const opened = fold() ? fold().open : wasOpen;
  if (body.contains(document.activeElement)) refocusing.add(body);
  body.removeAttribute('aria-busy'); body.textContent = '';
  // A server without a sandbox (sandbox/api.js sbxDown 'none') says so, and what helps; one whose sandbox does not answer
  // may answer at the next Refresh; a Sleutel server that was not reached, or a sign-in to this site that ran out, says
  // so (sandbox/api.js sbxDownWords).
  if (info) drawRunning(body, info, opened);
  else { describe(body, ''); body.appendChild(line(sbxDownWords())); }
  if (refocusing.has(body) && lost()) { const r = $('sbxRefresh'); if (r) r.focus(); }
  refocusing.delete(body);
}
// The list, the buttons for all sandboxes under it, and what the server offers folded away below them.
function drawRunning(body, info, opened) {
  // An older server lists its sandboxes in another way: it gets no rows, only the note in the fold.
  const cap = info.limits || {}, list = sbxNew() && Array.isArray(info.sandboxes) ? info.sandboxes : [], mine = owners();
  describe(body, typeof cap.perUser === 'number' ? `At most ${cap.perUser} at a time. A new one replaces the one unused longest: `
    + 'a chat\'s sandbox goes with its files; a shared workspace keeps its files.' : '');
  sectionHead(body, { count: list.length || null });
  const rows = body.appendChild(settingList({ id: 'sbxRunning', columns: ['Sandbox'], rows: list.map(s => runningRow(s, mine, body)), search: 'Search sandboxes',
    empty: sbxNew() ? 'No sandboxes right now. One is made when a command runs.' : '' }));
  const foot = el('div', 'pn-foot');
  if (list.length) foot.appendChild(pbtn('Stop all', () => stopAll(body), 'btn btn-small btn-danger'));
  const log = foot.appendChild(pbtn('Activity log', openSandboxLog, 'btn btn-small'));
  // The logs open in the panel, which gives the focus back to what opened it by its id, also once the list was drawn
  // anew: the Activity log, and the ⋯ of a sandbox (Setup log).
  log.id = 'sbxLog';
  rows.querySelectorAll('.pn-row').forEach(r => { const m = r.querySelector('.row-menu'); if (m) m.id = 'sbxBoxOpts-' + r.dataset.key; });
  body.appendChild(foot);
  const about = serverFold(info, body, opened); if (about) body.appendChild(about);
}
// Stops, removes or resets on the server, then shows the list again. The button that was used is gone with its row, so
// the focus goes to Refresh. What it says when that did not work: no answer at all (sandbox/api.js sbxCall), a page of
// nginx or Cloudflare in the place of the server's answer (sbxCall gives it why, or the words 'HTTP N' of an answer that
// is no JSON), of any status, or the server's own words: its refusals of 500 and more too, which say what is wrong (the
// sandbox service that cannot be reached, the sandbox that is not installed and what to do about it, api/lib/sandbox.js).
// The API's listener answers a failure it has no words for with 500 'Server error' (api/lib/http.js), which says no
// more than such a page. The Setup log says the same (openSetupLog), apart from a sandbox that is gone by then. Those
// are the words of core/server.js serverWords, which sbxCall gives the server's own sentence (said) to read, as the
// sandbox says them (sandbox/api.js sbxWords): a sign-in that ran out is renewed in another tab, which keeps a private
// chat that is open behind Settings.
const actFailed = err => sbxWords(err);
async function act(body, what, done) {
  try { await sbxCall('stop', what); sbxState.clear(); toast(done); } catch (err) { toast(actFailed(err)); }
  if (body.isConnected) fillRunning(body, true);
}
async function stopAll(body) {
  const what = 'Every running sandbox stops. A chat\'s sandbox goes with its files; a shared workspace keeps its files.';
  if (await confirmDialog('Stop all sandboxes?', what, 'Stop all'))
    act(body, {}, 'All your sandboxes were stopped. Shared workspaces keep their files.');
}
function runningRow(s, mine, body) {
  const e = envById(s.env), shared = s.scope === 'shared', chat = !shared && mine.get(s.box);
  const where = !s.env || s.env === 'default' ? 'Default' : e ? envName(e) : 'An environment that was deleted';
  const terminal = !shared && !chat && termBoxes.has(s.box);
  const kind = shared ? 'shared workspace' : chat ? `sandbox of “${chat.title || 'a chat'}”` : terminal ? 'terminal sandbox' : 'sandbox of one chat';
  const name = `${where} · ${kind}`;
  const detail = [s.state === 'running' ? (s.busy ? 'running a command' : 'running') : s.state === 'stored' ? 'not running, files kept' : 'stopped',
    s.setup === 'running' ? 'setting up' : s.setup === 'failed' ? 'its setup script failed' : s.setup === 'due' ? 'its scripts start with the next command you are asked about' : '',
    s.memMb ? (s.usedMemMb != null ? `memory: ${s.usedMemMb} of ${s.memMb} MB` : `${s.memMb} MB memory`) : '',
    s.diskMb ? `disk: ${s.usedMb != null ? s.usedMb + ' of ' : ''}${s.diskMb} MB` : '', s.net ? NET_TEXT[s.net] || s.net : '',
    s.lastUse ? `last used ${new Date(s.lastUse).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''].filter(Boolean).join(' · ');
  const actions = [], menu = [];
  // Open chat puts the focus in the chat's message box. A chat that went since the list was drawn (on another device,
  // say) is not opened: the page says so and asks the server again, and the sandbox is then listed without it.
  if (chat) actions.push({ label: 'Open chat', run: () => {
    if (!app.chats.some(c => c.id === chat.id)) { toast('This chat was deleted.'); fillRunning(body, true); return; }
    openChat(chat.id); closeTo($('settings'), $('input'));
  } });
  if (shared && s.state !== 'stored') actions.push({ label: 'Stop', run: async () => {
    if (await confirmDialog('Stop this workspace?', 'What runs in it stops. Its files are kept; the next command starts it again.', 'Stop workspace'))
      act(body, { box: s.box }, 'Stopped. Its files are kept; the next command starts it again.');
  } });
  if (s.state === 'running') menu.push({ label: 'Setup log', dialog: true, run: () => openSetupLog(s) });
  if (shared) menu.push({ label: 'Reset', danger: true, run: async () => {
    const what = 'All files in it are deleted. The next command makes a new one and runs the setup script again.';
    if (await confirmDialog('Reset this workspace?', what, 'Reset workspace'))
      act(body, { box: s.box, wipe: true }, 'The workspace was reset.');
  } });
  else menu.push({ label: 'Remove', danger: true, run: async () => {
    const after = terminal ? 'The terminal gets a new sandbox at its next command.' : 'The chat stays and gets a new sandbox at its next command.';
    if (await confirmDialog('Remove this sandbox?', 'Its files go. ' + after, 'Remove sandbox'))
      act(body, { box: s.box, wipe: true }, 'The sandbox was removed.');
  } });
  // The sandbox can be gone by the time its Setup log closes (it stopped, or another device removed it): the focus then
  // goes to Refresh (ui/dialog.js), as it does when the button that has it goes with the list.
  return { key: s.box, name, detail, actions, menu, data: { home: 'sbxRefresh' } };
}
// What the server offers and the notes about it, folded under the list; open when it warns of something, or was opened.
function serverFold(info, body, opened) {
  const box = el('div'), note = t => { const p = el('p'); p.textContent = t; box.appendChild(p); return p; };
  let warns = false;
  if (!sbxNew()) {
    warns = true;
    note('This server runs an older sandbox that only knows the default environment. Run install.sh on the server again to use environments.');
    const b = pbtn('Remove my sandboxes', async () => {
      try { await sbxCall('stop', {}); sbxState.clear(); toast('All your sandboxes were removed.'); } catch (err) { toast(actFailed(err)); }
      if (body.isConnected) fillRunning(body, true);
    }, 'btn btn-small');
    b.style.marginTop = '8px'; box.appendChild(b);
  } else {
    const missing = sbxEnvs().filter(e => !info.images.some(i => i.key === (e.image || 'base')) || !(info.nets || []).includes(e.net || 'none')
      || ((e.scope === 'shared' || e.storage === 'disk') && !(info.storage || []).includes('disk')) || (envPkgs(e) && !sbxHas('packages')));
    if (missing.length) {
      const more = missing.length > 1; warns = true;
      const names = missing.map(e => '“' + envName(e) + '”').join(', ');
      note(`${names} cannot run on this server as ${more ? 'they are' : 'it is'} set up: ${more ? 'they need' : 'it needs'} an image, a network mode, `
        + 'disk storage or extra packages that this server does not offer. Run install.sh on the server again, or edit the environment.');
    }
    const cap = info.limits || {};
    const limits = [typeof cap.perUser === 'number' ? `${cap.perUser} sandboxes at a time` : '',
      cap.memMb ? `per sandbox at most ${cap.memMb} MB memory, ${cap.cpus} processors${cap.diskMb ? ` and ${cap.diskMb} MB disk` : ''}` : '',
      cap.diskMb && cap.workspaces ? `${cap.workspaces} stored workspaces of ${cap.userDiskMb} MB together` : ''].filter(Boolean);
    const images = info.images.map(i => i.title).join(', ');
    const said = [limits.length ? `Limits of this server: ${limits.join('; ')}.` : '', images ? `Images: ${images}.` : ''].filter(Boolean);
    if (said.length) note(said.join(' '));
  }
  if (!box.childNodes.length) return null;
  const fold = moreFold(box, 'About this server'); fold.open = warns || !!opened;
  return fold;
}
// A panel that waits for the server is filled with the answer only while it still shows its 'Loading…': closed in the
// meantime, or showing something else by then (the terminal, say), it stays as the person left it.
function stillShown() { const asked = $('pnBody').firstChild; return () => !!asked && asked.isConnected && $('panel').open; }
// The runner answers the log of a sandbox it no longer has with 404 (runner/lib/inventory.js), which the API passes on:
// the sandbox was stopped and removed since Running now was drawn, and the server refused nothing.
const LOG_GONE = 'This sandbox is no longer there: it was stopped and removed in the meantime. Refresh shows the sandboxes that run now.';
function openSetupLog(s) {
  const show = (text, state) => openPanel('Setup log', b => {
    const p = el('p', 'pn-note'); p.textContent = state; b.appendChild(p);
    if (text) { const pre = el('pre', 'pn-log'); pre.textContent = text; b.appendChild(pre); requestAnimationFrame(() => { pre.scrollTop = pre.scrollHeight; }); }
  });
  show('', 'Loading…');
  const still = stillShown();
  sbxCall('log', { box: s.box }).then(j => still() && show(j.log || '', j.state === 'running' ? 'The scripts of this environment are running. This is the end of their output so far.' : j.state === 'failed' ? `A script stopped with exit code ${j.code}. This is the end of its output.` : j.state === 'stopped' ? 'This sandbox is not running.' : j.state === 'due' ? 'The scripts of this environment have not run since this sandbox started. They start with the next command Sleutel asks you about.' : j.log ? 'The scripts of this environment finished. This is the end of their output.' : 'This sandbox has no setup or start script, or they wrote nothing.'),
    err => still() && show('', sbxWords(err, { gone: LOG_GONE })));
}
// The activity log, in the panel: what ran in the sandboxes and on the paired devices, newest first. A command longer
// than the line it shows opens whole under it (the server keeps 2,000 characters of it). A line of a chat of this page
// leads to that chat. Above the lines, two choices narrow them down to where they ran and to a chat; they stay as they
// are while the panel is open.
const firstLine = t => t.split('\n')[0].slice(0, 200) + (t.includes('\n') || t.length > 200 ? ' …' : '');
// Where a line ran, as the choice Where names it ([key, name]): the default environment, one of this page, one that was
// deleted (all of those as one), or a paired device. null: a line that names neither (the stop of one sandbox, or of the
// sandboxes of a chat), which shows under Everywhere only.
function logWhere(x) {
  if (x.what === 'paired') return typeof x.dev === 'string' && x.dev ? ['dev:' + x.dev, `Device “${typeof x.name === 'string' && x.name ? x.name : 'device'}”`] : null;
  if (typeof x.env !== 'string' || !x.env) return null;
  if (x.env === 'default') return ['default', 'Default'];
  const e = envById(x.env);
  return e ? ['env:' + e.id, envName(e)] : ['gone', 'An environment that was deleted'];
}
// The chat of a line, as the choice Chat names it: the terminal without a chat, the private chats (the server keeps
// which one of them it was nowhere, api/lib/audit.js), a chat of this page (id: it can be opened), or one that was deleted
// (all of those as one). null: a line of no chat (a stop, a paired device's own event), which shows under All chats only.
function logChat(x) {
  if (typeof x.chat !== 'string' || !x.chat) return null;
  if (x.chat === 'terminal') return { key: 'terminal', name: 'The terminal' };
  if (x.chat === 'private') return { key: 'private', name: 'Private chats' };
  const c = app.chats.find(c => c.id === x.chat);
  return c ? { key: 'chat:' + c.id, name: c.title || 'Untitled chat', id: c.id } : { key: 'gone', name: 'A chat that was deleted' };
}
// The command of a line: its first line, as before; one with more than that shows the rest on a click (or Enter, or
// Space), in a box under it, and folds it again.
function commandEl(shown, whole) {
  const code = el('code'); code.textContent = shown;
  if (typeof whole !== 'string' || !(whole.includes('\n') || whole.length > 200)) return code;
  const b = el('button', 'log-cmd'); b.type = 'button'; b.setAttribute('aria-expanded', 'false'); b.title = 'Show the whole command'; b.appendChild(code);
  b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') !== 'true', had = b.nextElementSibling && b.nextElementSibling.matches('pre.log-whole') ? b.nextElementSibling : null;
    b.setAttribute('aria-expanded', String(open)); b.title = open ? 'Show the first line only' : 'Show the whole command';
    if (had) had.remove();
    if (open) { const p = el('pre', 'pn-log log-whole'); p.textContent = whole; b.after(p); }
  });
  return b;
}
const time = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function logRow(x) {
  const r = el('div', 'pn-row'), main = el('div', 'pn-main'), s = el('span'), e = envById(x.env), where = logWhere(x), chat = logChat(x);
  r.dataset.where = where ? where[0] : ''; r.dataset.chat = chat ? chat.key : '';
  // A paired job's line names its device where a command names its environment (paired/words.js logLine).
  const kept = typeof x.cmd === 'string', notKept = x.chat === 'private' ? '(private chat: command not kept)' : '(command not kept)';
  if (x.what === 'paired') {
    const l = logLine(x);
    main.append(commandEl(x.do === 'run' && !kept ? notKept : l.what, x.do === 'run' && kept ? x.cmd : null), s);
    s.textContent = [time(x.t), ...l.parts].join(' · ');
  } else {
    main.append(commandEl(x.what === 'stop' ? (x.wipe ? 'Sandbox removed, with its files' : 'Sandbox stopped') : kept ? firstLine(x.cmd) : notKept, x.what === 'stop' ? null : x.cmd), s);
    s.textContent = [time(x.t), x.env ? (x.env === 'default' ? 'Default' : e ? envName(e) : x.env) : '',
      x.error ? x.error : x.what === 'run' ? `exit code ${x.exit}${x.timedOut ? ' (took too long)' : ''}${x.ms != null ? `, ${(x.ms / 1000).toFixed(1)} s` : ''}` : '', x.killed ? 'stopped: over a disk limit' : '', x.blocked && x.blocked.length ? 'refused: ' + x.blocked.join(', ') : ''].filter(Boolean).join(' · ');
  }
  r.appendChild(main);
  // Open chat puts the focus in the chat's message box, as Open chat of Running now does. A chat deleted while the log is
  // open (on another device, say) is not opened: the page says so.
  if (chat && chat.id) r.appendChild(pbtn('Open chat', () => {
    if (!app.chats.some(c => c.id === chat.id)) { toast('This chat was deleted.'); return; }
    openChat(chat.id); closeTo($('panel'), $('input'));
    if ($('settings').open) closeTo($('settings'), $('input'));
  }, 'btn btn-small'));
  return r;
}
// The two choices above the lines, each with what the lines hold, in the order it first comes: a change hides the lines
// it leaves out, and the select keeps the focus.
function logFilters(rows, none) {
  const pick = { where: '', chat: '' }, row = el('div', 'log-filters');
  const show = () => { rows.forEach(r => { r.hidden = (!!pick.where && r.dataset.where !== pick.where) || (!!pick.chat && r.dataset.chat !== pick.chat); }); none.hidden = rows.some(r => !r.hidden); };
  const add = (id, label, first, list, key) => {
    const l = el('label'); l.htmlFor = id; l.textContent = label;
    const w = el('div', 'log-filter'); w.append(l, selectEl({ id, value: '', options: [['', first], ...list], onChange: v => { pick[key] = v; show(); } }));
    row.appendChild(w);
  };
  return { row, add };
}
async function openSandboxLog(again) {
  const fill = (j, problem) => openPanel('Sandbox activity', b => {
    // What paired devices did is in the same log (the server writes it there, design device-control 3.7): the note names
    // them only when there is a line of theirs, so a log of sandboxes alone reads as it always did.
    const devices = !!j && j.entries.some(x => x.what === 'paired');
    const p = el('p', 'pn-note'); p.textContent = problem || (j ? `What ran in your sandboxes${devices ? ' and on your paired devices' : ''}, newest first. The server keeps the last few hundred lines${j.text ? '' : '; with encryption on, it keeps neither the commands, nor the hosts they tried to reach, nor the error texts of the sandbox'}.` : 'Loading…'); b.appendChild(p);
    if (!j && problem) { const foot = el('div', 'pn-foot'), retry = pbtn('Try again', () => openSandboxLog(true), 'btn btn-small'); retry.id = 'sbxLogAgain'; foot.appendChild(retry); b.appendChild(foot); }
    if (!j) return;
    if (!j.entries.length) { const n = el('p', 'pn-note'); n.textContent = 'Nothing yet.'; b.appendChild(n); }
    else {
      const list = el('div', 'sbx-log'), rows = j.entries.map(logRow), none = el('p', 'pn-note log-none');
      none.textContent = 'Nothing in the log for this choice.'; none.hidden = true;
      // Each place and each chat once, with the name of the line it first comes in. Two of the same name (two chats, two
      // environments, or one called Default) are told apart by a number after the second, in that order.
      const named = get => { const m = new Map(), seen = new Map();
        for (const x of j.entries) { const w = get(x); if (!w || m.has(w[0])) continue; const n = (seen.get(w[1]) || 0) + 1; seen.set(w[1], n); m.set(w[0], n > 1 ? `${w[1]} (${n})` : w[1]); }
        return [...m]; };
      const f = logFilters(rows, none);
      f.add('sbxLogWhere', 'Where', 'Everywhere', named(logWhere), 'where');
      f.add('sbxLogChat', 'Chat', 'All chats', named(x => { const c = logChat(x); return c ? [c.key, c.name] : null; }), 'chat');
      list.append(...rows);
      b.append(f.row, list, none);
      // Closed, the panel keeps neither the titles of the chats nor the commands in the page: the lock closes it and drops
      // the chats it sealed, and what is no longer shown must not stay readable there.
      $('panel').addEventListener('close', () => { if (b.contains(list)) b.textContent = ''; }, { once: true });
    }
    const foot = el('div', 'pn-foot'); foot.appendChild(pbtn('Clear the log', async () => { try { await SYNC.api('DELETE', '/sandbox/audit', {}); toast('The log was cleared.'); } catch (err) { toast('The log was not cleared. ' + sbxWords(err)); } openSandboxLog(); })); b.appendChild(foot);
  });
  // Why the log is not there: a server without the log (older than it: 404, or an answer of another shape) needs install.sh
  // again; any other failure is said in the words of the Sleutel server (sandbox/api.js sbxWords: a page of nginx in
  // its place, a device that is offline, a sign-in that ran out), with Try again, which opens the log anew. again: opened
  // by that Try again, whose button goes while the log loads: the focus goes to the line above the log, which a screen
  // reader then reads, with the reason of a new failure (which may differ from the last one) or what the log holds.
  const OLDER = 'The log could not be loaded. It needs a newer Sleutel server: run install.sh on the server again.';
  fill(null);
  let failed = null;
  const still = stillShown(), j = await SYNC.api('GET', '/sandbox/audit').catch(err => { failed = err || {}; return null; });
  if (!still()) return;
  const problem = !failed || failed.status === 404 ? OLDER : 'The log could not be loaded. ' + sbxWords(failed);
  try { fill(j, j ? '' : problem); } catch { fill(null, OLDER); }
  if (again === true) { const to = $('pnBody').querySelector('.pn-note'); if (to) { to.tabIndex = -1; to.focus(); } }
}

/* ---- Settings › Tools › Computer ---- */
// The same switch as on the Computer page and in + › Computer, the environment new chats use, and a way to that page.
function fillComputerTool(box) {
  box.textContent = '';
  const manage = { label: 'Manage', run: () => openSettingsAt(sandboxSettings.box) };
  // Where new chats start, also while the screen of a new chat has other computers switched on for itself.
  const desc = SYNC.on() ? `The model can run commands in a sandbox on your server; new chats use “${envName(envById(S.sandbox.env || ''))}”. Same as + › Computer.`
    : 'Needs the Sleutel server.';
  box.appendChild(settingRow({ name: 'Use the computer in chats', control: [computerSwitch('computerToolOn'), manage], desc }).row);
}
export const computerToolSettings = { box: 'setComputerTool', fill: fillComputerTool };
