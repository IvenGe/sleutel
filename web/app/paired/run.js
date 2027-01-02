// A command of the model on one of the user's paired devices (design device-control 1.5, 2.4, 4.6, 5.2): the job sent
// through the server's relay (/api/paired/act and /wait, Stop with /stop), how far it is while it waits, and what the
// result says to the model and in the step. The device decides whether anything runs; the page only asks it and shows
// what it answered. sandbox/tool.js runs the call (the page's own question, the steps, the privacy mask) with these.
import { kindOf, seenBefore } from '../core/computers.js';
import { describe, LATER } from './actions.js';
import { imageSize } from '../chat/vision.js';
import { SIGNED_OUT_ELSEWHERE, sentenceOf } from '../core/server.js';

const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
// A request whose connection broke before any answer came (unreached: the page cannot tell whether the server had it),
// and an answer whose body is no JSON: a Stop while it came in (inBody: the server had answered, so a job the device had
// may well have run, a batch with its screenshots takes a while to come), one cut off on its way (cut: the server
// answered 2xx, and its body broke off), or a page of nginx or Cloudflare in the place of the server's (notOurs). The
// sign-in to this site that ran out (auth), in the words for a job of a chat (a reload would end the reply or close the
// terminal): Cloudflare Access answers with a redirect to its sign-in page, which the browser gives unfollowed
// (redirect: 'manual': opaqueredirect; Node gives the redirect itself), or the API answers 401 with no type of error
// (api/lib/app.js). Nothing reached the Sleutel server then. The words of the rest (after 'Sleutel could not send it: '
// in a step and the terminal, and in what the model is told) are those of core/server.js serverWords: a refusal the
// server says in a sentence keeps it (they are written for people: 'Too many actions on your devices in a minute. Wait a
// moment.'); a page of nginx or Cloudflare of any status in its place, and its bare words of 500 or more ('Server
// error'), are no proper answer, with the status; its bare words under 500 ('Bad request') a refusal, with the status;
// a request that never reached it while the browser is offline says so. The API's own 500 or more with no words (its
// listener failed, maybe once it had queued the job) counts as such a page (notOurs).
const signedOut = () => Object.assign(new Error(SIGNED_OUT_ELSEWHERE), { auth: true });
const improper = status => `the Sleutel server did not answer properly (error ${status})`;
const refused = status => `the Sleutel server refused it (error ${status})`;
const offlineNow = () => typeof navigator !== 'undefined' && !!navigator && navigator.onLine === false;
const redirected = res => res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
const apiSignedOut = (res, j) => res.status === 401 && !(j && j.error && typeof j.error === 'object' && j.error.type);
async function post(route, body, signal) {
  let res;
  try {
    res = await fetch('/api/paired/' + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal,
      headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) });
  } catch (e) { if (signal && signal.aborted) throw aborted(); throw Object.assign(new Error(offlineNow() ? 'this device is offline' : 'the Sleutel server could not be reached'), { unreached: true }); }
  if (redirected(res)) throw signedOut();
  let j;
  try { j = await res.json(); } catch {
    if (signal && signal.aborted) throw Object.assign(aborted(), { inBody: true });
    if (res.ok) throw Object.assign(new Error('its answer came back cut off'), { cut: true });
    throw Object.assign(new Error(improper(res.status)), { notOurs: true, page: true, status: res.status });
  }
  if (apiSignedOut(res, j)) throw signedOut();
  // said: the server's own text of a refusal, as core/server.js api() gives it, for serverWords to read.
  if (!res.ok || !j || typeof j !== 'object') {
    const said = j && typeof j === 'object' && typeof j.error === 'string' ? j.error : null, own = sentenceOf(said);
    throw Object.assign(new Error(own ? said : res.ok ? 'the Sleutel server did not answer properly' : res.status >= 500 ? improper(res.status) : refused(res.status)),
      { status: res.status, ...(said !== null ? { said } : {}), ...(!own && res.status >= 500 ? { notOurs: true } : {}) });
  }
  return j;
}
// A reference of one act, 24 hex characters, made by the page (design device-control 1.10): a Stop names the job by it
// before the page knows the job's id, and the server stops the job it names, or one an act still on its way makes.
// It stays between the page and the server: the device never gets it (api/lib/paired.js payloadOf).
const refOf = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
// A stop by the reference of an act (and the job's id, once known) that the server did not take (its connection broke
// too, the API restarted) is kept and sent again: at once when the browser says it is online again, and every 5 seconds,
// until the server answers it, or until 62 seconds have passed since the stop was made. The server cancels a job the
// stop names whenever it comes, and keeps a reference that names no job for the act's 2 seconds and a minute from when
// it has the stop (api/lib/paired.js STOP_MS, stopLater), so that an act still on its way makes none. A Stop long after
// the act went (a command may take 90 seconds, and the device may wait for its person) is sent as any other is.
// Between the page and the server only: the device never gets a reference.
const STOP_MS = 62e3, STOP_AGAIN_MS = 5e3, stopsDue = new Set();
let stopsTimer = 0, hearsOnline = false;
const stillDue = () => { const t = Date.now(); for (const s of stopsDue) if (t >= s.until) stopsDue.delete(s); if (!stopsDue.size && stopsTimer) { clearInterval(stopsTimer); stopsTimer = 0; } return stopsDue; };
function sendStop(s) {
  if (s.busy || Date.now() >= s.until) return;
  s.busy = true;
  post('stop', { jobs: s.jobs, refs: s.refs }).then(() => { stopsDue.delete(s); }, () => {}).finally(() => { s.busy = false; stillDue(); });
}
const sendDue = () => { for (const s of [...stillDue()]) sendStop(s); };
function stopByRef(jobs, ref) {
  const s = { jobs, refs: [ref], until: Date.now() + STOP_MS, busy: false };
  stopsDue.add(s);
  if (!hearsOnline && typeof globalThis.addEventListener === 'function') { globalThis.addEventListener('online', sendDue); hearsOnline = true; }
  if (!stopsTimer) { stopsTimer = setInterval(sendDue, STOP_AGAIN_MS); if (stopsTimer && typeof stopsTimer.unref === 'function') stopsTimer.unref(); }
  sendStop(s);
}
// Sends a job to a device and waits for its result, which it gives ({ status, … } as PROTOCOL.md says, or the server's
// own: offline, busy, refused, failed). onState(state, step) hears 'queued', 'asking' and 'running' as the device says
// them. Stop (signal) ends the request, which the server takes as a cancel too, and says so with /stop as well, by the
// job's id once the page knows it and always by the act's reference; it throws an AbortError then, with started: the
// job had reached the device (it asked or ran), or the server's answer had begun to come, and state: the last the page
// heard of it ('queued', 'asking' or 'running'). An answer cut off on its way,
// or, once the page knew the job, a page in the place of the server's answer or a connection that broke before the
// answer came (a phone that changes networks during the wait), throws with lost and started: the device may have done
// the job, in part or all. So does a /wait that says the server lost track of the job (failed, lost: the API restarted
// while the device had it, or heard nothing of it for a long while) once the device had asked or begun; while the job
// was still queued the server's answer is given as it is (it never reached the device). An act whose connection broke
// before any answer came, while the browser was online when it went (IMPROVE2 note 8), may have reached the server and
// the device: it is stopped there by its reference, as a Stop does (the server cancels its job, or keeps the reference
// for the act's time and a minute, so that the act makes none), and throws with lost and started, as it may have run
// all the same. Offline when it went, nothing left this device, so it says the server could not be reached. So is an act
// answered by a page of 500 or more of nginx or Cloudflare in the place of the server's (nginx's 502 when the API
// restarted under it, Cloudflare's 520 or 524): it may have come after the API had the act. Cloudflare's 521, 523, 525
// and 526 say it never reached the server, and a page under 500 comes before the API (a limit of nginx, a sign-in in
// front of it): those say what came back, as sandbox/api.js sbxCall has it. A sign-in to this site that ran out (post:
// auth) before the page knew the job never reached the server: it throws as it is, neither lost nor started, and stops
// nothing; once the page knew the job, the device may have it, so it may have run (lost and started, with signedOut
// for the words of the terminal). A stop by the
// reference that the server did not take is sent again (stopByRef). Any other request that fails throws its words.
export async function actOnDevice(device, { chat, from = 'model', to = '', tainted = [], job }, signal, onState = () => {}) {
  let id = null, state = 'queued';
  const ref = refOf(), online = !offlineNow();
  try {
    let a = await post('act', { device: device.id, chat, from, to, tainted, job, ref }, signal);
    while (!a.done) {
      id = a.job;
      if (a.state !== state || a.step != null) { state = a.state; onState(a.state, a.step); }
      a = await post('wait', { job: a.job, state: a.state, ...(a.step != null ? { step: a.step } : {}) }, signal);
      if (a.done && a.done.reason === 'lost' && state !== 'queued') throw Object.assign(new Error('the Sleutel server lost track of the job after the device had it'), { lost: true, started: true });
    }
    return a.done;
  } catch (e) {
    if (e.name === 'AbortError') {
      stopByRef(id ? [id] : [], ref);
      e.started = state !== 'queued' || !!e.inBody;
      e.state = state;
    } else if (e.cut) Object.assign(e, { lost: true, started: true });
    else if (e.notOurs && id) Object.assign(e, { lost: true, started: true, message: `the Sleutel server answered ${e.status}` });
    else if (e.unreached && id) Object.assign(e, { lost: true, started: true, message: 'the connection to the Sleutel server broke' });
    else if (e.auth && id) Object.assign(e, { auth: false, signedOut: true, lost: true, started: true, message: 'the sign-in to this site ran out while Sleutel waited for the device' });
    else if ((e.unreached && online) || (e.notOurs && e.status >= 500 && ![521, 523, 525, 526].includes(e.status))) {
      stopByRef([], ref);
      Object.assign(e, { lost: true, started: true, message: e.unreached ? 'the connection broke while the command was being sent' : `the Sleutel server answered ${e.status} while the command was being sent` });
    }
    throw e;
  }
}

// A download of a file the AI wrote in <folder>/Sleutel out of a device, or read there and found no text (design
// device-control P11): the server asks the device for it as a read for the person's browser (/api/paired/download),
// which the device decides by its own terms (it may ask), then gives its bytes once (/api/paired/fetch). Gives { blob, name } or { no: the device's answer } (as a
// job's: denied, timeout, offline, refused with its reason and words). onState hears the states as actOnDevice's does.
export async function downloadFromDevice(device, { chat, to = '', folder, path }, signal, onState = () => {}) {
  let a = await post('download', { device: device.id, chat, to, folder, path }, signal), state = 'queued';
  while (!a.done) {
    if (a.state !== state) { state = a.state; onState(a.state); }
    a = await post('wait', { job: a.job, state: a.state }, signal);
  }
  if (a.done.status !== 'done' || !a.done.file) return { no: a.done };
  let res;
  try {
    res = await fetch('/api/paired/fetch', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal,
      headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify({ job: a.done.file.job }) });
  } catch (e) { if (signal && signal.aborted) throw aborted(); throw new Error(offlineNow() ? 'this device is offline' : 'the Sleutel server could not be reached'); }
  // The sign-in page in the place of the bytes is a sign-in that ran out, as post() has it; a page or the API's bare
  // words in their place is no proper answer; the server's own sentence says why ('This file is no longer on…').
  if (redirected(res)) throw signedOut();
  if (!res.ok) {
    let j = null; try { j = await res.json(); } catch {}
    if (apiSignedOut(res, j)) throw signedOut();
    const said = j && typeof j === 'object' && typeof j.error === 'string' ? j.error : null;
    return { no: { status: 'failed', words: sentenceOf(said) ? said : j && res.status < 500 ? refused(res.status) : improper(res.status) } };
  }
  return { blob: await res.blob(), name: a.done.file.name };
}

// What a job for the device key says the chat has read from outside it (design device-control 2.6), from the chat as it
// is stored, this reply included: 'sandbox' (the output of a sandbox), 'device' (the output or screen of another paired
// device), 'web' (a web search or a tool the service ran itself, the pages it cited, a page Sleutel read for a link in a
// message, a reply of a scheduled task that searched the web) and 'files' (a file or picture attached to the chat, the passages of the
// project's files that went along with a reply), in that order. The device then never runs the job under
// a standing grant: such text can carry instructions that are not the person's. Its own output does not count: a
// standing grant there already accepts what is on that device.
export const TAINTS = ['sandbox', 'device', 'web', 'files'];
export function tainted(chat, key) {
  const got = new Set(), list = chat && Array.isArray(chat.messages) ? chat.messages : [];
  // A file read through device_files counts as files below, not as the output of that device (files: false).
  for (const k of seenBefore(chat, undefined, { files: false })) if (k !== key) got.add(kindOf(k) === 'device' ? 'device' : 'sandbox');
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    if ((Array.isArray(m.steps) && m.steps.some(st => st && (st.t === 'search' || st.t === 'tool'))) || (Array.isArray(m.sources) && m.sources.length)) got.add('web');
    // A scheduled task runs at the service, with web search unless the task has it off, and its reply keeps sources only
    // when the model cited a page: a task's reply counts as the web unless it says the task searched nothing (web: false,
    // api/lib/tasks.js). One written before it said so counts (once too often for a task with web search off, never once
    // too few), and so does one the person edited, which lost the task's mark and keeps web: true (chat/versions.js
    // editedReply). The passages of the project's files go in the system text of a reply (features/kb.js knowledgeNote), as
    // an attached file would; its step is marked kb, and that of an older chat says so in its words, as
    // features/memory.js outsideOf reads them.
    if (m.role === 'assistant' && ((m.task && m.web !== false) || m.web === true)) got.add('web');
    if (Array.isArray(m.steps) && m.steps.some(st => st && (st.kb === true || (st.t === 'route' && /^Used \d+ passages? from the project files$/.test(st.label || ''))))) got.add('files');
    // What the chat read through device_files (a listing, a file's text) taints as files the jobs of every other device
    // (design device-control P11, decision 7), as an attached file does; never those of the device it came from.
    if (Array.isArray(m.steps) && m.steps.some(st => st && st.t === 'files' && st.read === true && st.computer !== key)) got.add('files');
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (!b || typeof b !== 'object') continue;
      if (b.web) got.add('web');
      else if (b.fileName || b.stored || b.type === 'image' || b.type === 'document') got.add('files');
    }
  }
  return TAINTS.filter(t => got.has(t));
}

// What looks encoded to the privacy mask, which then cannot vouch for it (§5.2): a run of 64 or more characters of hex,
// or of base64 (with + and /, or - and _) that mixes small and capital letters and digits. A long path is no such run:
// its slashes come too often. The tools that encode wrap what they print (base64 at 76 or -w N, xxd -p at 60), so lines
// of such characters, each as long as the first but the last, are one run; and a dump spaces the bytes out (xxd,
// hexdump, od), which counts as 32 bytes of hex do (dumped).
const RUN_LINE = /^[A-Za-z0-9+/_=-]{16,}$/;
function unwrapped(t) {
  const out = []; let block = [];
  const flush = () => { if (block.length) out.push(block.join('')); block = []; };
  for (const l of t.split(/\r?\n/)) {
    const run = RUN_LINE.test(l);
    if (!(run && block.length && block[block.length - 1].length === block[0].length && l.length <= block[0].length)) flush();
    (run ? block : out).push(l);
  }
  flush();
  return out.join('\n');
}
// A line of a hex dump has 8 or more groups of 2 or 4 hex digits once its offset and its column of text are left out;
// 32 bytes of such lines in a row, with a letter a to f among them (a table of numbers has none), are a dump. od's own
// forms (od, od -b, od -c) start with its offset of 7 octal digits: two such lines in a row are one.
const HEX_GROUP = /(?:^|\s)([0-9a-fA-F]{4}|[0-9a-fA-F]{2})(?=\s|$)/g;
const OD_LINE = /^[0-7]{7}((\s+[0-7]{6}){4,}|(\s+[0-7]{3}){8,}|(\s+(\\.|[0-7]{3}|\S)){8,})\s*$/;
function dumped(t) {
  let bytes = 0, letters = false, od = 0;
  for (const l of t.split(/\r?\n/)) {
    od = OD_LINE.test(l) ? od + 1 : 0;
    if (od >= 2) return true;
    const body = l.replace(/^\s*[0-9a-fA-F]{6,8}:?\s/, ' ').replace(/\s\|.*\|\s*$/, ' '), groups = [...body.matchAll(HEX_GROUP)].map(m => m[1]);
    if (groups.length < 8) { bytes = 0; letters = false; continue; }
    bytes += groups.reduce((n, g) => n + g.length / 2, 0);
    letters = letters || groups.some(g => /[a-fA-F]/.test(g));
    if (bytes >= 32 && letters) return true;
  }
  return false;
}
export function looksEncoded(text) {
  const t = String(text || '');
  if (dumped(t)) return true;
  for (const m of unwrapped(t).matchAll(/[A-Za-z0-9+/_=-]{64,}/g)) {
    const s = m[0];
    if (/^[0-9a-fA-F]{64,}$/.test(s)) return true;
    if ((s.match(/\//g) || []).length / s.length < 0.05 && /[0-9]/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s)) return true;
  }
  return false;
}

const KIND_WORDS = { run: ['running commands', 'Running commands'], screenshot: ['seeing the screen', 'Seeing the screen'], batch: ['using the mouse and keyboard', 'Using the mouse and keyboard'],
  files: ['files', 'Files'] };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cut = (t, max) => (t.length <= max ? t : t.slice(0, Math.floor(max * 0.55)) + `\n… [${t.length - max} characters left out] …\n` + t.slice(-Math.floor(max * 0.4)));
// The texts of a result that is not a command's output (§4.6): { text } for the model, and for the step its label and
// the line under it (error). name: the device as the model knows it (masked under the privacy mask); shown: as the
// person does; at(t): how a time is written. null for a command that ran (status done).
export function refusalOf(r, { name, shown = name, act = 'run', at = t => String(t) } = {}) {
  const status = r && typeof r === 'object' ? r.status : 'failed', reason = r && r.reason, kind = KIND_WORDS[act] || KIND_WORDS.run;
  const said = (label, error, text) => ({ label, error, text });
  if (status === 'done') return null;
  if (status === 'denied') return said(`Not allowed on “${shown}”`, 'You did not allow it on the device', `The user did not allow this on the device “${name}”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.`);
  // The time the question waits is the person's own setting on the device, so the text names none.
  if (status === 'timeout') return said(`No answer on “${shown}”`, 'Nobody answered the question on the device', `Not done: nobody answered the question on the device “${name}” in time. Tell the user they can answer on the device, or allow this chat for a while.`);
  if (status === 'offline') {
    const seen = Number.isFinite(r.seen) && r.seen > 0 ? ` (last seen ${at(r.seen)})` : '';
    return said(`“${shown}” is offline`, `Not connected to Sleutel${seen}`, `Not done: the device “${name}” is not connected to Sleutel right now${seen}. Tell the user.`);
  }
  if (status === 'busy') return said(`“${shown}” is busy`, 'Too many requests wait for that device', `Not done: the device “${name}” has too many requests waiting. Wait for the earlier ones.`);
  if (reason === 'unpaired') return said(`“${shown}” was unpaired`, 'Unpaired: its commands cannot run', `Not done: the device “${name}” was unpaired.`);
  if (reason === 'cloned') return said(`Two programs answer as “${shown}”`, `Two programs answer as “${shown}”. Unpair it, then pair it again.`, `Not done: two programs answer as the device “${name}”, so Sleutel sends it nothing. Tell the user to unpair it and pair it again.`);
  if (reason === 'paused-all') return said('Paused in Sleutel', 'All your paired devices are paused in Sleutel\'s settings', 'Not done: the user paused all their devices in Sleutel\'s settings.');
  if (reason === 'paused') return said(`Paused on “${shown}”`, 'Sleutel is paused on that device', `Not done: Sleutel is paused on the device “${name}”. Tell the user; they can resume it there.`);
  if (reason === 'off') return said(`Not allowed on “${shown}”`, `${kind[1]} is off on that device`, `Not done: ${kind[0]} is turned off on the device “${name}”. Only the user can turn it on, on the device itself.`);
  if (reason === 'restarted') return said(`“${shown}” restarted`, 'The Sleutel client there ended while this ran, and started again paused', `Not done: the Sleutel client on “${name}” ended while this ran, and started again paused. Tell the user; they can resume it there.`);
  // A device that cannot tell whether its screen is locked refuses the mouse and keyboard as locked, and says so.
  if (reason === 'locked' && typeof r.words === 'string' && r.words.startsWith('the client cannot tell'))
    return said(`Not done on “${shown}”`, 'The device cannot tell whether its screen is locked', `Not done: the device “${name}” cannot tell whether its screen is locked, so it does not use the mouse and keyboard. Tell the user.`);
  if (reason === 'locked') return said(`The screen of “${shown}” is locked`, 'The screen is locked', `Not done: the screen of “${name}” is locked. Only the user can unlock it.`);
  if (reason === 'refused-by-os') {
    const os = r.os === 'macos' ? 'macOS' : r.os === 'android' ? 'Android' : 'the desktop', words = r.words ? `: ${r.words}` : '';
    return said(`Refused by ${os === 'the desktop' ? 'the desktop' : os} on “${shown}”`, `Refused by ${os}${words}`, `Not done: ${os} refused this on “${name}”${words}. Tell the user how to allow it there.`);
  }
  if (status === 'stopped') return said(`Stopped on “${shown}”`, 'Stopped on the device', `Stopped on the device “${name}” before it ended. Tell the user.`);
  if (reason === 'lost') return said(`Command failed on “${shown}”`, 'Sleutel lost track of it on the way', `Not done: Sleutel lost track of this command on its way to “${name}”. Try again in a moment.`);
  if (reason === 'expired') return said(`Command not run on “${shown}”`, 'It reached the device too late', `Not done: the device “${name}” got this too late and did not run it. Try again.`);
  const why = typeof reason === 'string' && reason ? ` (${reason})` : '';
  return said(`Command not run on “${shown}”`, `The device did not run it${why}`, `Not done: the device “${name}” did not run this${why}. Tell the user.`);
}
// A command that ran (status done): what the step shows and what the model gets, before the privacy mask. output: what
// the device posted ({ text, exit, ms, timedOut, clipped, hidden, left, binary }). notes: the step's note, line by line.
export function outputOf(r, { name, shown = name } = {}) {
  const o = r && r.output && typeof r.output === 'object' ? r.output : {}, text = typeof o.text === 'string' ? o.text : '';
  const left = Number.isSafeInteger(o.left) && o.left > 0 ? o.left : 0, hidden = Number.isSafeInteger(o.hidden) && o.hidden > 0 ? o.hidden : 0;
  const notes = [left ? `${plural(left, 'program it started is', 'programs it started are')} still running on “${shown}”` : '', hidden ? `${plural(hidden, 'value', 'values')} hidden on the device` : '',
    o.binary ? 'What it printed is not all text' : ''].filter(Boolean);
  const model = [`exit code: ${Number.isSafeInteger(o.exit) ? o.exit : 'unknown'}${o.timedOut ? ' (stopped because it took too long)' : ''}`,
    '--- output (stdout and stderr) ---', cut(text, 16000) + (o.clipped ? '\n[output was cut off on the device]' : ''),
    hidden ? `(${plural(hidden, 'value that looked like a key or a token was', 'values that looked like keys or tokens were')} hidden on the device.)` : '',
    left ? `(${plural(left, 'program it started is', 'programs it started are')} still running on “${name}”.)` : ''].filter(Boolean).join('\n');
  return { text, model, exit: Number.isSafeInteger(o.exit) ? o.exit : null, ms: Number.isSafeInteger(o.ms) ? o.ms : null, timedOut: !!o.timedOut, binary: !!o.binary, clipped: !!o.clipped,
    note: notes.join(' · '), notes };
}
// A line typed in Sleutel's terminal on the device (design device-control P3c): what the terminal shows of the answer.
// text: what it printed, ending on a new line; lines: what else the person should know, each a line of its own in the
// terminal (as sandbox/terminal.js writes them for a sandbox). A refusal is said as under the step of a model's command:
// the terminal names the device in its title. Nothing of it goes to a service, so nothing is masked here.
export function terminalOf(r, { shown = 'the device', at } = {}) {
  const no = refusalOf(r, { name: shown, shown, at });
  if (no) return { text: '', lines: [no.error] };
  const out = outputOf(r, { name: shown, shown }), text = out.text && !out.text.endsWith('\n') ? out.text + '\n' : out.text;
  return { text, lines: [out.clipped ? 'the output was cut off on the device' : '',
    out.timedOut ? 'stopped: it took longer than 90 seconds' : out.exit ? `exit code ${out.exit}` : '', ...out.notes].filter(Boolean) };
}

// The question under a step whose output waits for an OK under the privacy mask (§5.2), and what the model gets when the
// person keeps it.
export const HOLD_WORDS = {
  putBack: 'This command used private values; what it printed may hold them in a form the privacy mask cannot find.',
  encoded: 'This output holds text that looks encoded, which the privacy mask cannot read.',
  ask: service => `Send the output to ${service}?`,
  kept: '[The output was not sent: the privacy mask is on, and the user chose not to send it. Ask them, or go on without it.]',
  // A file read on the device (design device-control P11), held back for the same reasons as an output.
  filesBack: 'A command or a file on this device used private values in this reply; what this file holds may show them in a form the privacy mask cannot find.',
  filesEncoded: 'This file holds text that looks encoded, which the privacy mask cannot read.',
  filesAsk: service => `Send what the file holds to ${service}?`,
  filesKept: '[What the file holds was not sent: the privacy mask is on, and the user chose not to send it. Ask them, or go on without it.]',
};

/* ---- the screen of a device (design device-control 1.7, 2.3, 4.6; build step P5) ---- */
// What each step of a screen job came to, from the result the device posted (PROTOCOL.md: a screenshot job brings its
// image, a batch its steps up to the one that ended it): for each step the text the model gets, whether it failed (the
// format then answers the later calls of the toolset with its own words, and the page sends none of them), its picture,
// the size of the screen it shows (px: a screenshot is the space the next coordinates are in, a zoom is not), the label
// of its step and the line under it, and timeout for a question nobody answered (§2.4 counts them). steps: as they were
// sent ({ action, kind, ... }, paired/actions.js normalize); ctx: { name: the device as the model knows it, shown: as the
// person does, toolset: Claude's computer toolset (its actions say OK, the neutral tool's Done.), at }.
const ACTED = { screen: ['seeing the screen', 'Seeing the screen'], input: ['using the mouse and keyboard', 'Using the mouse and keyboard'] };
const LATER_NO = 'Not done: an earlier action in this turn was not allowed.';
// words: the text holds words of the device's own (an app's name, what its OS said), which sandbox/tool.js hides secrets
// in and masks under the privacy mask, as it does an output.
function stepRefusal(s, step, k, ctx) {
  const { name, shown } = ctx, app = typeof s.text === 'string' && s.text.trim() ? s.text.trim().slice(0, 80) : '', said = (label, line, text) => ({ label, line, text, ...(app ? { words: true } : {}) });
  const where = step.coordinate || step.start_coordinate ? 'at that point' : 'in front';
  switch (s.reason) {
    case 'changed': return said(`The screen changed on “${shown}”`, 'Another app is there than the one you allowed',
      `Stopped before step ${k + 1}: the app ${where} on “${name}” ${app ? `is now “${app}”, not the one the user allowed` : 'is not the one the user allowed'}. Take a new screenshot; the next actions ask again.`);
    case 'own': return said('Not in Sleutel\'s own window', 'A window of the Sleutel client itself', 'Not done: that is a window of the Sleutel client itself, which Sleutel never clicks or types in. Only the user answers it.');
    case 'takeover': return said(`You took over on “${shown}”`, 'You used the mouse or keyboard there', `Stopped: the user took over the mouse or keyboard on “${name}”. Take a new screenshot before you go on, or ask the user.`);
    case 'blanked': return said(`Not in “${app || 'that app'}”`, 'An app the device keeps out of Sleutel\'s reach', `Not done: the user does not let Sleutel use “${app || 'that app'}” on this device.`);
    case 'terminal': return said(`Not in a terminal on “${shown}”`, 'Typing there would run commands, and running commands is off', `Not done: typing into “${app || 'a terminal'}” would run commands, and running commands is turned off on the device “${name}”.`);
    case 'not-in-apps': return said('Not in the allowed apps', 'Allowed without asking only in other apps', `Not done: the user allows Sleutel on “${name}” without asking only in some apps${app ? `; this is “${app}”` : ''}. Ask the user.`);
    case 'batch-time': return said(`Stopped on “${shown}”`, 'The actions ran longer than 60 seconds', `Stopped: these actions on “${name}” ran longer than 60 seconds.`);
    case 'server-lost': return said(`Stopped on “${shown}”`, 'The device could not reach the Sleutel server', `Stopped: “${name}” could not reach Sleutel's server, so the actions stopped.`);
    case 'secure-desktop': case 'elevated': return said('Windows does not allow this here', 'The window there runs as administrator, or Windows shows a security prompt',
      `Not done: the window there on “${name}” runs as administrator (or Windows shows a security prompt), and Sleutel cannot use the mouse or keyboard there. Ask the user to do this step themselves.`);
    case 'off': { const [kind, Kind] = ACTED[step.kind === 'screen' ? 'screen' : 'input'];
      return said(`Not allowed on “${shown}”`, `${Kind} is off on that device`, `Not done: ${kind} is turned off on the device “${name}”. Only the user can turn it on, on the device itself.`); }
    case 'no-screen': case 'no-input': return said(`Not done on “${shown}”`, 'The Sleutel client there cannot do this',
      `Not done: the Sleutel client on “${name}” cannot ${s.reason === 'no-screen' ? 'see its screen' : 'use its mouse and keyboard'}. Tell the user.`);
  }
  // A step the device could not do, or a batch it did not take, with its own words of why (PROTOCOL.md, A batch). They
  // are text: the step draws them as such, and sandbox/tool.js hides secrets in them and masks them (words).
  const why = typeof s.words === 'string' && s.words.trim() ? s.words.trim().slice(0, 300) : '';
  if (why && (s.status === 'failed' || s.reason === 'bad-job' || s.reason === 'too-many-keys'))
    return { label: `Not done on “${shown}”`, line: why, text: `Not done on “${name}”: ${why}`, words: true };
  const no = refusalOf({ ...s, status: s.status === 'done' ? 'failed' : s.status }, { name, shown, act: step.kind === 'screen' ? 'screenshot' : 'batch', at: ctx.at });
  // Its words are those of a command; here they are about actions on the screen.
  return { label: no.label.replace(/^Command (?:failed|not run) on/, 'Not done on'), line: no.error, text: no.text.replace(/\bthis command\b/g, 'these actions'), ...(s.words ? { words: true } : {}) };
}
// A step that a pause, or its kind turned Off, on the device stopped (stopped, with reason paused or off): it may have
// done part of its work (a type step part of its text), so it was stopped, not "not done"; or none, as the device says
// stopped also of a step whose question was still open, or that had not begun. Its text says both, and what the user
// can do there. Off names the kind of the step, as the device stops a step for Off only when its own kind was turned off.
function stoppedThere(s, step, { name, shown }) {
  const [kind, Kind] = ACTED[step.kind === 'screen' ? 'screen' : 'input'];
  const [what, line, then] = s.reason === 'paused' ? ['Sleutel was paused', 'Sleutel was paused there', 'Tell the user; they can resume it there.']
    : [`${kind} was turned off`, `${Kind} was turned off there`, 'Only the user can turn it on, on the device itself.'];
  return { label: `Stopped on “${shown}”`, line: `${line} before the action ended`,
    text: `Stopped on “${name}”: ${what} on that computer before the action ended; it may not have been done at all, or only in part. ${then}` };
}
const pictureOf = i => (i && typeof i === 'object' && typeof i.data === 'string' && i.data && Number.isInteger(i.w) && Number.isInteger(i.h) ? { type: i.type, data: i.data, w: i.w, h: i.h } : null);
const at2 = p => `${p[0]}, ${p[1]}`;
// A picture whose bytes are not of the size the device gave (chat/vision.js imageSize), or no picture of its type, is not
// sent: the service could refuse the whole request for it, and the coordinates of the next actions would be off. It is
// no error: the device did this step and the later ones, which keep what they came to (an error would have Claude's
// toolset told that they were not executed).
function wrongPicture(pic, step, ctx) {
  const real = imageSize(pic.type, pic.data), what = step.action === 'zoom' ? 'the closer look' : 'the screenshot', after = 'The other actions of this turn went as their results say.';
  if (real && real[0] === pic.w && real[1] === pic.h) return null;
  const said = (text, note) => ({ text, error: false, picture: null, label: `No picture from “${ctx.shown}”`, line: '', note });
  return real ? said(`Not sent: ${what} from “${ctx.name}” says it is ${pic.w}×${pic.h}, but its picture is ${real[0]}×${real[1]}. Tell the user that the Sleutel client sent a screenshot whose size is wrong. ${after}`, 'Not sent: the picture is not the size the device gave')
    : said(`Not sent: ${what} from “${ctx.name}” is no picture Sleutel can read. Tell the user that the Sleutel client sent a screenshot that cannot be read. ${after}`, 'Not sent: Sleutel cannot read the picture');
}
function doneOf(s, step, ctx, image) {
  const { name } = ctx, d = describe(step, { name: ctx.shown }), ok = text => ({ text, error: false, picture: null, label: d.label, line: '' });
  if (step.action === 'screenshot' || step.action === 'zoom') {
    const pic = pictureOf(image);
    // A picture that is no longer on the Sleutel server: the page asked for the answer more than a minute after the
    // server first gave it (api/lib/paired.js keeps its type and size only, gone). The device did send one.
    if (!pic && image && typeof image === 'object' && image.gone === true)
      return { text: `Not done: the screenshot from “${name}” is no longer on the Sleutel server, as its answer came too late. Take a new screenshot.`, error: true, picture: null, label: `No picture from “${ctx.shown}”`, line: 'The picture was no longer on the Sleutel server' };
    if (!pic) return { text: `Not done: the device “${name}” sent no picture. Take a new screenshot.`, error: true, picture: null, label: `No picture from “${ctx.shown}”`, line: 'The device sent no picture' };
    const wrong = wrongPicture(pic, step, ctx);
    if (wrong) return wrong;
    if (step.action === 'zoom') return { ...ok(`A closer look at ${at2(step.region)} to ${at2(step.region.slice(2))} of the screen of “${name}”, ${pic.w}×${pic.h}. Coordinates stay those of the last screenshot.`), picture: pic };
    return { text: `Screenshot of “${name}”, ${pic.w}×${pic.h}.`, error: false, picture: pic, px: [pic.w, pic.h], label: d.label, line: '' };
  }
  if (step.action === 'cursor_position') return ok(typeof s.text === 'string' && /^\d{1,5}, \d{1,5}$/.test(s.text.trim()) ? s.text.trim() : ctx.toolset ? 'OK' : 'Done.');
  if (step.action === 'screen_text') return { ...ok(typeof s.text === 'string' ? s.text.slice(0, 16000) : ''), words: true };
  return ok(ctx.toolset ? 'OK' : 'Done.');
}
export function screenOutcomes(steps, r, ctx) {
  const res = r && typeof r === 'object' ? r : { status: 'failed' }, list = Array.isArray(res.steps) ? res.steps : null;
  const out = [];
  let ended = '';                                       // 'no' after a No (or no answer), 'failed' after any other end
  steps.forEach((step, k) => {
    if (ended) {
      out.push({ text: ctx.toolset ? LATER.toolset : ended === 'no' ? LATER_NO : LATER.screen, error: true, picture: null, label: `Not done on “${ctx.shown}”`, line: 'Not done: an earlier action of this turn did not go through' });
      return;
    }
    // A job the device did not run as a batch (offline, refused, a screenshot job that was not done): the first step
    // says why, the others that they were not done.
    if (!list && !(res.status === 'done' && step.action === 'screenshot' && steps.length === 1)) {
      const no = res.status === 'denied' || res.status === 'timeout' ? refusalOf(res, { name: ctx.name, shown: ctx.shown, at: ctx.at }) : null;
      const why = no ? { label: no.label, line: no.error, text: no.text } : stepRefusal({ ...res, status: res.status === 'done' ? 'failed' : res.status }, step, k, ctx);
      out.push({ text: why.text, error: true, picture: null, label: why.label, line: why.line, ...(why.words ? { words: true } : {}), ...(res.status === 'timeout' ? { timeout: true } : {}) });
      ended = res.status === 'denied' || res.status === 'timeout' ? 'no' : 'failed';
      return;
    }
    const s = list ? list[k] : { status: 'done', image: res.image };
    if (!s || typeof s !== 'object') {
      // The answer stops before this step without a word for it: the job's own end says why, else that is not known.
      const why = res.status !== 'done' ? stepRefusal({ ...res, status: res.status }, step, k, ctx)
        : { label: `Not done on “${ctx.shown}”`, line: 'The device did not say how this went', text: `Not done: the device “${ctx.name}” did not say how this went. Take a new screenshot.` };
      out.push({ text: why.text, error: true, picture: null, label: why.label, line: why.line, ...(why.words ? { words: true } : {}) });
      ended = 'failed';
      return;
    }
    if (s.status === 'done') { out.push(doneOf(s, step, ctx, s.image)); return; }
    if (s.status === 'denied' || s.status === 'timeout') {
      const no = refusalOf({ status: s.status }, { name: ctx.name, shown: ctx.shown, at: ctx.at });
      out.push({ text: no.text, error: true, picture: null, label: no.label, line: no.error, ...(s.status === 'timeout' ? { timeout: true } : {}) });
      ended = 'no';
      return;
    }
    // Stopped there while it ran (60 seconds, the server lost, stopped on the device): it may have clicked or typed in
    // part, so its step says it was stopped (sandbox/tool.js), as one the reply stopped does. A takeover says so itself.
    const there = s.status === 'stopped' && s.reason !== 'takeover';
    const why = there && (s.reason === 'paused' || s.reason === 'off') ? stoppedThere(s, step, ctx) : stepRefusal(s, step, k, ctx);
    out.push({ text: why.text, error: true, picture: null, label: why.label, line: why.line, ...(why.words ? { words: true } : {}), ...(there ? { stopped: true } : {}) });
    ended = 'failed';
  });
  return out;
}
// The question under a screenshot that waits for Send under the privacy mask (design 5.3), and what the model gets when
// the person keeps it.
export const SHOT_WORDS = {
  ask: service => `Send this screenshot to ${service}? The privacy mask cannot hide what is in a picture.`,
  kept: '[The screenshot was not sent: the privacy mask is on, and the user chose not to send pictures of their screen. Ask them, or work with commands.]',
  note: service => `Not sent to ${service}: you chose not to send it`,
};
