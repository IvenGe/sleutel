// Making and changing an environment: by hand, from a Git repository, or from a file.
import { uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { serverWords } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { copyText } from '../files/save.js';
import {
  cleanHost, envById, envName, envPkgs, envsChanged, exportEnv, freeEnvName, HOST_RULE, importEnv, PKG_EXAMPLE, PKG_KINDS, PKG_RULE, sbxEnvs, WORKDIR_RULE
} from './envs.js';
import { imageTitle, NO_SANDBOX, SANDBOX_UNREACHED, sbxDown, sbxHas, sbxInfo, sbxLastError, sbxLoad, sbxNew } from './api.js';
import { openTerminal } from './terminal.js';
import { sendStop } from './tool.js';
import { refreshPart } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';
import { untilText } from '../paired/words.js';
import { ALLOW_MAX, heldIn, keptFor, lastsUntilRemoved, prefixRefusal } from './allow.js';

// e: the environment to change, or null for a new one, which then starts from preset (from a repository, an import) when
// given. A form that Sleutel filled in says so first, under a title that says where it came from (title).
// more: a line that the note of such a form adds (what an imported environment asks).
// Without what the server's sandbox offers, nothing is drawn, and the page says why (sandbox/api.js): a server without a
// sandbox, the Sleutel server not reached (no status) or a sign-in to this site that ran out (auth), in the words of
// core/server.js serverWords, and any other failure as a sandbox computer that does not answer, as Running now says it.
const downWords = () => sbxDown === 'none' ? NO_SANDBOX : sbxLastError && (sbxLastError.auth || !sbxLastError.status) ? serverWords(sbxLastError)
  : SANDBOX_UNREACHED + ' Try again in a moment.';
export async function editEnv(e, preset, title, more) {
  const info = await sbxLoad();
  if (!info) { toast(downWords()); return; }
  if (!sbxNew()) { toast('Environments need a newer Sleutel server. Run install.sh on the server again.'); return; }
  // The settings come back from the server as objects of their own after every change that went up. So the environment
  // is found again by its id, now and whenever the editor acts on it: the row it was opened from may have been drawn
  // before that, and the editor may stay open across it. null: deleted meanwhile.
  const now = () => e && envById(e.id), gone = 'This environment was deleted meanwhile. Copy what you need with Copy as JSON, then make it again.';
  if (e) e = now() || e;
  const cap = info.limits, d = info.defaults, canDisk = info.storage.includes('disk'), has = n => info.nets.includes(n), canPkgs = sbxHas('packages'), canDir = sbxHas('workdir'), maxPkgs = cap.packages || 40;
  const forForm = x => ({ ...x, hosts: (x.hosts || []).join('\n'), vars: Object.entries(x.vars || {}).map(([k, v]) => `${k}=${v}`).join('\n'), storage: x.storage === 'disk' ? 'disk' : 'ram',
    ...Object.fromEntries(PKG_KINDS.map(([k]) => [k, (x[k] || []).join(' ')])), approve: x.approve || '', allow: allowText(x.allow) });
  const values = e || preset ? forForm(e || preset) : { image: 'base', scope: 'chat', storage: 'ram', net: 'none', registries: true };
  const isDisk = v => v.scope === 'shared' || v.storage === 'disk';
  const askText = { never: 'Never: the model works on its own', risky: 'Risky only: commands that send data out or delete kept work', always: 'Always: you approve every command' };
  const filledIn = !e && preset ? [{ id: 'hFrom', type: 'note', link: { label: 'Show setup script', to: 'setup' },
    label: 'Sleutel filled this in. Read the setup script before you create it: it runs on your server.' + (more ? ' ' + more : '') }] : [];
  openEditor({ title: e ? 'Edit environment' : (preset && title) || 'New environment', saveLabel: e ? 'Save environment' : 'Create environment', width: 660, values,
    fields: [
      ...filledIn,
      { id: 'name', label: 'Name', placeholder: 'For example: Website project' },
      { id: 'hStart', type: 'heading', label: 'What a sandbox starts with' },
      { id: 'image', label: 'Image', type: 'select', options: [...info.images.map(i => [i.key, `${i.title}${i.about ? ': ' + i.about : ''}`]), ...((e || preset) && !info.images.some(i => i.key === (values.image || 'base')) ? [[values.image, `${imageTitle(values.image)} (not installed on this server)`, true]] : [])],
        help: 'Images are built on the server by install.sh. Your own image works too: see the README.' },
      { id: 'apt', label: 'Extra system packages', type: 'textarea', mono: true, height: 58, half: true, show: () => canPkgs, placeholder: 'ffmpeg graphviz', help: 'Debian packages, as apt-get install takes them.' },
      { id: 'pip', label: 'Extra Python packages', type: 'textarea', mono: true, height: 58, half: true, show: () => canPkgs, placeholder: 'polars duckdb==1.1.3', help: 'From PyPI. A version can follow the name.' },
      { id: 'npm', label: 'Extra npm packages', type: 'textarea', mono: true, height: 58, half: true, show: () => canPkgs, placeholder: 'typescript prettier', help: 'Installed as commands, for every project.' },
      { id: 'workdir', label: 'Start folder', half: true, show: () => canDir, placeholder: '/workspace', help: 'Where commands start, for example /workspace/project.' },
      { id: 'hPkgs', type: 'note', show: () => canPkgs || canDir, label: [canPkgs ? `Package names only, with spaces between them, at most ${maxPkgs} of a kind. The server installs them once, into an image of its own for this list: the first command waits for that, and after it every sandbox of the environment has them, also without network. Anything else, such as a download or a build, goes into the setup script.` : '',
        canDir ? 'Until the start folder exists, commands start in /workspace.' : ''].filter(Boolean).join(' ') },
      { id: 'hFiles', type: 'heading', label: 'Sandboxes and their files' },
      { id: 'scope', label: 'Sandboxes', type: 'select', half: true, options: [['chat', 'A separate sandbox for every chat'], ['shared', 'One sandbox for all chats, files are kept', !canDisk]],
        help: 'A shared sandbox keeps its workspace until you reset it: right for a project you keep working on.' },
      { id: 'storage', label: 'Files', type: 'select', half: true, show: v => v.scope !== 'shared', options: [['ram', 'In memory (they take part of its memory)'], ['disk', 'On the disk of the server', !canDisk]],
        help: canDisk ? 'Either way they are gone when the sandbox of a chat is removed.' : 'Storing on disk is turned off on this server.' },
      { id: 'diskMb', label: 'Disk space, in MB', type: 'number', half: true, show: isDisk, placeholder: String(d.diskMb), attrs: { min: 256, max: cap.diskMb, step: 256 },
        help: `At most ${cap.diskMb} MB. A sandbox that goes over it is stopped; its files stay.` },
      { id: 'hNet', type: 'heading', label: 'Network' },
      { id: 'net', label: 'What a sandbox may reach', type: 'select', options: [['none', 'No network'], ['limited', `Limited: only the hosts below${has('limited') ? '' : ' (not available on this server)'}`, !has('limited')], ['open', `Open: the public internet${has('open') ? '' : ' (turned off on this server)'}`, !has('open')]],
        help: 'Never reachable: the server itself, other sandboxes and private networks.' },
      { id: 'registries', label: 'Allow GitHub and the package registries (npm, PyPI, Go, Rust)', type: 'checkbox', show: v => v.net === 'limited' },
      { id: 'hosts', label: 'Other hosts it may reach', type: 'textarea', mono: true, height: 70, show: v => v.net === 'limited', placeholder: 'api.example.com\n*.example.org',
        help: 'One per line. *.example.org means every name under example.org. Ports 80 and 443, or add one: example.com:8443. This limits where a sandbox can connect; it does not make leaking data impossible, since allowed hosts such as GitHub accept uploads.' },
      // The start script and the variables were here, under 'Scripts and variables': they are in the fold at the end now.
      { id: 'hScripts', type: 'heading', label: 'Setup' },
      { id: 'setup', label: 'Setup script', type: 'textarea', mono: true, placeholder: 'git clone https://github.com/you/project /workspace/project\ncd /workspace/project && npm ci',
        help: `Bash. Runs once when a workspace is made, in /workspace, as the sandbox user (no sudo), for at most ${cap.setupMin} minutes. It stops at the first command that fails. After changing it, reset the workspace in Settings › Computer, under Running now, to run it again.` },
      { id: 'hChat', type: 'heading', label: 'In a chat' },
      { id: 'approve', label: 'Ask before a command runs', type: 'select', options: [['', `As for all environments (${askText[S.sandbox.approve || 'never'].split(':')[0].toLowerCase()})`], ...Object.entries(askText)],
        help: 'For this environment only. You get the command to read, with Run and Skip.' },
      ...allowFields(() => (now() || e || {}).allow),
      { id: 'notes', label: 'Notes for the model', type: 'textarea', height: 90, placeholder: 'For example: the project is in /workspace/project. Run the tests with npm test.', help: 'Told to the model in every chat that uses this environment.' },
      // What most environments leave as it is. The fold opens by itself when one of these has a value or a message.
      { id: 'more', type: 'fold', label: 'More: limits, start script and variables', fields: [
        { id: 'memMb', label: 'Memory, in MB', type: 'number', half: true, placeholder: String(d.memMb), attrs: { min: 128, max: cap.memMb, step: 128 }, help: `At most ${cap.memMb} MB on this server.` },
        { id: 'cpus', label: 'Processors', type: 'number', half: true, placeholder: String(d.cpus), attrs: { min: 0.25, max: cap.cpus, step: 0.25 }, help: `At most ${cap.cpus}.` },
        { id: 'pids', label: 'Processes at the same time', type: 'number', half: true, placeholder: String(d.pids), attrs: { min: 64, max: cap.pids, step: 1 }, help: `At most ${cap.pids}. Builds and test runs need more than the usual ${d.pids}.` },
        { id: 'idleMin', label: 'Minutes without use before it stops', type: 'number', half: true, placeholder: String(d.idleMin), attrs: { min: 5, max: cap.idleMin, step: 5 }, help: `At most ${cap.idleMin}. A running job keeps it alive up to ${Math.round(cap.jobMin / 60)} hours longer.` },
        { id: 'start', label: 'Start script', type: 'textarea', mono: true, height: 70, placeholder: 'For example: start a database', help: 'Bash. Runs every time a sandbox of this environment starts, after the setup script. Use it for programs that have to be running.' },
        { id: 'vars', label: 'Variables', type: 'textarea', mono: true, height: 70, placeholder: 'NAME=value',
          help: 'One per line. Every command sees them, and so does the model. A key here can be read by the model and is copied with Copy as JSON: only use a key you would give the model, ideally one with a spending limit. For a key, use a sandbox secret instead: Settings › Passwords & keys.' },
      ] },
    ],
    // Duplicate and Terminal work on the environment as it was saved: with changes not saved yet, they say so. Terminal
    // of one that was deleted meanwhile says that, as Save does, and the editor stays open for Copy as JSON.
    actionsAt: 'top',
    actions: e ? [
      ['Duplicate', (close, ed) => {
        if (ed.changed()) { ed.say('Save your changes first.'); return; }
        const saved = now() || e, copy = { ...JSON.parse(JSON.stringify(saved)), id: 'e' + uid(), name: freeEnvName(envName(saved) + ' copy') };
        S.sandbox.envs.push(copy); close(); envsChanged(); toast(`“${copy.name}” was added, with a workspace of its own`);
      }],
      ['Copy as JSON', async () => { await copyText(JSON.stringify(exportEnv(now() || e), null, 2)); toast('Copied as it was last saved. Use “Import” to add it somewhere else.'); }],
      ['Terminal', (close, ed) => {
        if (ed.changed()) { ed.say('Save your changes first.'); return; }
        if (!now()) { ed.say(gone); return; }
        close(); openTerminal(now());
      }],
    ] : null,
    // Cancel at the question keeps the editor open, with what was typed in it. The stop of its sandboxes that got no
    // answer is sent again when the page reaches the server (sandbox/tool.js sendStop), and the toast says so.
    onDelete: e ? async () => {
      if (!(await confirmDialog(`Delete “${envName(now() || e)}”?`, 'Its sandboxes on the server are removed, with the files in its workspace. Chats that used it can no longer run commands until you pick another environment for them.', 'Delete environment'))) return false;
      S.sandbox.envs = sbxEnvs().filter(x => x.id !== e.id); if (S.sandbox.env === e.id) S.sandbox.env = '';
      envsChanged();
      sendStop({ env: e.id, wipe: true }).then(done => {
        if (done === false) toast('Environment deleted. Its sandboxes on the server could not be removed yet; Sleutel tries again when it reaches the server.');
        refreshPart('setSandbox');                       // the list again, without its sandboxes
      });
      toast('Environment deleted');
    } : null,
    onSave: v => {
      if (e && !now()) return gone;
      if (!v.name) return ['name', 'Give the environment a name.'];
      if (sbxEnvs().some(x => (!e || x.id !== e.id) && envName(x).toLowerCase() === v.name.toLowerCase())) return ['name', 'Another environment already has this name.'];
      if (!info.images.some(i => i.key === v.image) && !(e && (e.image || 'base') === v.image)) return ['image', 'Pick an image that is installed on this server.'];
      const pk = {};
      for (const [k, kind] of PKG_KINDS) {
        const names = canPkgs ? [...new Set(v[k].split(/[\s,]+/).filter(Boolean))] : (e && e[k]) || [];
        const wrong = names.find(n => !PKG_RULE[k].test(n));
        if (wrong) return [k, `“${wrong.slice(0, 60)}” cannot be in the list of ${kind} packages. Write names only, with a version if you like: ${PKG_EXAMPLE[k]}.`];
        if (names.length > maxPkgs) return [k, `There are ${names.length} ${kind} packages in the list; an environment can have at most ${maxPkgs}.`];
        pk[k] = names;
      }
      const workdir = canDir ? v.workdir.replace(/\/+$/, '') : (e && e.workdir) || '';
      if (workdir && (workdir.length > 200 || !WORKDIR_RULE.test(workdir) || workdir.split('/').some(x => x === '.' || x === '..'))) return ['workdir', 'The start folder has to be /workspace or a folder in it, such as /workspace/project (the home folder /home/sandbox works too). Names can have letters, digits and . _ - + @.'];
      const hosts = [...new Set(v.hosts.split(/[\s,]+/).map(cleanHost).filter(Boolean))];
      const badHost = hosts.find(h => !HOST_RULE.test(h) || /^[\d.]+(:\d+)?$/.test(h));
      if (v.net === 'limited' && badHost) return ['hosts', `“${badHost.slice(0, 60)}” is not a host name. Write it like example.com or *.example.com.`];
      if (v.net === 'limited' && !hosts.length && !v.registries) return ['hosts', 'List at least one host or allow the package registries. For a sandbox that reaches nothing, pick “No network”.'];
      const vars = {};
      for (const line of v.vars.split('\n')) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]{0,63})=(.*)$/.exec(line);
        if (!m) return ['vars', `“${line.trim().slice(0, 40)}” is not a variable. Write one per line, as NAME=value.`];
        vars[m[1]] = m[2];
      }
      if (v.setup.length > 20000) return ['setup', 'The setup script is longer than 20,000 characters.'];
      if (v.start.length > 4000) return ['start', 'The start script is longer than 4,000 characters.'];
      // The commands that run without asking: written only when there are some, or there were (clearing them saves an
      // empty list), so that an environment without them is saved as it always was.
      const had = e ? (now() || e).allow : undefined, { list: allow, problem } = allowLines(v.allow, had, Date.now());
      if (problem) return problem;
      const num = (x, lo, hi, step) => { const n = Number(x); return x !== '' && Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) / step) * step : undefined; };
      const out = { name: v.name.slice(0, 60), image: v.image, ...pk, workdir: workdir === '/workspace' ? '' : workdir, scope: v.scope === 'shared' ? 'shared' : 'chat', storage: isDisk(v) ? 'disk' : 'ram', net: v.net, registries: !!v.registries, hosts,
        memMb: num(v.memMb, 128, cap.memMb, 1), cpus: num(v.cpus, 0.25, cap.cpus, 0.25), pids: num(v.pids, 64, cap.pids, 1), diskMb: isDisk(v) ? num(v.diskMb, 256, cap.diskMb, 1) : undefined, idleMin: num(v.idleMin, 5, cap.idleMin, 1),
        setup: v.setup, start: v.start, vars, approve: askText[v.approve] ? v.approve : '', ...(allow.length || Array.isArray(had) ? { allow } : {}), notes: v.notes.slice(0, 4000) };
      if (e) Object.assign(now(), out); else { if (!Array.isArray(S.sandbox.envs)) S.sandbox.envs = []; S.sandbox.envs.push({ id: 'e' + uid(), ...out }); }
      envsChanged(); toast(envPkgs(out) ? 'Environment saved. Its extra packages are installed when the first command runs.' : 'Environment saved');
    } });
}
/* ---- commands that run without asking (sandbox/allow.js) ---- */
// Listed one per line, under When to ask: the words a command starts with, which then runs without the question that
// "always" asks (sandbox/tool.js runOn). A line keeps the end it has; a new one gets its own when it is saved. Copy as
// JSON and Import leave them out (sandbox/envs.js ENV_KEYS): an environment from a file approves nothing.
const allowText = list => heldIn(list, Date.now()).map(x => x.prefix).join('\n');
const wordsOf = line => line.trim().split(/[ \t]+/).filter(Boolean).join(' ');
// The field, and a line under it that says when the lines for programs that can run others end (owner decision a).
function allowFields(listNow) {
  return [
    { id: 'allow', label: 'Commands that run without asking', type: 'textarea', mono: true, height: 70, placeholder: 'npm test\nls',
      help: 'One per line. A command runs without asking when its first words are exactly one of these, it is one line of plain words and it is not risky. '
        + 'A shell or a program that starts other programs (bash, env, sudo, python, xargs …) cannot be listed. ls, cat, grep and other programs that run nothing else '
        + 'stay until you take them out; any other program, which can run others through its words or files, for 24 hours. Such commands run without the login profile and find programs only in the folders of the image, not one a command installed in the home folder (pip, npm -g); what a command writes in the files a program reads (package.json, a Makefile, the settings of Git) can still change what it does.' },
    // A server older than plain runs (sandbox/tool.js) asks about every command: the list waits for its update.
    { id: 'allowEnds', type: 'note', label: v => [!sbxInfo || sbxHas('plain-run') ? '' : 'On this Sleutel server these commands are asked about as any other until install.sh is run there again.', endsNote(v.allow, heldIn(listNow(), Date.now()))].filter(Boolean).join(' ') },
  ];
}
function endsNote(text, held) {
  const parts = [...new Set(String(text || '').split('\n').map(wordsOf).filter(p => p && !prefixRefusal(p) && !lastsUntilRemoved(p)))].map(p => {
    const was = held.find(x => x.prefix === p);
    return `“${p}” until ${was && was.until ? untilText(was.until) : 'a day after you save'}`;
  });
  return parts.length ? `Allowed for 24 hours, as these programs can run others: ${parts.join(', ')}.` : '';
}
// The lines of the field as the list keeps them: their words with one space between them, each once, at most ALLOW_MAX.
// A line that was in the list keeps its end. Gives { list }, or { problem: ['allow', why] } for the first line that
// cannot be listed.
export function allowLines(text, before, now) {
  const held = heldIn(before, now), out = [], seen = new Set(), lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const p = wordsOf(lines[i]);
    if (!p || seen.has(p)) continue;
    const no = prefixRefusal(p);
    if (no) return { problem: ['allow', `Line ${i + 1}: ${no}`] };
    seen.add(p);
    const was = held.find(x => x.prefix === p);
    out.push(was ? (was.until ? { prefix: p, until: was.until } : p) : keptFor(p, now));
  }
  if (out.length > ALLOW_MAX) return { problem: ['allow', `There are ${out.length} lines; an environment can have at most ${ALLOW_MAX}. Take some out first.`] };
  return { list: out };
}
// The same field alone, for the default environment (Settings › Computer, under Options for Default), or for an
// environment e found by its id when it is saved. Saved at once, as the environments are.
export function editAllowed(e = null) {
  const now = () => e && envById(e.id), name = envName(e), listNow = () => e ? (now() || e).allow : S.sandbox.allow;
  openEditor({ title: `Commands that run without asking in “${name}”`, size: 'm', values: { allow: allowText(listNow()) },
    fields: allowFields(listNow),
    onSave: v => {
      if (e && !now()) return 'This environment was deleted meanwhile.';
      const { list, problem } = allowLines(v.allow, listNow(), Date.now());
      if (problem) return problem;
      if (e) now().allow = list; else S.sandbox.allow = list;
      envsChanged(); toast(`Saved the commands that run without asking in “${name}”.`);
    } });
}
// An environment for working on a project from a Git server. It is not saved here: it opens in the editor, to look at and change first.
export function envFromRepo() {
  openEditor({ title: 'Environment from a Git repository', saveLabel: 'Continue', width: 560,
    fields: [
      { id: 'url', label: 'Address of the repository', type: 'url', placeholder: 'https://github.com/owner/project', help: 'A public repository, over https. The next step shows the environment that Sleutel proposes for it; nothing is saved before you say so there.' },
      { id: 'branch', label: 'Branch or tag', placeholder: 'Leave empty for the main branch' },
    ],
    onSave: v => {
      const m = /^https:\/\/([A-Za-z0-9.-]+)(:\d{1,5})?((?:\/[A-Za-z0-9._~%+-]+)+)\/?$/.exec(v.url);
      if (!m || !HOST_RULE.test(m[1].toLowerCase())) return ['url', 'Give the https address of the repository, such as https://github.com/owner/project, without a name or password in it.'];
      if (v.branch && !/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/.test(v.branch)) return ['branch', 'This cannot be the name of a branch or tag.'];
      const host = m[1].toLowerCase() + (m[2] || ''), preset = repoEnv(`https://${host}${m[3]}`, host, v.branch);
      setTimeout(() => editEnv(null, preset, `New environment from ${host}${m[3].replace(/\.git$/, '')}`), 0);            // after this dialog has closed
    } });
}
export function repoEnv(url, host, branch) {
  const info = sbxNew() ? sbxInfo : null, cap = info ? info.limits : {}, has = n => !info || info.nets.includes(n), canDisk = !info || info.storage.includes('disk');
  const dir = url.split('/').pop().replace(/\.git$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'project', at = `/workspace/${dir}`;
  const onGithub = host === 'github.com' || host === 'www.github.com';
  return { name: freeEnvName(dir), image: !info || info.images.some(i => i.key === 'dev') ? 'dev' : 'base', scope: canDisk ? 'shared' : 'chat', storage: canDisk ? 'disk' : 'ram', diskMb: Math.min(4096, cap.diskMb || 4096),
    net: has('limited') ? 'limited' : has('open') ? 'open' : 'none', registries: true, hosts: onGithub ? [] : [host], memMb: Math.min(2048, cap.memMb || 2048), pids: Math.min(512, cap.pids || 512), workdir: at,
    setup: `# Runs once, when the workspace of this environment is made. Safe to run again after a failure.
[ -d ${at}/.git ] || git clone${branch ? ` --branch '${branch}'` : ''} '${url}' ${at}
cd ${at}
# What the project asks for, as far as it says so itself. Change this to how the project wants it.
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund
elif [ -f package.json ]; then npm install --no-audit --no-fund; fi
if [ -f requirements.txt ]; then pip install --user -r requirements.txt; fi
if [ -f go.mod ] && command -v go > /dev/null; then go mod download; fi
if [ -f Cargo.toml ] && command -v cargo > /dev/null; then cargo fetch; fi`,
    start: '', vars: {}, notes: `The project ${url}${branch ? ` (${branch})` : ''} is checked out in ${at}, where your commands start. The setup script has installed what the project lists for npm, pip, Go or Rust, as far as it has such a list. Look at its README for how to build and test it.` };
}
const ASK_WORD = { never: 'never', risky: 'risky only', always: 'always' };
// An environment that was copied as JSON, here or on another Sleutel. It opens in the editor too.
export function envImport() {
  openEditor({ title: 'Import an environment', saveLabel: 'Continue', width: 560,
    fields: [{ id: 'json', label: 'The environment, as JSON', type: 'textarea', mono: true, height: 220, placeholder: '{ "sleutel": "environment", "name": … }',
      help: 'Paste what “Copy as JSON” in the editor of an environment gave. The next step shows all of it, to read before you create it: its scripts will run in a sandbox on your server.' }],
    onSave: v => {
      const preset = importEnv(v.json); if (typeof preset === 'string') return ['json', preset];
      preset.name = freeEnvName(preset.name || 'Imported');
      // When to ask comes from the file only when it is stricter than what you chose for all environments (importEnv).
      const asked = JSON.parse(v.json).approve, now = S.sandbox.approve || 'never';
      const asks = preset.approve === 'always' ? 'It asks you before every command.' : preset.approve === 'risky' ? 'It asks you before risky commands.'
        : `It asks before a command runs as you chose for all environments (${ASK_WORD[now] || 'never'})${asked && asked !== now && Object.hasOwn(ASK_WORD, asked) ? `, not “${ASK_WORD[asked]}” as the file says` : ''}.`;
      setTimeout(() => editEnv(null, preset, 'Imported environment', asks), 0);
    } });
}
