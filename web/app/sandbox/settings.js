// The Computer page of Settings: environments, what the server offers, and its logs.
import { el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openPanel, pbtn } from '../ui/panel.js';
import { ARTEX_ENV, envById, envName, envNet, envPkgs, envsChanged, freeEnvName, NET_TEXT, sbxEnvs, seedEnvs } from './envs.js';
import { envSummary, sbxCall, sbxHas, sbxLoad, sbxNew } from './api.js';
import { sbxState } from './tool.js';
import { pickEnv } from './menu.js';
import { editEnv, envFromRepo, envImport } from './editor.js';
import { openTerminal } from './terminal.js';
import { openSettingsAt, refreshTab } from '../ui/settings-pages.js';
import { renderModes } from '../ui/modes.js';

/* ---- Settings › Automation ---- */
export function fillSandbox(box) {
  box.textContent = '';
  const p = el('p', 'pn-note'); p.textContent = 'With Computer on (+ menu), the model can run commands in a Linux sandbox on your server: run code, convert files, build and test things. A sandbox cannot reach your server or your files, runs as an ordinary user with limits on memory, processor, processes and disk, and is removed after a while without use.'; box.appendChild(p);
  if (!SYNC.on()) { const n = el('p', 'pn-note'); n.textContent = 'The sandbox runs on the Sleutel server: open Sleutel through its own web address.'; box.appendChild(n); return; }
  seedEnvs();
  const mk = (label, checked, fn) => { const l = el('label', 'checkline'), cb = el('input'); cb.type = 'checkbox'; cb.checked = checked; cb.addEventListener('change', () => fn(cb.checked)); l.append(cb, document.createTextNode(' ' + label)); box.appendChild(l); };
  mk('Use the computer in chats', !!S.sandbox.on, v => { S.sandbox.on = v; saveSettings(); renderModes(); });
  const ask = el('div', 'field'), al = el('label'), sel = el('select'); al.textContent = 'Ask before a command runs'; al.htmlFor = sel.id = 'sbxApprove';
  [['never', 'Never: the model works on its own'], ['risky', 'For commands that send data out or throw kept work away'], ['always', 'Always: you approve every command']].forEach(([v, t]) => { const o = el('option'); o.value = v; o.textContent = t; sel.appendChild(o); });
  sel.value = S.sandbox.approve || 'never'; sel.addEventListener('change', () => { S.sandbox.approve = sel.value; saveSettings(); });
  const ah = el('p', 'help'); ah.textContent = 'You get the command to read, with Run and Skip. An environment can have its own choice. Whatever you choose, a command can never do more than its sandbox allows.';
  ask.append(al, sel, ah); box.appendChild(ask);

  const head = el('div', 'set-sub'); head.textContent = 'Environments'; box.appendChild(head);
  const pe = el('p', 'pn-note'); pe.textContent = 'An environment decides what a sandbox starts with (image, setup script) and what it gets and may reach (memory, disk, network). Pick one in the + menu under Computer; a chat stays in the environment it started in.'; box.appendChild(pe);
  const forNew = S.sandbox.env || '';
  const row = (title, sub, acts) => { const r = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), a = el('div', 'pn-acts'); b.textContent = title; s.textContent = sub; main.append(b, s); a.append(...acts); r.append(main, a); box.appendChild(r); };
  const use = id => { if (forNew === id) { const s = el('span', 'pn-on'); s.textContent = 'Used for new chats'; return s; } return pbtn('Use', () => { pickEnv(id); refreshTab(); }); };
  row('Default', `A fresh sandbox for every chat, in memory · ${NET_TEXT[envNet(null)]}`, [use(''), pbtn('Terminal', () => openTerminal(null)), pbtn(S.sandbox.internet ? 'Turn internet off' : 'Turn internet on', () => { S.sandbox.internet = !S.sandbox.internet; saveSettings(); refreshTab(); })]);
  sbxEnvs().forEach(e => row(envName(e), envSummary(e) + (e.approve ? ` · asks ${e.approve === 'always' ? 'before every command' : e.approve === 'risky' ? 'before risky commands' : 'nothing'}` : ''), [use(e.id), pbtn('Terminal', () => openTerminal(e)), pbtn('Edit', () => editEnv(e))]));
  const foot = el('div', 'pn-foot'); foot.append(pbtn('New environment', () => editEnv(null), 'btn btn-primary'), pbtn('From a Git repository', () => sbxLoad().then(envFromRepo)), pbtn('Import', envImport));
  // The one that came with Sleutel can be brought back after it was deleted.
  if (!envById('artex') && (S.sandbox.seeded || {}).artex) foot.appendChild(pbtn('Add ARTEX again', () => { if (!Array.isArray(S.sandbox.envs)) S.sandbox.envs = []; const a = ARTEX_ENV(); a.name = freeEnvName(a.name); S.sandbox.envs.push(a); envsChanged(); toast('The ARTEX environment is back'); }));
  box.appendChild(foot);

  const h2 = el('div', 'set-sub'); h2.textContent = 'On the server'; box.appendChild(h2);
  const srv = el('div'); box.appendChild(srv); fillSandboxServer(srv);
}
// What the sandbox has in Settings (Computer): a box that draws its own headings, filled by fillSandbox. holds names the
// fields it draws, so that a way to one of them finds the page.
export const sandboxSettings = { box: 'setSandbox', holds: ['sbxApprove', /^sbx/], fill: fillSandbox };
// Its part of Settings › Tools › Computer: the same switch as + › Computer, with a way to this page. What it shows
// comes later; until then its section is left out.
export const computerToolSettings = { box: 'setComputerTool' };
// The / command that opens the page this is on.
export const environmentsCommand = { name: 'environments', note: 'sandbox environments and what runs on the server', run: () => openSettingsAt(sandboxSettings.box) };
async function fillSandboxServer(box) {
  const note = t => { const p = el('p', 'pn-note'); p.textContent = t; box.appendChild(p); return p; };
  box.textContent = ''; note('Loading…');
  const info = await sbxLoad(true, true);
  if (!box.isConnected) return;
  box.textContent = '';
  if (!info) { note('The sandbox on the server could not be reached.'); return; }
  if (!sbxNew()) { note('This server runs an older sandbox that only knows the default environment. Run install.sh on the server again to use environments.'); box.appendChild(pbtn('Remove my sandboxes', async () => { try { await sbxCall('stop', {}); sbxState.clear(); toast('All your sandboxes were removed.'); } catch { toast('The server could not be reached.'); } })); return; }
  const missing = sbxEnvs().filter(e => !info.images.some(i => i.key === (e.image || 'base')) || !info.nets.includes(e.net || 'none') || ((e.scope === 'shared' || e.storage === 'disk') && !info.storage.includes('disk')) || (envPkgs(e) && !sbxHas('packages')));
  if (missing.length) note(`${missing.map(e => '“' + envName(e) + '”').join(', ')} cannot run on this server as ${missing.length > 1 ? 'they are' : 'it is'} set up: ${missing.length > 1 ? 'they need' : 'it needs'} an image, a network mode, disk storage or extra packages that this server does not offer. Run install.sh on the server again, or edit the environment.`);
  const cap = info.limits, list = info.sandboxes || [];
  const act = async (body, done) => { try { await sbxCall('stop', body); sbxState.clear(); toast(done); } catch (err) { toast(err.message || 'The server could not be reached.'); } if (box.isConnected) fillSandboxServer(box); };
  if (!list.length) note('No sandboxes right now. One is made when a command runs.');
  list.forEach(s => {
    const e = envById(s.env), shared = s.scope === 'shared', r = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), sp = el('span'), acts = el('div', 'pn-acts');
    b.textContent = `${s.env === 'default' ? 'Default' : e ? envName(e) : 'An environment that was deleted'} · ${shared ? 'shared workspace' : 'sandbox of one chat'}`;
    sp.textContent = [s.state === 'running' ? (s.busy ? 'running a command' : 'running') : s.state === 'stored' ? 'not running, files kept' : 'stopped', s.setup === 'running' ? 'setting up' : s.setup === 'failed' ? 'its setup script failed' : '',
      s.memMb ? (s.usedMemMb != null ? `memory: ${s.usedMemMb} of ${s.memMb} MB` : `${s.memMb} MB memory`) : '', s.diskMb ? `disk: ${s.usedMb != null ? s.usedMb + ' of ' : ''}${s.diskMb} MB` : '', s.net ? NET_TEXT[s.net] || s.net : '',
      s.lastUse ? `last used ${new Date(s.lastUse).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''].filter(Boolean).join(' · ');
    main.append(b, sp);
    if (s.state === 'running') acts.appendChild(pbtn('Setup log', () => openSetupLog(s)));
    if (shared && s.state !== 'stored') acts.appendChild(pbtn('Stop', () => act({ box: s.box }, 'Stopped. Its files are kept; the next command starts it again.')));
    if (shared) acts.appendChild(pbtn('Reset', async () => { if (await confirmDialog('Reset this workspace?', 'All files in it are deleted. The next command makes a new one and runs the setup script again.', 'Reset workspace')) act({ box: s.box, wipe: true }, 'The workspace was reset.'); }, 'btn btn-danger'));
    else acts.appendChild(pbtn('Remove', () => act({ box: s.box, wipe: true }, 'The sandbox was removed.'), 'btn btn-danger'));
    r.append(main, acts); box.appendChild(r);
  });
  const foot = el('div', 'pn-foot');
  if (list.length) foot.appendChild(pbtn('Stop all', () => act({}, 'All your sandboxes were stopped. Shared workspaces keep their files.')));
  foot.append(pbtn('Activity log', openSandboxLog), pbtn('Refresh', () => fillSandboxServer(box)));
  box.appendChild(foot);
  note(`Limits of this server: ${cap.perUser} sandboxes at a time; per sandbox at most ${cap.memMb} MB memory, ${cap.cpus} processors${cap.diskMb ? ` and ${cap.diskMb} MB disk; ${cap.workspaces} stored workspaces of ${cap.userDiskMb} MB together` : ''}. Images: ${info.images.map(i => i.title).join(', ')}.`).style.marginTop = '12px';
}
function openSetupLog(s) {
  const show = (text, state) => openPanel('Setup log', b => {
    const p = el('p', 'pn-note'); p.textContent = state; b.appendChild(p);
    if (text) { const pre = el('pre', 'pn-log'); pre.textContent = text; b.appendChild(pre); requestAnimationFrame(() => { pre.scrollTop = pre.scrollHeight; }); }
  });
  show('', 'Loading…');
  sbxCall('log', { box: s.box }).then(j => show(j.log || '', j.state === 'running' ? 'The scripts of this environment are running. This is the end of their output so far.' : j.state === 'failed' ? `A script stopped with exit code ${j.code}. This is the end of its output.` : j.state === 'stopped' ? 'This sandbox is not running.' : j.log ? 'The scripts of this environment finished. This is the end of their output.' : 'This sandbox has no setup or start script, or they wrote nothing.'),
    err => show('', err.message || 'The server could not be reached.'));
}
async function openSandboxLog() {
  const fill = (j, problem) => openPanel('Sandbox activity', b => {
    const p = el('p', 'pn-note'); p.textContent = problem || (j ? `What ran in your sandboxes, newest first. The server keeps the last few hundred lines${j.text ? '' : '; with encryption on, it does not keep the commands themselves'}.` : 'Loading…'); b.appendChild(p);
    if (!j) return;
    if (!j.entries.length) { const n = el('p', 'pn-note'); n.textContent = 'Nothing yet.'; b.appendChild(n); }
    j.entries.forEach(x => {
      const r = el('div', 'pn-row'), main = el('div', 'pn-main'), cmd = el('code'), s = el('span'), e = envById(x.env);
      cmd.textContent = x.what === 'stop' ? (x.wipe ? 'Sandbox removed, with its files' : 'Sandbox stopped') : x.cmd != null ? x.cmd.split('\n')[0].slice(0, 200) + (x.cmd.includes('\n') || x.cmd.length > 200 ? ' …' : '') : '(command not kept)';
      s.textContent = [new Date(x.t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }), x.env ? (x.env === 'default' ? 'Default' : e ? envName(e) : x.env) : '',
        x.error ? x.error : x.what === 'run' ? `exit code ${x.exit}${x.timedOut ? ' (took too long)' : ''}${x.ms != null ? `, ${(x.ms / 1000).toFixed(1)} s` : ''}` : '', x.killed ? 'stopped: over a disk limit' : '', x.blocked && x.blocked.length ? 'refused: ' + x.blocked.join(', ') : ''].filter(Boolean).join(' · ');
      main.append(cmd, s); r.appendChild(main); b.appendChild(r);
    });
    const foot = el('div', 'pn-foot'); foot.appendChild(pbtn('Clear the log', async () => { try { await SYNC.api('DELETE', '/sandbox/audit', {}); toast('The log was cleared.'); } catch { toast('The server could not be reached.'); } openSandboxLog(); })); b.appendChild(foot);
  });
  fill(null);
  try { fill(await SYNC.api('GET', '/sandbox/audit')); } catch { fill(null, 'The log could not be loaded. It needs a newer Sleutel server: run install.sh on the server again.'); }
}
