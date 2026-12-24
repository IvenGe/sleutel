// The run_command tool: what the model is told about the computer, asking the person first when they want that,
// running the command, and showing what came out.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { uiOf } from '../ui/steps.js';
import { renderList } from '../ui/sidebar.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { heldStep, maskCount, maskOn, maskState, maskText, NO_NAMES, readForNames, unmaskText } from '../features/mask.js';
import { bytesToB64, fileSig, runFiles } from '../features/python.js';
import { notifyWaiting } from '../features/notify.js';
import { allSecrets, envById, envGone, envName, envNet, envOfChat, envPkgs, hideSecrets, NET_TEXT, PKG_KINDS, runEnv, secretNames } from './envs.js';
import { sbxCall, sbxHas, sbxInfo, sbxLoad, sbxNew } from './api.js';
import { riskOf } from './risk.js';
export { FIT, fitRequest, mergeSaid, noteOf } from './fit.js';            // send.js makes a message that is too large fit with it

export const SANDBOX_MAX_ROUNDS = 30;
export const RUN_TOOL = { name: 'run_command', description: 'Run a bash command in your isolated Linux sandbox and get back stdout, stderr and the exit code. The sandbox keeps its files between commands (working folder /workspace).',
  parameters: { type: 'object', properties: { command: { type: 'string', description: 'The bash command or script to run.' }, timeout_seconds: { type: 'integer', description: 'Time limit, 1 to 90 seconds (default 60).' } }, required: ['command'] } };
/* ---- what the model is told ---- */
const SBX_BASE = 'Debian, bash, Python 3.12 with numpy/pandas/matplotlib/requests/openpyxl/python-docx/python-pptx, Node.js, git, curl, jq, sqlite3, pandoc, ImageMagick, build tools';
// prov: the service the hint goes to; left out, the one chosen for the chats (S.provider), as for the privacy mask.
export function sandboxHint(chat, prov) {
  const e = envOfChat(chat), info = sbxNew() ? sbxInfo : null, d = info ? info.defaults : {}, cap = info ? info.limits : {};
  const img = info ? info.images.find(i => i.key === ((e && e.image) || 'base')) : null;
  const net = envNet(e), shared = !!e && e.scope === 'shared', disk = shared || (!!e && e.storage === 'disk');
  const lim = (v, dflt, max) => Math.round(Math.min(+v || dflt, max || Infinity));
  const idle = lim(e && e.idleMin, d.idleMin || 60, cap.idleMin), mem = lim(e && e.memMb, d.memMb || 0, cap.memMb), room = disk ? lim(e.diskMb, d.diskMb || 2048, cap.diskMb) : 0;
  const reach = e ? [e.registries ? 'GitHub and the package registries of npm, PyPI, Go and Rust' : '', (e.hosts || []).slice(0, 40).join(', ')].filter(Boolean).join(', and ') : '';
  const extra = e && sbxHas('packages') ? PKG_KINDS.map(([k, t]) => Array.isArray(e[k]) && e[k].length ? `${t} packages ${e[k].join(', ')}` : '').filter(Boolean).join('; ').slice(0, 1500) : '';
  const dir = e && e.workdir && e.workdir !== '/workspace' && sbxHas('workdir') ? e.workdir : '';
  const keys = secretNames(e, sbxNew()).slice(0, 50);
  return '# Your sandbox computer\n' + [
    `You can run commands with the run_command tool in an isolated Linux sandbox ${shared ? `that all chats of the user in the environment “${envName(e)}” share, so files and programs from their other chats can be there too` : 'that belongs to this chat'}. ${img && img.hint ? img.hint : `It has ${SBX_BASE}.`}${extra ? ` This environment also has, already installed: ${extra}${e.npm && e.npm.length ? ' (the npm packages are commands)' : ''}.` : ''} You are a normal user without sudo, so install extra Python packages with pip install --user and npm packages with npm install -g.`,
    `- ${dir ? `Your commands start in ${dir}, or in /workspace as long as that folder does not exist` : 'Working folder: /workspace'}. Files the user attached are in /workspace/data. Save files the user should get in /workspace/out: they appear as downloads under your reply.`,
    net === 'open' ? '- It has internet access (public websites only).'
      : net === 'limited' ? `- Its network is limited to ${reach || 'the hosts the user listed'}, through a proxy that is already set up for curl, git, pip, npm and go (the HTTP_PROXY and HTTPS_PROXY variables). Every other host is refused with “Blocked by the network allowlist”. When you need a host that is refused, say which one, so the user can add it to this environment in Settings. A program or test that talks to servers it starts itself can trip over the proxy; run that one with “env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy COMMAND”.`
        : '- It has NO internet access.',
    info ? '- Each command may run at most 90 seconds. For anything that takes longer (builds, test runs, servers) use the job helper: “job start NAME COMMAND” runs it in the background, “job wait NAME [SECONDS]” waits and prints its new output (exit code 75 means it is still running), and there are “job log NAME”, “job list” and “job stop NAME”.'
      : '- Each command may run at most 90 seconds; start longer jobs in the background (nohup … &) and check on them with later commands.',
    disk ? `- ${shared ? `The workspace is kept on the server between chats: after ${idle} minutes without use the programs in it stop, the files stay.` : `The sandbox and its files are deleted after ${idle} minutes without use.`} /workspace and the home folder may hold ${room} MB together; going over that stops everything that runs in the sandbox.`
      : `- The sandbox is deleted after ${idle} minutes without use, with its files, which live in its memory${mem ? ` (/workspace can hold about ${Math.floor(mem / 2)} MB, the home folder ${Math.floor(mem / 4)} MB)` : ''}.`,
    mem ? `- It has ${mem} MB of memory; a program that needs more is killed (exit code 137).` : '',
    '- It cannot see the user\'s own computer or the server.',
    e && (e.setup || e.start) ? `- The user's own scripts prepare this environment: ${[e.setup ? 'a setup script ran when the workspace was made' : '', e.start ? 'a start script runs every time the sandbox starts' : ''].filter(Boolean).join(', and ')}.` : '',
    keys.length ? `- These variables hold keys or passwords the user gave this environment: ${keys.join(', ')}. Use them by name (as $${keys[0]}); what you see of their values is hidden as [secret NAME], so do not try to print them.` : '',
    // Under the mask its commands run with the placeholders (commandOf), on files that hold them too (maskedFiles): the
    // model works with them, and asks for the mask to go off when a task cannot do without a real value. Only a text
    // file it leaves comes back with the real values (realFile), so it is told which files keep the placeholders. The
    // files in /workspace/data go again in place of the copies there when the mask goes on or off (maskedFiles), so
    // what it changes in them is lost then. The line writes no placeholder, so masking it changes nothing. Without prov
    // (chat/send.js does not pass it yet) the chat's chosen model counts: a chat answered by the local model on this
    // device runs its commands with the real values, and is not told otherwise.
    maskOn(chat, prov === undefined ? S.provider : prov) ? '- The privacy mask is on: commands run exactly as you write them, placeholders included, and the files in /workspace/data hold placeholders where the user\'s files hold private values. Work with the placeholders. A text file you save in /workspace/out reaches the user with the real values; any other file (Excel, Word, PDF, a picture, an archive) keeps the placeholders. If a task needs a real value, or such a file, tell the user to turn the privacy mask off. The files in /workspace/data are put there again when the privacy mask is turned on or off, so do not change them in place: save changed copies in /workspace or /workspace/out.' : '',
    e && e.notes ? `- About this environment, from the user:\n${e.notes}` : '',
    '- Use it when running code, checking something, converting files or doing calculations gives a better answer than guessing. Look at the output and fix errors yourself before answering. In your answer, explain the result; don\'t paste long raw output.',
  ].filter(Boolean).join('\n');
}
const sbxAllow = new WeakSet();     // replies in which the user chose "Run all"
// Where a command runs, in the words of the environment list: its name, what it may reach, and whether the workspace
// is shared. Those decide what a command can do, so the question says them.
const runsIn = e => `Runs in “${envName(e)}”: ${NET_TEXT[envNet(e)]} · `
  + (e && e.scope === 'shared' ? 'one workspace for all chats.' : 'a sandbox for this chat.');
// The environment a question is about, as the settings hold it now: they come back from the server as objects of their
// own after every change that went up, so the object kept with the step is found again by its id.
const envNow = e => e && (envById(e.id) || e);
// An environment deleted while its question waits is not made again for this command: the line says so, and Run refuses.
const whereNow = e => e && !envById(e.id) ? `“${envName(e)}” was deleted, so this command cannot run there.` : runsIn(envNow(e));
// The question under a command that waits. Its line names the environment the command was asked for, which sandboxTool
// keeps with the step in memory (uiOf(st).env, never stored): Run sends the command there, also when another one is
// picked for the chat while the question waits. What that environment reaches can still change meanwhile (Settings turns
// the internet of the default sandbox on, an environment is edited), so an answer reads the line again first: when it
// no longer says what Run would do, it says it anew, and the person answers again.
export function sandboxAskEl(st) {
  const u = uiOf(st), w = el('div', 'cmd-ask'), why = el('span');
  why.textContent = st.ask === true ? 'Sleutel asks before it runs a command.' : `Sleutel asks first, because this command ${st.ask}.`;
  w.appendChild(why);
  const where = u.where = 'env' in u ? w.appendChild(el('p', 'sbx-context')) : null, now = () => whereNow(u.env);
  if (where) where.textContent = now();
  // The question shows the command with the real values, and Run sends it with the placeholders (commandOf): the person
  // approves what runs, so the question says so (a curl to a website gets the placeholder, not the address shown).
  if (u.placeholders) w.appendChild(el('p', 'sbx-context')).textContent = 'It runs with placeholders for private values (privacy mask), not with the real values shown here.';
  const go = v => () => {
    if (!u.answer) return;
    if (where && v !== 'skip' && where.textContent !== now()) { where.textContent = now(); toast('Where this command runs has changed. Check it, then choose again.'); return; }
    u.answer(v);
  };
  // Settings › Computer at the choice of when to ask (#sbxApprove of sandbox/settings.js, named here by its id: that
  // module imports this one). Settings draws the thread again while it is open (it fetches what changed on the server),
  // so this button is gone when Settings closes: the question drawn last says what Settings changed and takes the focus
  // back itself, as long as it still waits.
  const how = u.how = pbtn('When to ask…', () => {
    openSettingsAt('sbxApprove');
    $('settings').addEventListener('close', () => {
      if (!u.answer) return;
      if (u.where) u.where.textContent = whereNow(u.env);
      if (u.how.isConnected && !document.querySelector('dialog[open]')) u.how.focus();
    }, { once: true });
  }, 'btn-link');
  w.append(pbtn('Run', go('run'), 'btn btn-primary'), pbtn('Skip', go('skip')), pbtn('Run all in this reply', go('all')), how);
  keepFocus(w, u);
  return w;
}
// The thread is drawn anew for every change of the reply and for news from the server, and the question with it. A
// question that had the focus keeps it, on the same button, so that a keyboard user stays at Run and Skip: the question
// remembers its button while the focus is on it (u.focus), forgets it when the focus goes to something else, and its new
// drawing takes the focus once the old one is gone, unless something else has it by then.
function keepFocus(w, u) {
  const buttons = () => [...w.querySelectorAll('button')];
  w.addEventListener('focusin', e => { u.focus = buttons().indexOf(e.target); });
  w.addEventListener('focusout', e => {
    if (e.relatedTarget) { if (!w.contains(e.relatedTarget)) u.focus = -1; return; }
    // No new focus: a click on something that takes none (forget), this drawing taken out of the page (keep), or the
    // window left (keep: the focus stays on the button meanwhile).
    queueMicrotask(() => { if (w.isConnected && !w.contains(document.activeElement)) u.focus = -1; });
  });
  if (u.focus >= 0) queueMicrotask(() => {
    const a = document.activeElement, b = buttons()[u.focus];
    if (b && w.isConnected && (!a || a === document.body)) b.focus({ preventScroll: true });
  });
}
/* ---- running a command ---- */
export const sbxState = new Map();         // chat + environment -> { gen, up, sigs: the attachments that are in that sandbox, at }
// What one request takes of the attached files, and the command of a request that only puts files in.
const FILES_PER = 30, FILES_MAX = 20e6, FILES_ONLY = ': putting the attached files in /workspace/data';
const clipText = (t, max = 16000) => t.length <= max ? t : t.slice(0, Math.floor(max * 0.55)) + `\n… [${t.length - max} characters left out] …\n` + t.slice(-Math.floor(max * 0.4));
const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
export const sbxPause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(aborted());
  const t = setTimeout(resolve, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(aborted()); }, { once: true });
});
// The command as it runs (run) and as the step shows it (shown). This is the one place that decides whether the real
// values go into it (the computer a command names will be looked up next to it). Under the privacy mask it runs as the
// service wrote it, placeholders and all: whatever it prints, in whatever form (base64, rev, a hash), then holds no
// private value the service did not get as a placeholder. Without the mask a placeholder from an earlier turn gets its
// real value, as the person would have written it. The step shows the real values either way.
function commandOf(chat, prov, asked) {
  const wrote = String(asked || ''), shown = unmaskText(chat, wrote);
  return { run: maskOn(chat, prov) ? wrote : shown, shown };
}
const WITH_PLACEHOLDERS = 'Ran with placeholders for private values (privacy mask). Turn the mask off for a command that needs the real values.';
export async function sandboxTool(chat, prov, c, signal, queue, msg) {
  const st = c.st || {}; st.done = false;
  if (c.name !== RUN_TOOL.name) { st.error = 'Unknown tool'; st.done = true; return `Unknown tool: ${c.name}`; }
  const { run: command, shown: asShown } = commandOf(chat, prov, c.input.command); st.command = asShown; queue();
  if (!command.trim()) { st.error = 'Empty command'; st.done = true; return 'The command was empty.'; }
  let e = envOfChat(chat);
  if (typeof chat.envId !== 'string') chat.envId = e ? e.id : '';        // a chat stays in the environment it started in
  // Never fall back to the default sandbox without saying so: it may reach more than the environment did.
  const refuse = (short, long) => { Object.assign(st, { error: short, done: true }); queue(); return `The command was not run: ${long}`; };
  if (envGone(chat)) return refuse('The environment of this chat no longer exists', 'the sandbox environment this chat was using no longer exists in the user\'s settings. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).');
  if (e && !sbxNew()) await sbxLoad(true);
  if (e && !sbxNew()) return refuse(sbxInfo ? 'This environment needs a newer Sleutel server' : 'The server could not be reached to check the environment',
    sbxInfo ? `the environment “${envName(e)}” of this chat needs a newer Sleutel server, which only knows the default environment. Tell the user that install.sh has to be run on the server again.` : 'the Sleutel server could not be reached to check the environment of this chat. Try again in a moment.');
  if (e && envPkgs(e) && !sbxHas('packages')) await sbxLoad(true);
  if (e && envPkgs(e) && !sbxHas('packages')) return refuse('This server cannot install the extra packages of this environment',
    `the environment “${envName(e)}” of this chat lists extra packages, and this Sleutel server cannot install those: it is an older version, or it was turned off there. Tell the user: they can run install.sh on the server again, or take the extra packages out of the environment in Settings › Computer.`);
  const mode = (e && e.approve) || S.sandbox.approve || 'never', why = mode === 'always' ? true : mode === 'risky' ? riskOf(command, e) : '';
  if (why && !sbxAllow.has(msg)) {
    // The step keeps the environment the question is about, where Run sends the command. While the question waits, the
    // chat is marked in the list at the side, so that it is found from any other chat. Run, Skip, Run all, Stop and every
    // other end of the reply take the mark away again.
    // In memory only, as the environment: whether what Run sends holds placeholders where the question shows real values.
    uiOf(st).placeholders = command !== asShown;
    st.ask = why; uiOf(st).env = e || null; app.waiting.add(chat.id); queue(); renderList();
    notifyWaiting(chat.id);            // a notification, when the person allowed those and Sleutel is in the background
    let answer;
    try {
      answer = await new Promise((resolve, reject) => { uiOf(st).answer = resolve; if (signal.aborted) reject(aborted()); else signal.addEventListener('abort', () => reject(aborted()), { once: true }); });
    } finally { delete st.ask; uiOf(st).answer = null; app.waiting.delete(chat.id); renderList(); }
    if (answer === 'all') sbxAllow.add(msg);
    if (answer === 'skip') { Object.assign(st, { skipped: true, done: true }); queue(); return 'The user looked at this command and chose not to run it. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.'; }
    if (e && !envById(e.id)) return refuse('The environment of this chat no longer exists', 'the sandbox environment of this chat was deleted while the command waited for the user\'s OK. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).');
    e = envNow(e);                     // as the settings hold it now, which is what the line said when Run was chosen
    queue();
  }
  // The environment as the server gets it, with the sandbox secrets given to it: only the default environment can have
  // none, and it gets them only from a server that knows environments (asked again when that is not known yet).
  if (!e && secretNames(null, true).length && !sbxNew()) await sbxLoad(true);
  const spec = runEnv(e, sbxNew());
  if (spec.error) return refuse(spec.error, spec.long);
  // Every answer hides each sandbox secret before the screen or the model gets any of it (hideRun), also the ones of other
  // environments: a shared workspace or a file can hold those.
  const secrets = allSecrets(), hide = res => hideRun(res, secrets);
  // Attached files go along once; the server says when the sandbox they went to is gone, and then they go again. What
  // does not go along is said to the model once for every change of what that is (fileNotes below). A file is known by
  // its signature (features/python.js fileSig), and only the files that go are read. Under the privacy mask they go as
  // the service sees them (maskedFiles), which the try below makes of them before anything goes.
  const key = chat.id + '|' + (e ? e.id : ''), masking = maskOn(chat, prov), sig = f => f.sig;
  let all = masking ? [] : runFiles(chat);
  const known = sbxState.get(key) || { gen: '', up: '', sigs: new Set(), at: 0, told: '' };
  if (!known.gen && Date.now() - known.at > 50 * 60000) known.sigs.clear();   // an older server does not say which sandbox this is
  const before = { gen: known.gen, up: known.up }, t0 = Date.now();
  // A request takes at most FILES_PER files and FILES_MAX bytes of them (api/lib/sandbox.js, runner/lib/files.js). What
  // does not fit with the command goes first, in requests that run nothing (FILES_ONLY) but put the files in, until the
  // rest fits. A file larger than FILES_MAX never goes, and the model is told (fileNotes). stuck: the server could not
  // put the files of such a request in; the next ones then go with the command, whose answer says why.
  // Under the mask a file can be too large only once masked (a short name repeated often: maskedFiles marks it grew),
  // which the person cannot help by sending a smaller file: those are named apart (grown), by the name they gave it.
  const oversize = () => { const big = all.filter(f => !known.sigs.has(f.sig) && f.size > FILES_MAX), name = f => f.own || f.name;
    return [big.filter(f => !f.grew).map(name), big.filter(f => f.grew).map(name)]; };
  let [tooBig, grown] = masking ? [[], []] : oversize(), stuck = false;
  // A file kept on the Sleutel server comes with load() (features/python.js runFiles): its bytes are fetched for the
  // request it goes in, and the request waits for them. One that could not be fetched stays out of this command, and the
  // model is told (fileNotes).
  const unfetched = new Map();
  const fetching = on => { if (on) st.wait = 'Fetching the attached files from the Sleutel server.'; else delete st.wait; queue(); };
  const nextBatch = () => {
    const send = []; let total = 0;
    for (const f of all) {
      if (known.sigs.has(f.sig) || f.size > FILES_MAX || unfetched.has(f.sig)) continue;
      if (send.length === FILES_PER || total + f.size > FILES_MAX) return { send, more: !stuck };
      total += f.size; send.push(f);
    }
    return { send, more: false };
  };
  // inFlight: a request is on its way that can start the command. One sent while the extra packages are installed, with
  // the files left out (gen 'none'), cannot: the server answers it before anything runs (runner/lib/run.js). Nor can one
  // that only puts files in. Any other can, also one that waits there for the setup or for another command of the
  // sandbox, as the command then starts within it: a Stop may come before that or while it runs.
  let r, inFlight = false;
  try {
    if (masking) { all = await maskedFiles(chat, runFiles(chat, true), signal, unfetched, fetching); [tooBig, grown] = oversize(); }
    for (let again = 0, building = false; ; ) {
      // While the server installs the extra packages there is no sandbox yet, so the files wait: the request says
      // it left files out, and the server asks for them as soon as there is a sandbox to put them in.
      const { send: picked, more } = building ? { send: [], more: false } : nextBatch();
      const send = [], files = [], was = st.wait, fetching = picked.some(f => f.load);
      if (fetching) { st.wait = 'Fetching the attached files from the Sleutel server.'; queue(); }
      for (const f of picked) {
        try { files.push({ name: f.name, b64: bytesToB64(f.load ? await f.load(signal) : f.bytes) }); send.push(f); }
        catch (err) { if (err.name === 'AbortError' || signal.aborted) throw err; unfetched.set(f.sig, f.name); }
      }
      if (fetching) { if (was === undefined) delete st.wait; else st.wait = was; queue(); }
      inFlight = !(building && all.length) && !more;
      r = hide(await sbxCall('run', { session: chat.id, command: more ? FILES_ONLY : command, timeout: more ? 30 : Math.min(90, Math.max(1, +c.input.timeout_seconds || 60)), internet: !!S.sandbox.internet, ...spec,
        files, ...(building && all.length ? { gen: 'none', has: 1 } : known.gen && known.sigs.size ? { gen: known.gen, has: known.sigs.size } : {}) }, signal));
      inFlight = false;
      if (r.resend) { if (again++ >= 2) throw new Error('the sandbox was replaced while the command was on its way; try again'); known.gen = r.gen || ''; known.sigs.clear(); building = false; continue; }
      building = r.step === 'image' && r.setup === 'running';
      // 'queue': another command of this sandbox was still running, so nothing of this request reached the sandbox.
      // filesIn false: the files could not be put in /workspace/data, so they go along again with the next command.
      if (r.step !== 'image' && r.step !== 'queue') {
        // A file that went takes the place of the one of its name there: under the mask its masked copy that of the file
        // as it was sent before, and the file as it is that of the masked copy once the mask is off. The one it replaced
        // is forgotten, so that it goes again when it is wanted.
        if (r.filesIn !== false) send.forEach(f => { for (const s of known.sigs) if (s !== f.sig && s.startsWith(f.name + ':')) known.sigs.delete(s); known.sigs.add(f.sig); });
        else if (more) stuck = true;
        Object.assign(known, { gen: r.gen || '', up: r.up || '', at: Date.now() }); sbxState.set(key, known);
      }
      // Files in, nothing run: on to the next ones, and then the command.
      if (more && !r.setup && r.step !== 'queue') { st.wait = 'Putting the attached files in the sandbox.'; queue(); continue; }
      if (r.setup !== 'running' && r.setup !== 'ready') break;
      // The environment is still being prepared: the command has not run yet. Show how far that is and ask again.
      st.wait = r.setup !== 'running' ? 'Setup finished.' : r.step === 'queue' ? 'Another command is still running in this sandbox. This one runs when it is done.'
        : `${building ? 'The extra packages' : 'The setup'} of ${e ? '“' + envName(e) + '”' : 'this environment'} ${building ? 'are being installed on the server' : 'is running'}. The end of the log:\n${String(r.log || '').trim().slice(-1500) || '(nothing yet)'}`; queue();
      if (Date.now() - t0 > 45 * 60000) throw new Error('the setup of this environment is taking too long');
      if (r.setup === 'running') await sbxPause(building ? 2500 : 1500, signal);
    }
  } catch (err) {
    // Stopped while a request that can start the command was on its way: it may have run in part, and its step says so
    // (ui/steps.js). Stopped before (a question, a pause between two requests, a request while the extra packages are
    // installed): it never ran, as the server does not start a command whose request was given up.
    if (err.name === 'AbortError') { delete st.wait; if (inFlight) st.stopped = true; throw err; }
    delete st.wait; st.error = 'The sandbox could not run it: ' + err.message; st.done = true; queue();
    return `The sandbox could not run the command: ${err.message}`;
  }
  delete st.wait;
  if (r.box) msg.sandboxBox = r.box;
  // Under the privacy mask, what goes back to the service is read for names by the local model first, as a message is
  // (features/mask.js readForNames): a command can print what is in a file the mask held back. While it reads, a step
  // says so; after, what it masked and what it could not read. Without that reading the step of the command says the latter.
  const masked = async t => {
    if (!maskOn(chat, prov)) return t;
    let rs = null;
    const say = what => { if (!rs) msg.steps.push(rs = { t: 'route', label: 'Masking private values', reason: '' }); rs.reason = what; queue(); };
    let note;
    try { note = await readForNames(chat, signal, { texts: [t], keep: false, say, reading: 'your local model looks for names in what the command printed' }); }
    catch (e) { if (!rs) say(''); heldStep(rs, e); queue(); throw e; }
    // That no local model looks for names, the step about the mask of the turn says once: not each command again.
    if (note === NO_NAMES) note = '';
    const before = maskCount(chat), out = maskText(chat, t), more = maskCount(chat) - before;
    if (rs) { Object.assign(rs, { label: 'Looked for names in what the command printed', reason: [more ? `${more} new` : '', note].filter(Boolean).join(', '), done: true }); queue(); }
    else if (note) { st.note = [st.note, `Privacy mask: ${note}`].filter(Boolean).join(' · '); queue(); }
    return out;
  };
  const blocked = [...new Set((Array.isArray(r.blocked) ? r.blocked : []).map(h => String(h).replace(/:(443|80)$/, '')))].slice(0, 20);
  const blockedNote = blocked.length ? 'Refused by the network list: ' + blocked.join(', ') : '';
  if (r.setup === 'failed' && r.step === 'image') {
    // The server tries a list again after an hour, or after two minutes when it only had no room for it: its log then
    // ends with what it said about that (runner/lib/software.js).
    const noRoom = /(^|\n)== (The server keeps at most|The disk of the server is nearly full)/.test(String(r.log || ''));
    Object.assign(st, { error: 'The extra packages of this environment could not be installed', output: clipText(String(r.log || '').trim(), 8000), done: true }); queue();
    return masked(`The command was not run, because the extra packages of this sandbox environment could not be installed on the server.\n--- end of the install log ---\n${clipText(String(r.log || ''), 6000)}\nNo command can run in this environment until that is solved, so do not try again. ${noRoom
      ? 'Tell the user what the log says: the server had no room for them, so the list itself may be fine. The server tries again with the first command that comes two minutes or more after this one.'
      : 'Tell the user what the log says went wrong; they can correct the list of extra packages of the environment in Settings › Computer, and a corrected list is installed with the next command. The server tries the same list again only after an hour.'}`);
  }
  if (r.setup === 'failed') {
    Object.assign(st, { error: `The setup script of this environment stopped with exit code ${r.code}`, output: clipText(String(r.log || '').trim(), 8000), note: blockedNote, done: true }); queue();
    return masked(`The command was not run, because the setup script of this sandbox environment failed with exit code ${r.code}.\n--- end of the setup log ---\n${clipText(String(r.log || ''), 6000)}${blocked.length ? `\n--- hosts that the network list of this environment refused ---\n${blocked.join('\n')}` : ''}\nThe sandbox itself works and your next commands will run, so you can look at what went wrong. The user can change the setup script or the network list of the environment in Settings › Computer, and restart the sandbox there to run the setup again.`);
  }
  const d = r.disk || null, killed = d ? d.killed : '', notes = [];
  if (before.gen && r.gen && before.gen !== r.gen) notes.push(`Note: this is a fresh sandbox. Files and programs from your earlier commands are gone${e && e.setup ? '; the setup script of the environment ran again' : ''}.`);
  // Only a workspace on disk keeps its files when its sandbox stops: one in memory comes back as a fresh sandbox (above).
  else if (before.up && r.up && before.up !== r.up) notes.push(`Note: the sandbox had stopped since your last command, and was started again: a restart of the server stops it, and so does a command that stops every process in it. Its files are kept, but programs and jobs that were running are gone${e && e.start ? '; the start script ran again' : ''}.`);
  if (killed) notes.push(`Note: the sandbox was stopped, with everything running in it, because ${killed === 'server' ? 'the disk of the server is nearly full' : `its workspace went over the disk limit of ${d.quotaMb} MB`}. The files are kept (${d.usedMb} MB now). Remove what is not needed before you write more.`);
  else if (d && d.quotaMb && d.usedMb > d.quotaMb) notes.push(`Note: the workspace holds ${d.usedMb} MB, more than its limit of ${d.quotaMb} MB. Remove files first: anything that makes it grow further is stopped.`);
  else if (d && d.quotaMb && d.usedMb > d.quotaMb * 0.85) notes.push(`Note: the workspace holds ${d.usedMb} of the ${d.quotaMb} MB it may use.`);
  if (r.swept) notes.push(`Note: the sandbox had run out of processes, so everything that was running in it was stopped${e && e.start ? ' and the start script ran again' : ''}.`);
  // A command that did not stop when its time was up is killed too (timedOut then says so): that is not about memory.
  if (r.exit === 137 && !killed && !r.timedOut) notes.push('Note: exit code 137 means the program was killed, usually because it needed more memory than this sandbox has.');
  if (blocked.length) notes.push(`Note: the network list of this environment refused: ${blocked.join(', ')}. If one of these is needed, tell the user which, so they can add it to the environment in Settings › Computer.`);
  const said = (Array.isArray(r.notes) ? r.notes : []).map(n => String(n).slice(0, 500));        // what the server says went otherwise than asked
  said.forEach(n => notes.push('Note: ' + n));
  const about = fileNotes(all, known, sig, tooBig, [...unfetched.values()], grown);
  about.forEach(([toModel]) => notes.push(toModel));
  // The step shows what the command printed with the real values: under the mask it printed the placeholders it ran
  // with. A placeholder can stand for a sandbox secret that was written in the chat, so the secrets are hidden again.
  const shown = hideSecrets(unmaskText(chat, [r.stdout, r.stderr].filter(Boolean).join(r.stdout && r.stderr ? '\n' : '')), secrets);
  Object.assign(st, { output: clipText(shown, 8000), exit: r.exit, timedOut: r.timedOut, ms: r.ms, done: true,
    note: [command !== asShown ? WITH_PLACEHOLDERS : '', killed ? `Stopped: ${killed === 'server' ? 'the disk of the server is nearly full' : `the workspace went over its limit of ${d.quotaMb} MB`}` : '', blockedNote, r.swept ? 'The sandbox was out of processes and was cleaned out' : '', ...said, ...about.map(([, shown]) => shown)].filter(Boolean).join(' · ') });
  if (Array.isArray(r.files)) msg.sandboxFiles = r.files.slice(0, 30);
  queue();
  return masked(`${notes.length ? notes.join('\n') + '\n' : ''}exit code: ${r.exit}${r.timedOut ? ' (stopped because it took too long)' : ''}\n--- stdout ---\n${clipText(r.stdout || '')}\n--- stderr ---\n${clipText(r.stderr || '', 8000)}${r.cut ? '\n[output was cut off]' : ''}${r.files && r.files.length ? `\n--- files in /workspace/out ---\n${r.files.map(f => `${f.path} (${f.size} bytes)`).join('\n')}` : ''}`);
}
// What the server answered to a command, with each sandbox secret (list: allSecrets()) hidden wherever a command can
// put one: what it printed, the logs of the scripts, the notes of the server, the hosts the network list refused and the
// names of the files it left in /workspace/out. Such a file is kept with its name as shown and hidden: true, and its
// real path stays in the memory of this page only (realPath), so that it can be downloaded while the page is open.
const realPath = new WeakMap();
export function hideRun(r, list) {
  const hide = t => hideSecrets(String(t), list);
  for (const k of ['stdout', 'stderr', 'log']) if (typeof r[k] === 'string') r[k] = hide(r[k]);
  for (const k of ['notes', 'blocked']) if (Array.isArray(r[k])) r[k] = r[k].map(hide);
  if (Array.isArray(r.files)) r.files = r.files.map(f => {
    const real = String((f && f.path) || ''), shown = { ...f, path: hide(real) };
    if (shown.path !== real) { shown.hidden = true; realPath.set(shown, real); }
    return shown;
  });
  return r;
}
/* ---- the files under the privacy mask ---- */
// The name a file gets in /workspace/data, by the sandbox's rule for names (runner/lib/files.js safeName): the page
// knows it, so it can tell the model, and ⟦NAME-1⟧ becomes _NAME-1_ there.
const inSandbox = n => { const s = String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120); return /^\.*$/.test(s) ? 'file' : s; };
// Another name for a file whose masked name an earlier one has (two names that differ only in case mask alike, and one
// would overwrite the other there): "a (2).txt", within the sandbox's 120 characters.
const another = (n, i) => { const dot = n.lastIndexOf('.'), ext = dot > 0 && n.length - dot <= 20 ? n.slice(dot) : '', tag = ` (${i})`;
  return (ext ? n.slice(0, dot) : n).slice(0, 120 - ext.length - tag.length) + tag + ext; };
// A file's name masked, with its extension kept where a value took it in: the e-mail pattern reads the .txt of
// "mail jan@voorbeeld.be.txt" as part of the address, and tools that go by the extension (pandoc, a glob of *.csv) would
// then miss the file. The name is masked without its extension only when that still hides the value that took it in
// (it ends in a placeholder) and the extension itself holds nothing to mask; else it is masked whole, as before
// ("mail jan@voorbeeld.be" without its .be is no address, and would go as it is).
function maskedName(chat, own) {
  const whole = maskText(chat, own), dot = own.lastIndexOf('.'), ext = dot > 0 ? own.slice(dot) : '';
  if (!/^\.[\p{L}\p{N}]{1,8}$/u.test(ext) || whole.endsWith(ext)) return whole;
  const stem = maskText(chat, own.slice(0, dot));
  return stem.endsWith('⟧') && maskText(chat, ext) === ext ? stem + ext : whole;
}
// The files of a chat (features/python.js runFiles under the mask, which gives text alone) as they go to the sandbox
// under the privacy mask: as the service sees them, with their texts and names masked, so that whatever a command
// prints of them holds no private value the service did not get as a placeholder. One whose masked text and name are
// its own goes as it is, with its own signature: once there, it is not sent again. Any other gets the signature of
// what goes, so a file masked anew, once the mask has learnt a name, goes again and replaces the copy there, and so
// does a text file that went before the mask was on and keeps its name. One the mask gives another name is listed in
// renamed, with its own signature, by which fileNotes tells a copy from before the mask that stays under its old name.
// A text that only masked is larger than the sandbox takes is marked grew, so that fileNotes says why it stays out.
// The name is masked as the file was attached (raw, where runFiles gives it), before the sandbox's rule takes letters
// such as ë out of it: a name the mask knows would no longer be found in what that leaves.
// A file that is no text after all (a later kind of file) is held back, as the mask holds such files back from the
// service. A file kept on the Sleutel server is fetched to be masked (fetching says so meanwhile); one that could not
// be fetched goes in lost. Masking every file for every command takes long in a large chat, so what a file was masked
// to is kept per chat, by its signature, for as long as the mask's state is the same (features/mask.js maskState).
const MASKED = new WeakMap();        // chat -> Map(f.sig -> { at, own, name, same, bytes, sig, sigFor } or { bad, size })
async function maskedFiles(chat, files, signal, lost, fetching) {
  const memo = MASKED.get(chat) || new Map(), out = [], held = [...(files.held || [])], renamed = [], used = new Set();
  MASKED.set(chat, memo);
  let state = maskState(chat);       // masking a file can add to the map, and so change it
  for (const f of files) {
    let m = memo.get(f.sig);
    if (!m || (!m.bad && m.at !== state)) {
      let raw;
      try { if (f.load) fetching(true); raw = f.load ? await f.load(signal) : f.bytes; }
      catch (err) { if (err.name === 'AbortError' || signal.aborted) throw err; lost.set(f.sig, f.name); continue; }
      finally { if (f.load) fetching(false); }
      let text = null;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch { /* no text: held back below */ }
      if (text === null) m = { bad: true, size: raw.length };
      else {
        const own = typeof f.raw === 'string' && f.raw ? f.raw : f.name, masked = maskText(chat, text), name = inSandbox(maskedName(chat, own));
        const same = masked === text && name === f.name;
        m = { at: state = maskState(chat), own, name, same, bytes: same ? null : new TextEncoder().encode(masked) };
      }
      memo.set(f.sig, m);
    }
    if (m.bad) { held.push({ name: f.name, size: m.size, sig: f.sig }); continue; }
    let name = m.name;
    for (let i = 2; used.has(name); i++) name = another(m.name, i);
    used.add(name);
    if (m.same && name === f.name) { out.push(f); continue; }
    if (name !== f.name) renamed.push({ name: m.own, as: name, sig: f.sig });
    if (m.sigFor !== name) Object.assign(m, { sigFor: name, sig: m.bytes ? fileSig(name, m.bytes.length, m.bytes) : `${name}:as:${f.sig}` });
    const bytes = m.bytes;
    const grew = !!bytes && bytes.length > FILES_MAX && f.size <= FILES_MAX;
    out.push(bytes ? { name, size: bytes.length, sig: m.sig, bytes, own: m.own, ...(grew ? { grew } : {}) } : { name, size: f.size, sig: m.sig, own: m.own, ...(f.load ? { load: f.load } : {}), get bytes() { return f.bytes; } });
  }
  const now = new Set(files.map(f => f.sig));
  for (const k of memo.keys()) if (!now.has(k)) memo.delete(k);          // a file that left the chat
  return Object.assign(out, { missing: files.missing || [], held, asText: files.asText || [], renamed });
}
// What did not go along with the commands of a chat (features/python.js runFiles), as [what the model is told, what the
// step says], each said once for every change of it: files whose contents this browser does not have, and under the
// privacy mask the files it keeps out, those that went to the sandbox before it was on (also a text file the mask
// gives another name, whose copy from before stays under its own), the PDFs that are there as their text only, the
// files the mask gives another name there, and those too large only once masked (grown). known: what the page knows
// of the sandbox of the chat (its files by sig), and what it said last.
function fileNotes(all, known, sig, big = [], lost = [], grown = []) {
  const one = a => a.length === 1, list = a => a.join(', '), is = a => one(a) ? 'is' : 'are', it = a => one(a) ? 'it' : 'them';
  const held = all.held || [], renamed = all.renamed || [], out = held.filter(f => !known.sigs.has(sig(f))).map(f => f.name);
  const stays = [...held.filter(f => known.sigs.has(sig(f))), ...renamed.filter(f => known.sigs.has(f.sig))].map(f => f.name);
  const as = renamed.map(f => [f.name, f.as]);
  const text = all.asText || [], missing = all.missing || [], told = JSON.stringify([missing, out, stays, text, big, lost, as, grown]);
  if (told === known.told) return [];
  known.told = told;
  return [
    missing.length && [`Note: this browser no longer has the contents of ${list(missing)}, so ${one(missing) ? 'it' : 'they'} did not come along to /workspace/data. If you need ${it(missing)} and ${one(missing) ? 'it is' : 'they are'} not there from before, ask the user to attach ${it(missing)} again.`,
      `Not sent along, as this browser no longer has ${one(missing) ? 'the file' : 'the files'}: ${list(missing)}`],
    out.length && [`Note: ${list(out)} ${is(out)} kept out of /workspace/data because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.`,
      `Not in the sandbox because of the privacy mask: ${list(out)}`],
    stays.length && [`Note: ${list(stays)} went to /workspace/data before the privacy mask was turned on, and ${is(stays)} still there. Leave ${it(stays)} alone while the mask is on: it cannot mask what is in ${it(stays)}.`,
      `In the sandbox from before the privacy mask: ${list(stays)}`],
    big.length && [`Note: ${list(big)} ${is(big)} larger than ${FILES_MAX / 1e6} MB, more than the sandbox takes, so ${one(big) ? 'it' : 'they'} did not come along to /workspace/data. Ask the user for a smaller file, or for it in parts.`,
      `Too large for the sandbox (over ${FILES_MAX / 1e6} MB): ${list(big)}`],
    grown.length && [`Note: ${list(grown)} ${is(grown)} too large for the sandbox once ${one(grown) ? 'its' : 'their'} private values are replaced by placeholders, so ${one(grown) ? 'it' : 'they'} did not come along to /workspace/data.`,
      `Too large for the sandbox once masked: ${list(grown)}`],
    text.length && [`Note: because of the privacy mask, ${list(text)} ${is(text)} in /workspace/data only as the text read from ${it(text)}: ${list(text.map(n => n + '.txt'))}.`,
      `Only as text, because of the privacy mask: ${list(text)}`],
    // The model gets this masked, as all it is told: the name it knows the file by is the placeholder.
    as.length && [`Note: because of the privacy mask, ${list(as.map(([n, a]) => `${n} is in /workspace/data as ${a}`))}.`,
      as.map(([n, a]) => `In the sandbox as ${a}: ${n}`).join(' · ')],
    lost.length && [`Note: ${list(lost)} could not be fetched from the Sleutel server, where ${one(lost) ? 'it is' : 'they are'} kept, so ${one(lost) ? 'it' : 'they'} did not come along to /workspace/data. If you need ${it(lost)}, try again in a moment, or ask the user to attach ${it(lost)} again.`,
      `Not sent along, as ${one(lost) ? 'it' : 'they'} could not be fetched from the Sleutel server: ${list(lost)}`],
  ].filter(Boolean);
}
// A name a command gave a file, as this device shows it. Under the privacy mask a command writes the placeholders it ran
// with, as the service writes them (⟦NAME-1⟧) or as the sandbox's rule for names made them (_NAME-1_): each gets its
// real value back where the chat's map holds it, whatever the mask's state now. A placeholder can stand for a sandbox
// secret written in the chat, so the secrets are hidden again.
const realName = (chat, p) => { const map = (chat && chat.maskMap) || {};
  return hideSecrets(unmaskText(chat, String(p)).replace(/_([A-Z]+-\d+)_/g, (x, k) => map[`⟦${k}⟧`] || x), allSecrets()); };
// A file of under 20 MB that is text and holds a placeholder of the chat comes with the real values, for the same
// reason; bytes that are no text come as they are (the model's hint says that such a file keeps the placeholders).
// A placeholder escaped as JSON writes it by default (Python's json.dump, pandas: \u27e6NAME-1\u27e7) or as XML and HTML
// can write it (&#10214;NAME-1&#10215;) gets its value written the same way, so that the file still reads; one the
// chat's map does not hold stays as it is.
const XML_CHAR = c => `&#${c.charCodeAt(0)};`;
async function realFile(chat, blob) {
  if (!chat.maskMap || blob.size >= 20e6) return blob;
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer()); } catch { return blob; }
  // A NUL byte is in no text: such a file (a tar of text files) is valid UTF-8, but its sizes would no longer fit.
  if (t.includes('\0')) return blob;
  const map = chat.maskMap, back = (x, k, write) => typeof map[`⟦${k}⟧`] === 'string' ? write(map[`⟦${k}⟧`]) : x;
  const real = unmaskText(chat, t)
    .replace(/\\u27e6([A-Z]+-\d+)\\u27e7/gi, (x, k) => back(x, k, v => JSON.stringify(v).slice(1, -1)))
    .replace(/&#(?:10214|x27e6);([A-Z]+-\d+)&#(?:10215|x27e7);/gi, (x, k) => back(x, k, v => v.replace(/[&<>"']/g, XML_CHAR)));
  return real === t ? blob : new Blob([real], { type: blob.type });
}
async function sandboxDownload(chat, m, f) {
  // A file whose name holds a sandbox secret goes by its real path, which only this page knows (hideRun), and is saved
  // under the name it shows.
  const path = f.hidden ? realPath.get(f) : f.path;
  if (!path) { toast('The name of this file holds a sandbox secret, which Sleutel does not keep. Ask Sleutel to give the file another name, then download it.'); return; }
  try {
    const res = await fetch('/api/sandbox/file', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(m.sandboxBox ? { box: m.sandboxBox, path } : { session: chat.id, path }) });
    if (!res.ok) throw new Error(res.status === 404 || res.status === 500 ? 'gone' : 'HTTP ' + res.status);
    const url = URL.createObjectURL(await realFile(chat, await res.blob())), a = el('a'); a.href = url; a.download = realName(chat, f.path.split('/').pop()); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toast(e.message === 'gone' ? 'This file is no longer in the sandbox (it is cleaned up after a while without use). Ask Sleutel to make it again.' : 'The file could not be downloaded.'); }
}
// For the parts under a reply (a list that main.js gives to ui/message.js): the files a command left to download.
export const sandboxFilesPart = ({ chat, m }) => m.sandboxFiles && m.sandboxFiles.length ? sandboxFilesEl(chat, m) : null;
export function sandboxFilesEl(chat, m) {
  const w = el('div', 'sbx-files'), t = el('span'); t.textContent = 'From the sandbox:'; w.appendChild(t);
  m.sandboxFiles.forEach(f => { const b = el('button', 'code-copy', I.down + `<span></span>`); b.type = 'button'; b.querySelector('span').textContent = `${realName(chat, f.path)} (${f.size >= 1e6 ? (f.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1000)) + ' KB'})`; b.addEventListener('click', () => sandboxDownload(chat, m, f)); w.appendChild(b); });
  return w;
}
