// Reading a reply while it is written: a stream of server-sent events, cut into frames, each handed on as JSON; and how
// a reply waits and keeps watch meanwhile (chat/send.js runAssistant): a busy service is asked again after a wait, and
// a stream that goes silent is noticed. Nothing here touches the page, so Node can load and test it.

// How patient a reply is. busy: the waits before a busy service is asked again (one per wait; then the error stands);
// most: the longest wait in seconds a service may ask for (retry-after), longer is no wait but the error; silent: how
// long a stream may say nothing, per request format, and for a model on this computer (which reads a long prompt
// first); late: a timer that comes this much later than it was due (a frozen or throttled tab) waits that long once
// more before the silence counts; pauses: how often a turn that paused is taken up again. A test may change these.
export const PATIENCE = { busy: [2000, 6000, 15000], most: 60, silent: { anthropic: 90e3, responses: 300e3, chat: 300e3, local: 600e3 }, late: 5000, pauses: 6 };

// A service that is busy for a moment: 429 (too many requests), 503 (unavailable), 529 (overloaded). A 429 that names
// the quota, billing, credit or spending is a limit of the account, which no wait cures (OpenAI answers a used-up
// account with 429 too).
export const busyOf = e => !!e && [429, 503, 529].includes(e.status) && !(e.status === 429 && /quota|billing|credit|spend/i.test(e.message || ''));
// How long to wait before the k-th time a busy service is asked again (k from 0), in ms: what the service asked for
// (e.retryAfter, in seconds; chat/api.js apiError) when that is at most PATIENCE.most, else the next of PATIENCE.busy.
// null: do not ask again (no wait left, or the service asked for a longer one): the error stands.
export function busyWait(e, k) {
  if (k >= PATIENCE.busy.length) return null;
  const s = e && e.retryAfter;
  if (typeof s === 'number' && s >= 0) return s <= PATIENCE.most ? Math.round(s * 1000) : null;
  return PATIENCE.busy[k];
}
// A wait that the reply's Stop ends at once: resolves after ms, rejects with an AbortError the moment signal aborts
// (at once when it already has).
export function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stopped = () => Object.assign(new Error('The wait was stopped.'), { name: 'AbortError' });
    if (signal && signal.aborted) { reject(stopped()); return; }
    const off = () => { clearTimeout(timer); reject(stopped()); };
    const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', off); resolve(); }, ms);
    if (signal) signal.addEventListener('abort', off, { once: true });
  });
}
// The watchdog of one request: onSilent() once, when nothing came for ms. poke() says something came (it only notes the
// time: the one timer, when it fires, waits again for what is left); stop() ends the watch. A timer that fires more than
// PATIENCE.late after it was due (the tab was frozen or throttled, and what came meanwhile may not have been read yet)
// waits PATIENCE.late once more before the silence counts. clock: for a test.
export function silence(ms, onSilent, clock = { now: () => Date.now(), set: (f, t) => setTimeout(f, t), clear: t => clearTimeout(t) }) {
  let last = clock.now(), due = 0, timer = null, graced = false, over = false;
  const arm = wait => { due = clock.now() + wait; timer = clock.set(fire, wait); };
  function fire() {
    timer = null; if (over) return;
    const now = clock.now();
    if (now - due > PATIENCE.late && !graced) { graced = true; arm(PATIENCE.late); return; }
    const left = last + ms - now;
    if (left > 0) { graced = false; arm(left); return; }
    over = true; onSilent();
  }
  arm(ms);
  return {
    poke() { last = clock.now(); },
    stop() { over = true; if (timer != null) clock.clear(timer); timer = null; },
  };
}

// The events of a stream. Frames without data, frames that are no JSON and the closing "[DONE]" are skipped. poke() is
// called for every piece that comes (the watchdog above).
export async function readEvents(body, onEvent, poke = () => {}) {
  const handle = frame => {
    const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
    if (!data || data === '[DONE]') return;
    let ev; try { ev = JSON.parse(data); } catch { return; }
    onEvent(ev);
  };
  const reader = body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (!done) poke();
    buf = (buf + dec.decode(value || new Uint8Array(), { stream: !done })).replace(/\r\n/g, '\n');
    let cut;
    while ((cut = buf.indexOf('\n\n')) > -1) { const frame = buf.slice(0, cut); buf = buf.slice(cut + 2); handle(frame); }
    if (done) { if (buf.trim()) handle(buf); break; }
  }
}
