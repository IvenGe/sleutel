// Environments: the computers a chat can run commands in, each with its own image, network rules and packages.
import { S } from '../core/settings.js';
import { app } from '../core/app.js';
import { computersOf, envKey, kindOf, pinOf, switched } from '../core/computers.js';
import { current, projectById } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { listItems, maskSecrets, secretsFor } from '../core/passwords.js';
import { toast } from '../ui/toast.js';
import { refreshPart } from '../ui/settings-pages.js';
import { saveSetting } from '../ui/settings-save.js';
import { renderModes } from '../ui/modes.js';
import { PKG_KINDS } from './hint.js';
import { deviceState } from '../paired/registry.js';

// Commands from the model run on the Sleutel server, in a sandbox made from an environment: the image it starts
// from, what it may reach on the network, how much memory, CPU and disk it gets, and the scripts that prepare it.
// The server checks and caps all of that (runner/runner.js). A chat without an environment of your own uses the
// built-in default: a fresh sandbox per chat, in memory.
if (!S.sandbox || typeof S.sandbox !== 'object') S.sandbox = { on: false, internet: true };
/* ---- environments ---- */
export const sbxEnvs = () => Array.isArray(S.sandbox.envs) ? S.sandbox.envs : [];
export const envById = id => sbxEnvs().find(e => e && e.id === id) || null;
export const envName = e => e ? e.name || 'Environment' : 'Default';
/* ---- the computers of a chat ---- */
// A chat can have several computers switched on for its next message: environments, by id ('' Default), in the order
// they were switched on, the main one last (core/computers.js has the rules). The environment a chat without computers
// of its own follows (forNew): that of its project when the project names one (features/projects.js, the project's
// envId: '' Default, or an environment that is there), else the one marked for new chats, while it exists ('' Default).
// With no chat, those of the screen of a new chat: the project picked for it or shown, which the chat goes into when it
// is sent (chat/send.js). A project whose environment is gone counts as naming none. A private chat, and the screen of
// one about to start, follow no project: the sandboxes of a private chat go with it when it is left, and the computer of
// a project can be a shared workspace, which keeps what its commands wrote there.
const ofProject = pid => { const pr = pid ? projectById(pid) : null, id = pr && pr.envId; return typeof id === 'string' && (id === '' || envById(id)) ? id : null; };
const nextOwn = () => app.privateNext ? null : ofProject(app.draftProject || app.filterProject);
export const newChatsEnv = () => typeof S.sandbox.env === 'string' && envById(S.sandbox.env) ? S.sandbox.env : '';
export const forNew = chat => {
  const own = chat ? (chat.private ? null : ofProject(chat.projectId)) : nextOwn();
  return own !== null ? own : newChatsEnv();
};
// The computers switched on for the chat about to start (app.draftComputers, which it takes when it is sent: chat/send.js)
// are switched on the computer it follows then, which is that of the project shown or picked when the project names one.
// Once that changes (the project is no longer shown, another is picked, or Private is turned on), they go: the computer
// of a project never goes along to a chat outside it, nor to a private chat. Switches that such a change does not touch
// stay: a project on Default, while new chats start on Default as well, leaves the next chat on Default. So do they when
// the computer for new chats changes, as before. features/projects.js asks this after it changes the project of the next
// chat, and whenever the list is drawn (also while the computer is off, when the pills are not drawn); the pills ask it
// at each drawing.
let draftOn = null;
const followed = own => own === null ? newChatsEnv() : own;
export function nextComputers() {
  if (app.draftComputers && followed(draftOn) !== followed(nextOwn())) app.draftComputers = null;
  return app.draftComputers;
}
// The computers switched on for the next message of a chat; with no chat, those of the screen of a new chat (above),
// else the environment it follows (forNew).
export const chatComputers = chat => computersOf(chat || nextComputers(), forNew(chat));
// The environment of a computer (core/computers.js envKey): null for Default, and null too when it is gone. A paired
// device has none: it is never read as the Default sandbox (paired/registry.js knows it).
export const computerEnv = k => kindOf(k) === 'device' ? null : envKey(k) ? envById(envKey(k)) : null;
// A computer whose environment is not in the settings (any more): deleted, or made on another device and not here yet.
// A paired device is gone when this account's list no longer has it, or two programs answer with its key; while the
// list has not come it is not.
export const computerGone = k => kindOf(k) === 'device' ? ['unpaired', 'cloned'].includes(deviceState(k)) : !!envKey(k) && !envById(envKey(k));
// The main computer of a chat (or of the chat about to start): the last one switched on, where a command without a
// computer runs. null: none is switched on.
const mainKey = chat => { const l = chatComputers(chat); return l.length ? l[l.length - 1] : null; };
// The environment of a chat: that of its main computer. null: the default, also when none is switched on or it is gone.
export const envOfChat = chat => { const k = mainKey(chat); return k ? computerEnv(k) : null; };
// The main computer of the chat runs in an environment that is gone, so that a command without a computer cannot run.
export const envGone = chat => !!chat && computerGone(mainKey(chat) ?? '');
// Switches one computer of a chat on or off for its next message (on: it becomes the main one), or one of the chat that
// is about to start. envId follows the main one, for older pages; the chat does not move up in the list for it. The
// time of the switch is kept with it (computersAt), so that a sync that meets another device's copy of the chat keeps
// a computer switched off here off (core/computers.js mergeSwitches).
export function switchComputer(chat, key, on) {
  const from = chat || nextComputers();
  if (!from) draftOn = nextOwn();
  const now = switched(from, String(key), !!on, forNew(chat), Date.now());
  if (chat) { Object.assign(chat, now); saveChats(); } else app.draftComputers = now;
  renderModes();
  return now.computers;
}
export const envNet = e => e ? e.net || 'none' : S.sandbox.internet ? 'open' : 'none';
// A paired device is in the reach questions too (sandbox/tool.js askReach): it has the person's own network and files.
export const NET_TEXT = { none: 'no network', limited: 'limited network', open: 'open internet', device: 'your own computer' };
// Extra packages of an environment, per kind of package (in sandbox/hint.js, which tells the model of them). The server
// checks the names again, by the same rules (runner/runner.js).
export { PKG_KINDS };
export const PKG_RULE = {
  apt: /^[a-z0-9][a-z0-9+.-]{1,62}$/,
  pip: /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?(?:\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?(?:(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30}(?:,(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30})*)?$/,
  npm: /^(?:@[a-z0-9][a-z0-9._~-]{0,62}\/)?[a-z0-9][a-z0-9._~-]{0,62}(?:@[A-Za-z0-9^~][A-Za-z0-9.^~*+-]{0,30})?$/,
};
export const PKG_EXAMPLE = { apt: 'ffmpeg', pip: 'polars or polars==1.9.0', npm: 'typescript or typescript@5.6' };
export const WORKDIR_RULE = /^\/(workspace|home\/sandbox)(\/[A-Za-z0-9._@+-]+)*$/;
export const envPkgs = e => PKG_KINDS.reduce((n, [k]) => n + (e && Array.isArray(e[k]) ? e[k].length : 0), 0);
// What the server needs to know of an environment; the name, the notes for the model and when to ask stay here.
export const envSpec = e => ({ id: e.id, image: e.image || 'base', net: e.net || 'none', hosts: e.hosts || [], registries: !!e.registries, scope: e.scope === 'shared' ? 'shared' : 'chat', storage: e.storage === 'disk' ? 'disk' : 'ram',
  memMb: e.memMb, cpus: e.cpus, pids: e.pids, diskMb: e.diskMb, idleMin: e.idleMin, setup: e.setup || '', start: e.start || '', vars: e.vars || {},
  ...Object.fromEntries(PKG_KINDS.filter(([k]) => Array.isArray(e[k]) && e[k].length).map(([k]) => [k, e[k]])), ...(e.workdir ? { workdir: e.workdir } : {}) });
/* ---- sandbox secrets in a command ---- */
// The id under which a sandbox secret is given to the default environment (Settings › Passwords & keys), as the server
// names it too; environments of your own have other ids ('e…', 'artex').
export const DEFAULT_ENV = 'default';
// At most this many variables reach a command, and the environment of a command may be this long as JSON (the server
// refuses more: runner/lib/spec.js, api/lib/sandbox.js); both counted with the sandbox secrets given to it.
const VARS_MAX = 50, SPEC_MAX = 65536;
// The sandbox secrets given to an environment (e: null for the default one), each name once: one given to that
// environment wins over one given to all of them.
function givenTo(e) {
  const every = secretsFor(''), same = s => s.name + '\0' + s.value, inEvery = new Set(every.map(same));
  return [...every, ...secretsFor(e ? e.id : DEFAULT_ENV).filter(s => !inEvery.has(same(s)))];
}
// The names of the variables with sandbox secrets that a command in this environment gets, for what the model is told.
// knows: the server knows environments (sandbox/api.js sbxNew); without that the default environment gets none.
export const secretNames = (e, knows) => e || knows ? [...new Set(givenTo(e).map(s => s.name))] : [];
// What a command sends of the environment it runs in (e: null for the default one): what the server needs of it
// (envSpec), with the sandbox secrets given to it among its variables, where a secret wins over a variable of the same
// name. They join only here, as a command is sent: exportEnv (Copy as JSON) and the settings never hold them. The
// default environment goes along only with a secret given to it, and only to a server that knows environments (knows).
// Gives { env } (none for the default environment without secrets), or { error: the line for the step or the
// terminal, long: what the model is told } when that is more than the server takes.
export function runEnv(e, knows) {
  const given = secretNames(e, knows).length ? givenTo(e) : [];
  if (!e && !given.length) return {};
  const vars = { ...(e && e.vars) };
  for (const s of given) vars[s.name] = s.value;
  const env = e ? { ...envSpec(e), vars } : { vars }, n = Object.keys(vars).length, name = envName(e);
  const fix = `Tell the user: they can take variables out of the environment in Settings › Computer, or give it fewer sandbox secrets in Settings › Passwords & keys.`;
  if (n > VARS_MAX) return { error: `Too many variables for “${name}”: at most ${VARS_MAX}, secrets included.`,
    long: `the environment “${name}” has ${n} variables with the sandbox secrets given to it, and a command can get at most ${VARS_MAX}. ${fix}` };
  if (JSON.stringify(env).length > SPEC_MAX) return { error: `The variables of “${name}” are too long together: at most 64 KB, secrets included.`,
    long: `the variables of the environment “${name}”, with the sandbox secrets given to it, are longer together than the 64 KB a command can take. ${fix}` };
  return { env };
}
// Every sandbox secret, to hide in what a command printed before the model or the screen gets it: all of them, not only
// those of its environment, as one environment can print what another one was given (a shared workspace, a file). Each
// also in small letters, as the network proxy writes the hosts it refused (runner/egress.js).
export function allSecrets() {
  const list = listItems('secret').filter(x => x.name && x.pass).map(x => ({ name: x.name, value: x.pass }));
  return [...list, ...list.map(s => ({ name: s.name, value: s.value.toLowerCase() }))];
}
// Text with each value of those (list, allSecrets() when not given), and its base64 form, as [secret NAME].
export const hideSecrets = (text, list = allSecrets()) => maskSecrets(text, list);
// An environment that comes with Sleutel, as an option next to the default one: for working on the ARTEX project.
// It builds and tests the code; its network reaches only GitHub and the package registries.
export const ARTEX_ENV = () => ({ id: 'artex', name: 'ARTEX', image: 'dev', scope: 'shared', storage: 'disk', diskMb: 8192, net: 'limited', registries: true, hosts: [], memMb: 4096, cpus: 2, pids: 1024, idleMin: 120, workdir: '/workspace/artex',
  setup: `# Runs once, when the workspace of this environment is made. Safe to run again after a failure.
[ -d /workspace/artex/.git ] || git clone https://github.com/BaaRai/ARTEX /workspace/artex
cd /workspace/artex
go mod download
(cd web && npm ci --no-audit --no-fund)
# A PostgreSQL of its own for the tests, like the one in the project's CI.
if [ ! -f ~/pg/PG_VERSION ]; then
  rm -rf ~/pg && printf 'testpass\\n' > /tmp/pgpass
  initdb -D ~/pg -U artex --pwfile=/tmp/pgpass --auth-local=trust --auth-host=scram-sha-256 > /dev/null
  rm /tmp/pgpass
  pg_ctl -D ~/pg -o "-k /tmp -c listen_addresses=localhost" -l ~/pg.log -w start
  createdb -h /tmp -U artex artextest
  pg_ctl -D ~/pg -m fast -w stop
fi`,
  start: `# Runs every time the sandbox starts: the database for the tests.
pgrep -x postgres > /dev/null || rm -f ~/pg/postmaster.pid
pg_ctl -D ~/pg -o "-k /tmp -c listen_addresses=localhost" -l ~/pg.log -w start`,
  vars: { ARTEX_PG_DSN: 'postgres://artex:testpass@localhost:5432/artextest?sslmode=disable' },
  notes: `The ARTEX project (github.com/BaaRai/ARTEX: a Go module with a Next.js web UI in web/) is checked out in /workspace/artex, where your commands start, with its Go modules and npm packages already downloaded.
Go: go build ./... && go vet ./... ; formatting: gofmt -l . ; tests: env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy go test -p 1 ./... (always -p 1: the packages share one database; without the proxy variables, because some tests open connections of their own that must not go through the proxy of this sandbox). The tests use the PostgreSQL 16 that the start script runs on localhost:5432; ARTEX_PG_DSN is set.
Web UI, in web/: npx biome ci . ; npx tsc --noEmit ; npm run test:<name> (see package.json) ; npm run build:static. Shell scripts: shellcheck -S warning <files>.
A full build takes a few minutes and the full test run much longer: start them with the job helper and test one package at a time where you can (go test ./config).
This sandbox is for reading, building and testing the code. It reaches GitHub and the package registries and nothing else, and it is not for scanning or attacking anything.` });
// Environments that come with Sleutel are added once, so one that was deleted stays deleted. Not before the settings
// of this account have arrived from the server: adding to an older copy would overwrite the newer one there.
export function seedEnvs() {
  if (!SYNC.on() || !SYNC.fresh() || SYNC.paused()) return;
  const seeded = S.sandbox.seeded || {};
  if (seeded.artex) return;
  if (!Array.isArray(S.sandbox.envs)) S.sandbox.envs = [];
  if (!envById('artex')) S.sandbox.envs.push(ARTEX_ENV());
  S.sandbox.seeded = { ...seeded, artex: 1 }; saveSettings();
}
/* ---- making and changing environments ---- */
export const HOST_RULE = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}(:\d{1,5})?$/;
export const cleanHost = h => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
// The parts of an environment that travel: what "Copy as JSON" gives and "Import" takes. Not its id.
const ENV_KEYS = ['name', 'image', 'scope', 'storage', 'diskMb', 'net', 'registries', 'hosts', 'memMb', 'cpus', 'pids', 'idleMin', 'apt', 'pip', 'npm', 'workdir', 'setup', 'start', 'vars', 'approve', 'notes'];
export const exportEnv = e => ({ sleutel: 'environment', ...Object.fromEntries(ENV_KEYS.filter(k => e[k] != null && e[k] !== '' && !(Array.isArray(e[k]) && !e[k].length) && !(k === 'vars' && !Object.keys(e[k]).length)).map(k => [k, e[k]])) });
// When to ask before a command runs, from never to always. An environment from a file asks only when that is stricter
// than what the person chose for all environments: a file from someone else cannot switch the question off.
const RANK = { never: 0, risky: 1, always: 2 };
const stricter = v => Object.hasOwn(RANK, v) && RANK[v] > RANK[Object.hasOwn(RANK, S.sandbox.approve) ? S.sandbox.approve : 'never'];
// Reads what somebody pasted. Returns an environment to look at in the editor, where everything is checked again, or a sentence about what is wrong.
export function importEnv(text) {
  let j; try { j = JSON.parse(text); } catch { return 'This is not JSON. Paste what “Copy as JSON” gave, from the first { to the last }.'; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return 'This is not the description of an environment.';
  const str = k => typeof j[k] === 'string' ? j[k] : undefined, num = k => Number.isFinite(+j[k]) && j[k] !== '' && j[k] != null ? +j[k] : undefined, list = k => Array.isArray(j[k]) ? j[k].filter(x => typeof x === 'string').slice(0, 300) : [];
  const vars = j.vars && typeof j.vars === 'object' && !Array.isArray(j.vars) ? Object.fromEntries(Object.entries(j.vars).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)])) : {};
  const out = { name: str('name') || '', image: str('image') || 'base', scope: j.scope === 'shared' ? 'shared' : 'chat', storage: j.storage === 'disk' ? 'disk' : 'ram', net: ['none', 'limited', 'open'].includes(j.net) ? j.net : 'none', registries: !!j.registries, hosts: list('hosts'),
    memMb: num('memMb'), cpus: num('cpus'), pids: num('pids'), diskMb: num('diskMb'), idleMin: num('idleMin'), apt: list('apt'), pip: list('pip'), npm: list('npm'), workdir: str('workdir') || '', setup: str('setup') || '', start: str('start') || '', vars,
    approve: stricter(j.approve) ? j.approve : '', notes: str('notes') || '' };
  if (!out.name && !out.setup && !envPkgs(out) && !out.hosts.length && !out.notes) return 'This JSON does not describe an environment.';
  return out;
}
// A name that no other environment has: "Name", "Name 2", "Name 3" …
export function freeEnvName(name) {
  const taken = new Set(sbxEnvs().map(x => envName(x).toLowerCase())); let out = name.slice(0, 60);
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name.slice(0, 56)} ${n}`;
  return out;
}
// After the list of environments changed: keep it, and show it where it is on screen.
export function envsChanged() { saveSettings(); renderModes(); refreshPart('setSandbox'); }       // the box of sandbox/settings.js
// 'Use for new chats' (Settings › Computer) and 'Start new chats on …' (+ › Computer) set the environment new chats
// start in, and nothing else: the computer stays on or off, and the chat that is open keeps the computers it has. A
// chat that never ran a command and was never switched follows this choice, so the open one is pinned to the computers
// it has now (core/computers.js pinOf); + › Computer is where its computers change. el: what Undo gives the focus to.
export function useForNewChats(id, el) {
  const c = current(), pin = c && pinOf(c, chatComputers(c));
  if (pin) { Object.assign(c, pin); saveChats(); }
  saveSetting({ label: 'Environment for new chats', get: () => S.sandbox.env || '', set: v => { S.sandbox.env = v; renderModes(); }, el }, id);
  refreshPart('setSandbox');                                                                        // the box of sandbox/settings.js
  const own = c ? chatComputers(c) : [], keeps = c && !(own.length === 1 && own[0] === id) ? ' This chat keeps its own computers: change them in + › Computer.' : '';
  toast(`New chats use “${envName(envById(id))}”.${keeps}`);
}
