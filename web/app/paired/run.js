// A command of the model on one of the user's paired devices (design device-control 1.5, 2.4, 4.6, 5.2): the job sent
// through the server's relay (/api/paired/act and /wait, Stop with /stop), how far it is while it waits, and what the
// result says to the model and in the step. The device decides whether anything runs; the page only asks it and shows
// what it answered. sandbox/tool.js runs the call (the page's own question, the steps, the privacy mask) with these.
import { kindOf, seenBefore } from '../core/computers.js';

const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
async function post(route, body, signal) {
  let res;
  try {
    res = await fetch('/api/paired/' + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal,
      headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) });
  } catch (e) { if (signal && signal.aborted) throw aborted(); throw new Error('the Sleutel server could not be reached'); }
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || typeof j !== 'object') throw new Error(j && typeof j.error === 'string' ? j.error : `the Sleutel server answered ${res.status}`);
  return j;
}
// Sends a job to a device and waits for its result, which it gives ({ status, … } as PROTOCOL.md says, or the server's
// own: offline, busy, refused, failed). onState(state, step) hears 'queued', 'asking' and 'running' as the device says
// them. Stop (signal) ends the request, which the server takes as a cancel too, and says so with /stop as well; it
// throws an AbortError then, with started: the job had reached the device. A request that fails throws its words.
export async function actOnDevice(device, { chat, from = 'model', to = '', tainted = [], job }, signal, onState = () => {}) {
  let id = null, state = 'queued';
  try {
    let a = await post('act', { device: device.id, chat, from, to, tainted, job }, signal);
    while (!a.done) {
      id = a.job;
      if (a.state !== state || a.step != null) { state = a.state; onState(a.state, a.step); }
      a = await post('wait', { job: a.job, state: a.state, ...(a.step != null ? { step: a.step } : {}) }, signal);
    }
    return a.done;
  } catch (e) {
    if (e.name === 'AbortError' && id) post('stop', { jobs: [id] }).catch(() => {});
    if (e.name === 'AbortError') e.started = state !== 'queued';
    throw e;
  }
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
  for (const k of seenBefore(chat)) if (k !== key) got.add(kindOf(k) === 'device' ? 'device' : 'sandbox');
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    if ((Array.isArray(m.steps) && m.steps.some(st => st && (st.t === 'search' || st.t === 'tool'))) || (Array.isArray(m.sources) && m.sources.length)) got.add('web');
    // A scheduled task runs at the service, with web search unless the task has it off, and its reply keeps sources only
    // when the model cited a page: a task's reply counts as the web unless it says the task searched nothing (web: false,
    // api/lib/tasks.js). One written before it said so counts (once too often for a task with web search off, never once
    // too few). The passages of the project's files go in the system text of a reply (features/kb.js knowledgeNote), as
    // an attached file would; its step is marked kb, and that of an older chat says so in its words, as
    // features/memory.js outsideOf reads them.
    if (m.role === 'assistant' && m.task && m.web !== false) got.add('web');
    if (Array.isArray(m.steps) && m.steps.some(st => st && (st.kb === true || (st.t === 'route' && /^Used \d+ passages? from the project files$/.test(st.label || ''))))) got.add('files');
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
  if (status === 'timeout') return said(`No answer on “${shown}”`, 'Nobody answered the question on the device', `Not done: nobody answered the question on the device “${name}” within 60 seconds. Tell the user they can answer on the device, or allow this chat there for a while.`);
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
};
