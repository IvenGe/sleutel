// The terminal: the person types commands in the sandbox of a chat themselves.
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { toast } from '../ui/toast.js';
import { openPanel, pbtn } from '../ui/panel.js';
import { clock } from '../ui/steps.js';
import { allSecrets, envById, envGone, envName, envOfChat, hideSecrets, runEnv, secretNames } from './envs.js';
import { sbxCall, sbxHas, sbxInfo, sbxLoad, sbxNew } from './api.js';
import { hideRun, sandboxFilesEl, sbxPause } from './tool.js';

/* ---- a terminal of your own ---- */
// The user runs commands in a sandbox themselves: to try an environment out, or to look at what the model made.
// With a chat it is the sandbox of that chat; without one, a sandbox for trying things (or the shared workspace).
const termHistory = [];
// The sandboxes the terminal ran in without a chat, so that Settings › Computer can name them: the server only knows
// them by a name made from the account, the environment and the session. Until the page is loaded again.
export const termBoxes = new Set();
// The / command: the terminal in the sandbox of the open chat.
export const terminalCommand = { name: 'terminal', note: 'run commands yourself in the sandbox of this chat', run: ({ chat }) => openTerminal(envOfChat(chat), chat) };
export function openTerminal(e, chat) {
  if (!SYNC.on()) { toast('The sandbox runs on the Sleutel server: open Sleutel through its own web address.'); return; }
  if (chat && envGone(chat)) { toast('The environment of this chat no longer exists. Pick another one first.'); return; }
  // The settings come back from the server as objects of their own after every sync, and another device can change or
  // delete an environment while its terminal is open here. So the terminal knows its environment by its id: it opens
  // on the environment as the settings hold it now, and each command goes with it as they hold it then.
  const now = () => e ? envById(e.id) : null;
  if (e && !now()) { toast(`“${envName(e)}” was deleted meanwhile.`); return; }
  e = now();
  const session = chat ? chat.id : 'terminal', shared = !!e && e.scope === 'shared';
  let busy = null, at = termHistory.length, draft = '';
  openPanel(`Terminal · ${envName(e)}`, b => {
    const note = el('p', 'pn-note'), out = el('pre', 'pn-log term-out'), form = el('form', 'term-in'), sign = el('span'), inp = el('input', 'input'), go = pbtn('Run', ev => { if (busy) { ev.preventDefault(); busy.abort(); } }, 'btn btn-primary'), state = el('p', 'pn-note term-state'), files = el('div');
    // A sandbox of its own counts towards the sandboxes a person may have at a time; the server says how many that is.
    const says = () => {
      const most = sbxInfo && sbxInfo.limits && sbxInfo.limits.perUser;
      const where = shared ? `You are in the workspace that all chats in “${envName(e)}” share.` : chat ? 'You are in the sandbox of the chat that is open.'
        : `You are in a sandbox of its own, for trying things out in the ${e ? `environment “${envName(e)}”` : 'default environment'}.`
          + (typeof most === 'number' ? ` It counts as one of your ${most} sandboxes.` : '');
      return `${where} What you run is in the activity log, like the commands of the model. `
        + 'A command may take 90 seconds; start longer work with “job start NAME COMMAND”.';
    };
    note.textContent = says();
    if (!shared && !chat) sbxLoad().then(() => { if (note.isConnected) note.textContent = says(); });
    out.tabIndex = 0; out.setAttribute('role', 'log'); out.setAttribute('aria-label', 'Output of your commands');
    sign.textContent = '$'; sign.setAttribute('aria-hidden', 'true'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('aria-label', 'Command'); inp.placeholder = 'A command, for example: ls -la';
    state.setAttribute('role', 'status');
    form.append(sign, inp, go); b.append(note, out, form, state, files);
    // What a command printed, the hosts it was refused and the files it left show every sandbox secret as [secret NAME],
    // as they do for the model (sandbox/tool.js hideRun); so does what is typed here.
    let secrets = [];
    const print = t => { out.textContent = (out.textContent + hideSecrets(t, secrets)).slice(-200000); out.scrollTop = out.scrollHeight; };
    const line = t => print(`[${t}]\n`);
    async function runIt(command) {
      const env = now();
      if (e && !env) { print(`$ ${command}\n`); line(`“${envName(e)}” was deleted meanwhile, so the command was not run`); return; }
      const ctl = busy = new AbortController(), t0 = Date.now();
      // While it runs the button stops it, and Enter in the field does not: it says to wait (the submit below).
      go.textContent = 'Stop'; go.type = 'button'; go.classList.remove('btn-primary'); state.textContent = 'Running…'; files.textContent = ''; secrets = allSecrets(); print(`$ ${command}\n`);
      try {
        // The environment as the server gets it, with the sandbox secrets given to it (sandbox/envs.js runEnv).
        if (!env && secretNames(null, true).length && !sbxNew()) await sbxLoad(true);
        const spec = runEnv(env, sbxNew());
        if (spec.error) throw new Error(spec.error.replace(/\.$/, '') + '; the command was not run');
        let r;
        for (;;) {
          r = hideRun(await sbxCall('run', { session, command, timeout: 90, internet: !!S.sandbox.internet, ...spec, files: [] }, ctl.signal), secrets);
          if (r.setup !== 'running' && r.setup !== 'ready') break;
          state.textContent = r.setup !== 'running' ? 'Setup finished.' : r.step === 'queue' ? `Another command is still running in this sandbox, ${clock(Date.now() - t0)} so far. This one runs when it is done.` : `${r.step === 'image' ? 'The extra packages are being installed on the server' : 'The setup of the environment is running'}, ${clock(Date.now() - t0)} so far. The end of the log:\n${String(r.log || '').trim().slice(-700) || '(nothing yet)'}`;
          if (Date.now() - t0 > 45 * 60000) throw new Error('preparing this environment is taking too long');
          if (r.setup === 'running') await sbxPause(r.step === 'image' ? 2500 : 1500, ctl.signal);
        }
        if (!chat && r.box) termBoxes.add(r.box);
        const blocked = [...new Set((Array.isArray(r.blocked) ? r.blocked : []).map(h => String(h).replace(/:(443|80)$/, '')))].slice(0, 20);
        if (r.setup === 'failed') {
          print(String(r.log || '').trim() + '\n');
          line(r.step === 'image' ? 'the extra packages of this environment could not be installed, so the command was not run' : `the setup script stopped with exit code ${r.code}; the command was not run, your next one will be`);
        } else {
          const text = [r.stdout, r.stderr].filter(Boolean).map(t => t.endsWith('\n') ? t : t + '\n').join('');
          print(text + (r.cut ? '[the output was cut off]\n' : ''));
          if (r.disk && r.disk.killed) line(`the sandbox was stopped: ${r.disk.killed === 'server' ? 'the disk of the server is nearly full' : `the workspace went over its limit of ${r.disk.quotaMb} MB`}`);
          else if (r.timedOut) line('stopped: it took longer than 90 seconds');
          else if (r.exit) line(`exit code ${r.exit}`);
          if (r.swept) line('the sandbox was out of processes and was cleaned out');
          if (Array.isArray(r.files) && r.files.length) files.appendChild(sandboxFilesEl(chat || { id: session }, { sandboxBox: r.box, sandboxFiles: r.files.slice(0, 30) }));
        }
        if (blocked.length) line('refused by the network list: ' + blocked.join(', '));
      } catch (err) {
        line(err.name === 'AbortError' ? (sbxHas('stop') ? 'stopped' : 'no longer waiting; on this server the command itself can run on until its time is up') : err.message || 'the server could not be reached');
      }
      state.textContent = '';
      if (busy === ctl) { busy = null; go.textContent = 'Run'; go.type = 'submit'; go.classList.add('btn-primary'); if (inp.isConnected) inp.focus(); }
    }
    go.type = 'submit';
    form.addEventListener('submit', ev => {
      ev.preventDefault(); const command = inp.value.trim();
      if (busy) { state.textContent = 'Wait for the command to end, or press Stop.'; return; }
      if (!command) return;
      if (termHistory[termHistory.length - 1] !== command) termHistory.push(command); if (termHistory.length > 100) termHistory.shift();
      at = termHistory.length; draft = ''; inp.value = ''; runIt(command);
    });
    inp.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowUp' && at > 0) { if (at === termHistory.length) draft = inp.value; inp.value = termHistory[--at]; ev.preventDefault(); }
      else if (ev.key === 'ArrowDown' && at < termHistory.length) { at++; inp.value = at === termHistory.length ? draft : termHistory[at]; ev.preventDefault(); }
    });
    requestAnimationFrame(() => inp.focus());
  });
  $('panel').addEventListener('close', () => { if (busy) busy.abort(); }, { once: true });   // closing it stops what still runs
}
