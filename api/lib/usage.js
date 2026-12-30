'use strict';
// What one answer of Claude used, read from its bytes as they pass the road to Claude (claude-route.js) on their way to the
// caller, for the ledger of the site's key (ledger.js). Of the answer nothing is kept but a few numbers, and of an answer
// that is not streamed its first 4 KiB and last 16 KiB.
const { StringDecoder } = require('string_decoder');

const STREAM = /^\s*text\/event-stream\s*(?:;|$)/i, JSON_TYPE = /^\s*application\/(?:[a-z0-9.+-]*\+)?json\s*(?:;|$)/i;
const MAX_LINE = 1024 * 1024;              // a line of a stream that grows past this is no event of Anthropic: it is dropped
const SMALL = 20 * 1024, HEAD = 4 * 1024, TAIL = 16 * 1024;
const MOST_OUT = 128000;                   // the most output tokens an answer can hold
// No count of tokens is larger than this: a number from elsewhere that is (1e300) is taken as this, so that what the ledger
// adds up stays an exact number.
const MOST = 1e9;
// The events that tell what an answer used; the others (ping, content_block_start, ...) are not parsed.
const COUNTED = new Set(['message_start', 'message_delta', 'content_block_delta']);
// The parts of a delta that are written out: a token is counted for every three of their characters while no total came.
const WRITTEN = ['text', 'thinking', 'partial_json'];

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(MOST, Math.round(v)) : 0);
const nothing = () => ({ in: 0, out: 0, cr: 0, cw: 0, cw1h: 0, searches: 0, fast: false, geo: false });

// Adds what a usage of Anthropic says to had: each number the larger of the two, because the numbers of a message_delta
// are totals of the answer so far (adding them would count twice). in is the input read neither from the cache nor
// written to it, cr what was read from it, cw what was written to it and cw1h the part of cw written for an hour. false
// when u is no usage.
function take(had, u) {
  if (!isObject(u)) return false;
  const made = isObject(u.cache_creation) ? u.cache_creation : {}, tools = isObject(u.server_tool_use) ? u.server_tool_use : {};
  had.in = Math.max(had.in, count(u.input_tokens));
  had.out = Math.max(had.out, count(u.output_tokens));
  had.cr = Math.max(had.cr, count(u.cache_read_input_tokens));
  had.cw = Math.max(had.cw, count(u.cache_creation_input_tokens));
  had.cw1h = Math.max(had.cw1h, count(made.ephemeral_1h_input_tokens));
  had.searches = Math.max(had.searches, count(tools.web_search_requests));
  if (u.speed === 'fast') had.fast = true;                 // fast mode, which costs twice
  if (u.inference_geo === 'us') had.geo = true;            // US-only inference, which costs 1.1 times
  return true;
}

// The object after the last "usage": of a text, by matching braces outside strings; null when there is none whole.
// Anthropic writes the usage after the content, so a usage in the content (a tool's input) is never the last.
function lastUsage(text) {
  const re = /"usage"\s*:\s*\{/g;
  let at = -1, m;
  while ((m = re.exec(text))) at = m.index + m[0].length - 1;
  if (at < 0) return null;
  for (let i = at, depth = 0, quoted = false; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '\\') i++; else if (ch === '"') quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) { try { return JSON.parse(text.slice(at, i + 1)); } catch { return null; } }
  }
  return null;
}

// A stream of events: read line by line as it comes, whatever the pieces (a line, or a character, cut in two).
function streamReader(now) {
  const decoder = new StringDecoder('utf8'), used = nothing();
  let pending = '', skipping = false, event = null, model = null, startedAt = null, chars = 0, whole = false, read = false;
  function line(text) {
    if (text === '') { event = null; return; }                       // the end of an event
    if (text.startsWith('event:')) { event = text.slice(6).trim(); return; }
    if (!text.startsWith('data:') || (event !== null && !COUNTED.has(event))) return;
    let ev; try { ev = JSON.parse(text.slice(5)); } catch { return; }      // what is no JSON is passed over
    if (!isObject(ev)) return;
    const kind = event !== null ? event : ev.type;
    if (kind === 'message_start' && isObject(ev.message)) {
      if (model === null && typeof ev.message.model === 'string') model = ev.message.model;
      if (startedAt === null) startedAt = now();
      take(used, ev.message.usage); read = true;
    } else if (kind === 'message_delta') {
      if (take(used, ev.usage)) whole = read = true;
    } else if (kind === 'content_block_delta' && isObject(ev.delta)) {
      for (const k of WRITTEN) if (typeof ev.delta[k] === 'string') chars += ev.delta[k].length;
    }
  }
  return {
    piece(buf) {
      let text = decoder.write(buf);
      while (text) {
        const nl = text.indexOf('\n');
        if (nl < 0) {
          if (skipping) return;
          pending += text;
          if (pending.length > MAX_LINE) { pending = ''; skipping = true; }
          return;
        }
        const full = pending + text.slice(0, nl), dropped = skipping || full.length > MAX_LINE;
        pending = ''; text = text.slice(nl + 1);
        if (dropped) { skipping = false; event = null; continue; }
        line(full.endsWith('\r') ? full.slice(0, -1) : full);
      }
    },
    // An answer cut off before its message_delta counts as output the most of: what message_start said, a token for
    // every three characters that came, and a token for every 20 ms since message_start, as thinking is billed while
    // nothing of it shows (display omitted, or a summary that comes only when the block ends).
    result() {
      const ran = startedAt === null ? 0 : Math.max(0, now() - startedAt);
      const out = whole ? used.out : Math.min(MOST_OUT, Math.max(used.out, Math.ceil(chars / 3), Math.ceil(ran / 20)));
      return { model, usage: { ...used, out }, whole, read };
    },
  };
}

// A whole JSON answer: parsed whole when it is small; of a large one only the head (for its model) and the tail (for its
// usage, which comes last) are kept. Nothing readable: a token for every three bytes that came.
function jsonReader() {
  let small = [], size = 0, head = null, tail = null;
  return {
    piece(buf) {
      size += buf.length;
      if (small) {
        small.push(buf);
        if (size <= SMALL) return;
        const all = Buffer.concat(small);
        head = Buffer.from(all.subarray(0, HEAD)); tail = Buffer.from(all.subarray(all.length - TAIL)); small = null;
      } else tail = buf.length >= TAIL ? Buffer.from(buf.subarray(buf.length - TAIL)) : Buffer.concat([tail.subarray(buf.length), buf]);
    },
    result() {
      let model = null, usage = null;
      if (small) {
        let j = null; try { j = JSON.parse(Buffer.concat(small).toString('utf8')); } catch {}
        if (isObject(j) && isObject(j.usage)) { usage = j.usage; model = typeof j.model === 'string' ? j.model : null; }
      } else {
        usage = lastUsage(tail.toString('utf8'));
        const m = /"model"\s*:\s*"([^"\\]{1,200})"/.exec(head.toString('utf8'));
        model = usage && m ? m[1] : null;
      }
      const used = nothing();
      if (!take(used, usage)) return { model: null, usage: { ...used, out: Math.ceil(size / 3) }, whole: false, read: false };
      return { model, usage: used, whole: true, read: true };
    },
  };
}

// The reader of one answer: status and contentType as Anthropic answered, now the clock. piece(buf) is given every piece
// as it comes; result() says, at any moment, { model, usage: { in, out, cr, cw, cw1h, searches, fast, geo }, whole, read }:
// whole when the answer gave its totals, read when anything of its usage came. Nothing is counted for a status outside
// 200-299 (Anthropic bills no error) or a type that is neither a stream of events nor JSON.
function createUsage(status, contentType, now = () => 0) {
  const ok = Number.isInteger(status) && status >= 200 && status <= 299, type = typeof contentType === 'string' ? contentType : '';
  if (ok && STREAM.test(type)) return streamReader(now);
  if (ok && JSON_TYPE.test(type)) return jsonReader();
  return { piece() {}, result: () => ({ model: null, usage: nothing(), whole: false, read: false }) };
}

module.exports = createUsage;
