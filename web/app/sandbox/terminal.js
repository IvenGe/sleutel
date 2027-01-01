// The terminal: the person types commands in a computer of a chat themselves, a sandbox or one of their paired devices.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { sentenceOf, SIGNED_OUT_ELSEWHERE } from '../core/server.js';
import { app } from '../core/app.js';
import { usedIn } from '../core/computers.js';
import { deviceById, deviceName, deviceState, ensureDevices, isDeviceKey } from '../paired/registry.js';
import { actOnDevice, tainted, terminalOf } from '../paired/run.js';
import { atText, clonedLine } from '../paired/words.js';
import { toast } from '../ui/toast.js';
import { openPanel, pbtn } from '../ui/panel.js';
import { closeTo } from '../ui/dialog.js';
import { openChat } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';
import { clock } from '../ui/steps.js';
import { subMenu } from '../ui/plusmenu.js';
import { allSecrets, chatComputers, computerEnv, computerGone, envById, envGone, envName, envOfChat, hideSecrets, runEnv, secretNames } from './envs.js';
import { lostWhy, sbxCall, sbxHas, sbxInfo, sbxLoad, sbxNew, sbxWords } from './api.js';
import { hideRun, keepChatBox, sandboxFilesEl, sbxPause } from './tool.js';
import { placeLine, replacedLine } from './words.js';

/* ---- a terminal of your own ---- */
// The user runs commands in a sandbox themselves: to try an environment out, or to look at what the model made.
// With a chat it is the sandbox of that chat; without one, a sandbox for trying things (or the shared workspace).
// The commands typed, by place: the sandboxes share theirs, and each paired device has its own, so that a line typed in
// a sandbox (rm -rf ./build) is never one ArrowUp and Enter away on the person's own computer. Until the page is loaded again.
const HISTORIES = new Map();
const historyOf = place => { if (!HISTORIES.has(place)) HISTORIES.set(place, []); return HISTORIES.get(place); };
// The sandboxes the terminal ran in without a chat, so that Settings › Computer can name them: the server only knows
// them by a name made from the account, the environment and the session. Until the page is loaded again.
export const termBoxes = new Set();
// The computers of a chat a terminal can be opened on: those switched on for its next message, then those its commands
// ran on before (core/computers.js usedIn), in that order. With more than one, the terminal of the chat is a choice. A
// paired device is one while this account lists it, or before the list has come (its first command then asks the
// server, which refuses it for a device that is gone): never one that was unpaired or that two programs answer as, and
// never read as the default sandbox (paired/registry.js isDeviceKey).
const deviceCan = k => ['paired', 'unknown'].includes(deviceState(k));
export const chatTerminals = chat => chat ? [...new Set([...chatComputers(chat), ...usedIn(chat)])].filter(k => !isDeviceKey(k) || deviceCan(k)) : [];
const GONE = 'The environment of this chat no longer exists. Pick another one first.';
const UNPAIRED_ONLY = 'The device of this chat is no longer paired. Switch on a sandbox in + › Computer to use the terminal.';
// A paired device by its name as listed, else as the steps of the chat kept it (a list that has not come yet).
export function terminalName(chat, k) {
  if (deviceName(k)) return deviceName(k);
  const st = ((chat && chat.messages) || []).flatMap(m => (m && m.steps) || []).filter(x => x && x.t === 'cmd' && x.computer === k && x.computerName).pop();
  return st ? st.computerName : 'Device';
}
// The terminal of the open chat, as + › Computer › Terminal and / open it: with one computer that of its main computer,
// refused as before when its environment is gone (it would otherwise open the default one); with several, the choice of
// a computer (opened from back, a menu of its own, or else from the + menu). A chat whose main computer is a paired
// device opens the terminal of that device, or else of the computer it has besides, or says why there is none.
export function chatTerminal(chat, back) {
  const keys = chatTerminals(chat), main = chat ? chatComputers(chat).slice(-1)[0] : undefined;
  if (SYNC.on() && keys.length > 1) { terminalMenu(chat, back); return; }
  // Its one computer with a terminal is a paired device, switched on or (with none switched on now) used earlier in the
  // chat: the terminal of that device, as the line of + › Computer says, never the default sandbox.
  if (keys.length === 1 && isDeviceKey(keys[0])) { openDeviceTerminal(keys[0], chat); return; }
  if (isDeviceKey(main)) {
    if (!keys.length) { toast(deviceState(main) === 'cloned' ? clonedLine(terminalName(chat, main)) : UNPAIRED_ONLY); return; }
    if (SYNC.on() && computerGone(keys[0])) { toast(GONE); return; }
    openTerminal(computerEnv(keys[0]), chat); return;
  }
  if (SYNC.on() && chat && envGone(chat)) { toast(GONE); return; }
  openTerminal(envOfChat(chat), chat);
}
// The choice: a line per computer of the chat whose environment exists (a paired device by its name), which says
// whether it is switched on. A paired device says that it is one: an environment can have its name, and only that line
// goes to the person's own computer.
function terminalMenu(chat, back) {
  const on = chatComputers(chat), when = k => on.includes(k) ? 'switched on' : 'used earlier in this chat';
  const lines = chatTerminals(chat).filter(k => !computerGone(k)).map(k => ({ label: isDeviceKey(k) ? terminalName(chat, k) : envName(computerEnv(k)),
    sub: isDeviceKey(k) ? `Your paired device · ${when(k)}` : when(k).replace(/^./, c => c.toUpperCase()), icon: I.terminal, dialog: true,
    run: () => isDeviceKey(k) ? openDeviceTerminal(k, chat) : openTerminal(computerEnv(k), chat) }));
  if (!lines.length) { toast(GONE); return; }
  subMenu(lines, {}, back);
}
// The / command: the terminal in the sandbox of the open chat, or the choice of its computers.
export const terminalCommand = { name: 'terminal', note: 'run commands yourself in the sandbox of this chat', run: ({ chat }) => chatTerminal(chat) };
// The terminal of environment e (null: the default one), in the sandbox of chat when there is one. It checks e, not the
// main computer of the chat: a computer whose environment exists has a terminal also when the main one is gone.
export function openTerminal(e, chat) {
  if (!SYNC.on()) { toast('The sandbox runs on the Sleutel server: open Sleutel through its own web address.'); return; }
  // The settings come back from the server as objects of their own after every sync, and another device can change or
  // delete an environment while its terminal is open here. So the terminal knows its environment by its id: it opens
  // on the environment as the settings hold it now, and each command goes with it as they hold it then.
  const now = () => e ? envById(e.id) : null;
  if (e && !now()) { toast(`“${envName(e)}” was deleted meanwhile.`); return; }
  e = now();
  const session = chat ? chat.id : 'terminal', shared = !!e && e.scope === 'shared', several = chatTerminals(chat).length > 1;
  // A sandbox of its own counts towards the sandboxes a person may have at a time; the server says how many that is.
  const says = () => {
    const most = sbxInfo && sbxInfo.limits && sbxInfo.limits.perUser;
    const where = shared ? `You are in the workspace that all chats in “${envName(e)}” share.`
      : several ? `You are in “${envName(e)}”, one of the computers of the chat that is open.` : chat ? 'You are in the sandbox of the chat that is open.'
      : `You are in a sandbox of its own, for trying things out in the ${e ? `environment “${envName(e)}”` : 'default environment'}.`
        + (typeof most === 'number' ? ` It counts as one of your ${most} sandboxes.` : '');
    return `${where} What you run is in the activity log, like the commands of the model. `
      + 'A command may take 90 seconds; start longer work with “job start NAME COMMAND”.';
  };
  // The terminal of a chat offers Ask about this under what a command printed (terminalPanel); one of its own does not.
  // A command the page knows did not run (unsent) is one it tried to run.
  const about = chat ? { chat, head: (x, unsent) => `${unsent ? 'I tried to run this' : 'I ran this'} in the terminal of this chat${x == null ? '' : `, and it ended with exit code ${x}`}:` } : null;
  terminalPanel('sandbox', `Terminal · ${envName(e)}`, note => {
    note.textContent = says();
    if (!shared && !chat) sbxLoad().then(() => { if (note.isConnected) note.textContent = says(); });
  }, async (command, io, signal) => {
    const { print, line, state, files } = io, env = now();
    if (e && !env) { print(`$ ${command}\n`); line(`“${envName(e)}” was deleted meanwhile, so the command was not run`); io.unsent = true; return; }
    const t0 = Date.now();
    io.secrets = allSecrets(); print(`$ ${command}\n`);
    try {
      // The environment as the server gets it, with the sandbox secrets given to it (sandbox/envs.js runEnv).
      if (!env && secretNames(null, true).length && !sbxNew()) await sbxLoad(true);
      const spec = runEnv(env, sbxNew());
      if (spec.error) throw new Error(spec.error.replace(/\.$/, '') + '; the command was not run');
      // A private chat says so: the server's activity log then keeps neither the command nor the chat (api/lib/audit.js),
      // and the box of each answer is noted, so that the chat takes it along when it goes (sandbox/tool.js keepChatBox).
      // replaced: why the server replaced the sandbox, from the answer that said so (sandbox/words.js), said before the output.
      let r, replaced = null;
      for (;;) {
        // Online when it went (sandbox/api.js lostWhy): a request whose answer did not come may have started the command.
        const online = navigator.onLine !== false;
        r = hideRun(await sbxCall('run', { session, command, timeout: 90, internet: !!S.sandbox.internet, ...spec, files: [], ...(chat && chat.private ? { private: true } : {}) }, signal)
          .catch(err => { throw lostWhy(err, online); }), io.secrets);
        if (r.replaced) replaced = r.replaced;
        if (chat) keepChatBox(chat, env, r.box);
        if (r.setup !== 'running' && r.setup !== 'ready') break;
        state.textContent = r.setup !== 'running' ? 'Setup finished.' : r.step === 'queue' ? `Another command is still running in this sandbox, ${clock(Date.now() - t0)} so far. This one runs when it is done.`
          : r.step === 'image' && Number.isInteger(r.place) && r.place > 0 ? placeLine(r.place, env ? envName(env) : '') + ` ${clock(Date.now() - t0)} so far.`
            : `${r.step === 'image' ? 'The extra packages are being installed on the server' : 'The setup of the environment is running'}, ${clock(Date.now() - t0)} so far. The end of the log:\n${String(r.log || '').trim().slice(-700) || '(nothing yet)'}`;
        if (Date.now() - t0 > 45 * 60000) throw new Error('preparing this environment is taking too long');
        if (r.setup === 'running') await sbxPause(r.step === 'image' ? 2500 : 1500, signal);
      }
      if (replacedLine(replaced)) line(replacedLine(replaced));
      if (!chat && r.box) termBoxes.add(r.box);
      const blocked = [...new Set((Array.isArray(r.blocked) ? r.blocked : []).map(h => String(h).replace(/:(443|80)$/, '')))].slice(0, 20);
      if (r.setup === 'failed') {
        io.unsent = true;
        print(String(r.log || '').trim() + '\n');
        line(r.step === 'image' ? 'the extra packages of this environment could not be installed, so the command was not run' : `the setup script stopped with exit code ${r.code}; the command was not run, your next one will be`);
      } else {
        const text = [r.stdout, r.stderr].filter(Boolean).map(t => t.endsWith('\n') ? t : t + '\n').join('');
        print(text + (r.cut ? '[the output was cut off]\n' : ''));
        if (Number.isSafeInteger(r.exit) && r.exit !== 0) io.exit = r.exit;
        if (r.disk && r.disk.killed) line(`the sandbox was stopped: ${r.disk.killed === 'server' ? 'the disk of the server is nearly full' : `the workspace went over its limit of ${r.disk.quotaMb} MB`}`);
        else if (r.timedOut) line('stopped: it took longer than 90 seconds');
        else if (r.exit) line(`exit code ${r.exit}`);
        if (r.swept) line('the sandbox was out of processes and was cleaned out');
        if (Array.isArray(r.files) && r.files.length) files.appendChild(sandboxFilesEl(chat || { id: session }, { sandboxBox: r.box, sandboxFiles: r.files.slice(0, 30) }));
      }
      if (blocked.length) line('refused by the network list: ' + blocked.join(', '));
    } catch (err) {
      // An answer lost on its way (a connection that broke, a page of nginx in its place): the command may have run. Any
      // other failure but a Stop left it unrun: not sent (offline), refused by the server, or before it (the environment),
      // or a sign-in to this site that ran out (sandbox/api.js sbxCall: auth), which the terminal says to renew in another
      // tab, as a reload would close it. A failure of the Sleutel server with no sentence of its own (the API's bare
      // 'Server error', a page in its place, no answer) is said in the words of the sandbox's places (sandbox/api.js
      // sbxWords), as the steps of a reply say it; a sentence of the server and the page's own words stay.
      if (err.name !== 'AbortError' && !err.lost) io.unsent = true;
      line(err.name === 'AbortError' ? (sbxHas('stop') ? 'stopped' : 'no longer waiting; on this server the command itself can run on until its time is up')
        : err.auth ? SIGNED_OUT_ELSEWHERE
          : err.lost ? `Sleutel lost the answer of the sandbox (${err.why || err.message}), so this command may have run`
            : (Number.isInteger(err.status) || err.unreached) && !sentenceOf(err.said) ? sbxWords(err) : err.message || 'the Sleutel server could not be reached');
    }
  }, about);
}
// The terminal of the paired device key in chat (design device-control 1.6, 3.9): each line goes to the device as a job
// from the terminal, which the device asks about as its terms say, and shows as typed in Sleutel's terminal, not by the
// AI. The page asks nothing of its own (the person typed it here), and what comes back shows here only: it goes to no
// service, so the privacy mask has nothing to do with it; every saved secret is hidden, as for a sandbox. The job says
// what the chat read from outside the device (paired/run.js tainted), as a job of the model does: a standing grant
// there then asks too, as the line may be one the person copied from the chat.
function openDeviceTerminal(key, chat) {
  if (!SYNC.on()) { toast('Paired devices work through the Sleutel server: open Sleutel through its own web address.'); return; }
  // What it last reported (its shell and working folder, whether it is a phone) is said once the list of devices has it.
  const says = () => {
    const d = deviceById(key), report = d && d.report && typeof d.report === 'object' ? d.report : {}, phone = !!d && (d.kind === 'phone' || d.os === 'android');
    const where = typeof report.shell === 'string' && report.shell && typeof report.workdir === 'string' && report.workdir ? ` Commands run in ${report.shell}, in ${report.workdir}.` : '';
    return `You are on “${terminalName(chat, key)}”, your own ${phone ? 'phone' : 'computer'}. Each command goes to the Sleutel client there, which asks or runs it as its terms say `
      + `and shows it as typed in Sleutel's terminal, not by the AI.${where} What you run is in the activity log, like the commands of the model. A command may take 90 seconds.`;
  };
  // Ask about this names the device as it is listed when it is used (terminalPanel), for a terminal opened from a chat.
  // early: stopped before the device answered ('answer') or while it asked its person ('asking'), which the words say as
  // such.
  const about = chat ? { chat, head: (x, unsent, early) => { const name = terminalName(app.chats.find(c => c && c.id === chat.id) || chat, key);
    const stop = early === 'asking' ? ' and stopped it while the device asked' : early ? ' and stopped it before the device answered' : '';
    return `${unsent ? 'I tried to run this' : 'I ran this'} on my device “${name}”${stop}${x == null ? '' : `, and it ended with exit code ${x}`}:`; } } : null;
  // A terminal opened before the list of devices came names the device as the steps kept it, or "Device": once the list
  // is there, its title and its note name it as listed.
  terminalPanel(key, `Terminal · ${terminalName(chat, key)}`, note => {
    note.textContent = says();
    if (!deviceById(key)) ensureDevices().then(() => { if (note.isConnected) { note.textContent = says(); $('pnTitle').textContent = `Terminal · ${terminalName(chat, key)}`; } });
  }, async (command, io, signal) => {
    // The chat as it is stored now: a sync gives it a new object while the terminal is open, and what another browser
    // read in it since counts too, so that a standing grant on the device asks then.
    const now = app.chats.find(c => c && c.id === chat.id) || chat, name = terminalName(now, key);
    io.secrets = allSecrets(); io.print(`$ ${command}\n`);
    io.state.textContent = `Sending to “${name}”…`;
    try {
      const r = await actOnDevice({ id: key }, { chat: { id: now.id, title: now.private ? '' : now.title || '', private: !!now.private }, from: 'terminal', to: '', tainted: tainted(now, key),
        job: { do: 'run', command, timeout: 90 } }, signal, st => { io.state.textContent = st === 'asking' ? `Asking on “${name}”…` : 'Running…'; });
      const out = terminalOf(r, { shown: name, at: atText }), o = r && r.status === 'done' && r.output && typeof r.output === 'object' ? r.output : null;
      if (out.text) io.print(out.text);
      out.lines.forEach(io.line);
      if (o && Number.isSafeInteger(o.exit) && o.exit !== 0) io.exit = o.exit;
      // The device answered that it did not run it (not allowed there, offline, paused, …): only one that ran, or was
      // stopped there or ended with its client while it ran, may have done something.
      if (!(r && (r.status === 'done' || r.status === 'stopped' || r.reason === 'restarted'))) io.unsent = true;
    } catch (err) {
      // An answer lost on its way back (paired/run.js: cut off, a page in its place, or the connection broke once the job
      // was known): the device may have run it, so the terminal never says that it could not be sent. Any other failure
      // but a Stop left it on this device or with the server: a sign-in to this site that ran out (auth) says only to sign
      // in again in another tab (a reload would close the terminal). A Stop before the device answered (not started:
      // still on its way, or waiting for the device to take it) says so, and so does one while the device still asked its
      // person (the last the page heard of it, before any answer began to come); one once the device ran it may have done
      // part. An answer lost as the sign-in to this site ran out (signedOut) says what to do as well.
      const stop = err.name === 'AbortError', early = stop && !err.started ? 'answer' : stop && err.state === 'asking' && !err.inBody ? 'asking' : '';
      if ((!stop && !err.lost) || early) io.unsent = true;
      io.early = early;
      io.line(stop ? (early === 'answer' ? 'stopped before the device answered' : early ? 'stopped while the device asked' : 'stopped')
        : err.lost ? 'Sleutel lost the answer of the device, so this command may have run' + (err.signedOut ? '. ' + SIGNED_OUT_ELSEWHERE : '')
          : err.auth ? SIGNED_OUT_ELSEWHERE : `Sleutel could not send it: ${err.message}`);
    }
  }, about);
}
// Ask about this (IMPROVE2 note 11): the last command of the terminal of a chat and what the terminal printed for it,
// as words to ask about it in the message box of that chat. last: { command, printed, length, exit, unsent }, printed
// being the end of it (ASK_KEEP characters at most) and length all it was; both as the terminal showed them, every saved
// secret as [secret NAME]; unsent: the page knows it did not run, so the words say it was tried. The block of code is
// fenced with one backtick more than the longest run of them in it, so that a run in the output cannot end it; three at
// least.
const ASK_KEEP = 6000;
function askText(head, last) {
  const left = last.length - last.printed.length;
  const body = (left > 0 ? `[the first ${left.toLocaleString('en-US')} characters are left out]\n` : '') + last.printed;
  const runs = (`$ ${last.command}\n` + body).match(/`+/g) || [], fence = '`'.repeat(Math.max(3, ...runs.map(r => r.length + 1)));
  return `${head}\n\n${fence}console\n$ ${last.command}\n${body}${body && !body.endsWith('\n') ? '\n' : ''}${fence}\n\n`;
}
// It goes into the message box of the terminal's chat, at the end of what is typed there, after a blank line; the panel
// closes and the box gets the focus at its end. Nothing is sent: the draft keeps it as any typing (ui/drafts.js, never
// for a private chat), and the privacy mask reads it at Send as any message. A chat that went meanwhile gets nothing.
function askAbout(about, last) {
  if (!last) return;
  const id = about.chat.id, inp = $('input');
  if (!app.chats.some(c => c && c.id === id)) { $('panel').close(); toast('This chat was deleted.'); return; }
  closeTo($('panel'), inp);
  if (app.currentId !== id) openChat(id);
  const text = askText(about.head(last.exit, last.unsent, last.early), last), v = inp.value;
  inp.value = v.trim() ? v.replace(/\s+$/, '') + '\n\n' + text : text;
  autosize(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
}
// The panel of a terminal: a note (fill(note) writes it), what was printed, the field with the history of the commands
// typed, and Run, which is Stop while a command runs. run(command, io, signal) runs one command and ends when it did:
// io.print(text) and io.line(words) write what came, with every value of io.secrets hidden; io.state says how far it is;
// io.files holds the files it left; io.exit is the exit code of the command when it was not 0; io.unsent says that the
// page knows it did not run (not sent, refused, stopped before it by its environment), and io.early that it was stopped
// before the device answered ('answer') or while it asked ('asking', paired devices). Closing the panel stops
// what still runs. place: 'sandbox', or the key of the paired device, whose history of commands is its own. about: for
// the terminal of a chat, { chat, head(exit, unsent, early) }: Ask about this shows next to the state line once a command ended
// (stopped or lost too), and puts it in the message box of that chat (askAbout).
function terminalPanel(place, title, fill, run, about = null) {
  const termHistory = historyOf(place);
  let busy = null, at = termHistory.length, draft = '', last = null, cur = null;
  openPanel(title, b => {
    const note = el('p', 'pn-note'), out = el('pre', 'pn-log term-out'), form = el('form', 'term-in'), sign = el('span'), inp = el('input', 'input'), go = pbtn('Run', ev => { if (busy) { ev.preventDefault(); busy.abort(); } }, 'btn btn-primary'), state = el('p', 'pn-note term-state'), files = el('div');
    fill(note);
    // The note says where the commands go (the person's own computer, or a sandbox, which can have the same name): a
    // screen reader says it with the field, which has the focus.
    note.id = 'termNote'; inp.setAttribute('aria-describedby', note.id);
    out.tabIndex = 0; out.setAttribute('role', 'log'); out.setAttribute('aria-label', 'Output of your commands');
    sign.textContent = '$'; sign.setAttribute('aria-hidden', 'true'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('aria-label', 'Command'); inp.placeholder = 'A command, for example: ls -la';
    state.setAttribute('role', 'status');
    const foot = el('div', 'term-foot'), ask = about ? pbtn('Ask about this', () => askAbout(about, last), 'btn btn-small term-ask') : null;
    if (ask) { ask.title = 'Put this command and what it printed in your message, to ask about it. Nothing is sent until you send it.'; ask.hidden = true; }
    foot.append(state, ...(ask ? [ask] : []));
    form.append(sign, inp, go); b.append(note, out, form, foot, files);
    // What a command printed, the hosts it was refused and the files it left show every sandbox secret as [secret NAME],
    // as they do for the model (sandbox/tool.js hideRun); so does what is typed here.
    const io = { secrets: [], state, files };
    // What the running command printed is kept for Ask about this: its '$ ' line, then the end of the rest and its length.
    io.print = t => {
      const h = hideSecrets(t, io.secrets);
      out.textContent = (out.textContent + h).slice(-200000); out.scrollTop = out.scrollHeight;
      if (!cur) return;
      let rest = h;
      if (cur.head == null) { const nl = h.indexOf('\n'); cur.head = nl < 0 ? h : h.slice(0, nl); rest = nl < 0 ? '' : h.slice(nl + 1); }
      cur.length += rest.length; cur.printed = (cur.printed + rest).slice(-ASK_KEEP);
    };
    io.line = t => io.print(`[${t}]\n`);
    async function runIt(command) {
      const ctl = busy = new AbortController();
      // While it runs the button stops it, and Enter in the field does not: it says to wait (the submit below).
      go.textContent = 'Stop'; go.type = 'button'; go.classList.remove('btn-primary'); state.textContent = 'Running…'; files.textContent = '';
      if (ask) ask.hidden = true;
      cur = { head: null, printed: '', length: 0 }; io.exit = null; io.unsent = false; io.early = '';
      await run(command, io, ctl.signal);
      const said = cur; cur = null;
      last = { command: said.head && said.head.startsWith('$ ') ? said.head.slice(2) : hideSecrets(command, io.secrets), printed: said.printed, length: said.length, exit: io.exit, unsent: io.unsent, early: io.early };
      if (ask) ask.hidden = false;
      state.textContent = '';
      if (busy === ctl) { busy = null; go.textContent = 'Run'; go.type = 'submit'; go.classList.add('btn-primary'); if (inp.isConnected) inp.focus(); }
    }
    go.type = 'submit';
    form.addEventListener('submit', ev => {
      ev.preventDefault(); const command = inp.value.trim();
      // On a paired device what the terminal says of the command stays (Asking on “Laptop”…: the answer is wanted there),
      // and this comes after it; a sandbox's terminal says this alone.
      if (busy) {
        const was = place === 'sandbox' ? '' : state.textContent.replace(/\s*Wait for the command to end, or press Stop\.$/, '');
        state.textContent = (was ? was + ' ' : '') + 'Wait for the command to end, or press Stop.'; return;
      }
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
