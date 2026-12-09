'use strict';
// A request body as JSON, without its files ever becoming strings: a long base64 text under the key "b64" (a file
// sent along with a command) is decoded where it is, in the bytes of the body, and handed over as those bytes. Read
// the usual way, a command with 20 MB of files takes about five times that in memory for a while.

const QUOTE = 0x22, BACKSLASH = 0x5c, COLON = 0x3a, EQUALS = 0x3d;
// Shorter texts are not worth it: they go through JSON.parse like everything else.
const LONG = 65536;
const VALUE = new Int16Array(256).fill(-1);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].forEach((c, i) => { VALUE[c.charCodeAt(0)] = i; });

// Whether bytes s..e are base64 as Buffer.from(text, 'base64') reads it without guessing: its 64 letters, and at most
// two '=' at the very end. Anything else stays text, and is read the usual way later.
function plainBase64(raw, s, e) {
  let end = e;
  while (end > s && e - end < 2 && raw[end - 1] === EQUALS) end--;
  for (let i = s; i < end; i++) if (VALUE[raw[i]] < 0) return false;
  return true;
}
// Decodes the base64 in raw[s..e] where it is, and gives the part of raw that then holds the bytes it stood for: the
// same bytes as Buffer.from(that text, 'base64'). Four letters become three bytes, so every byte is written behind
// the letters that are still to be read.
function decode(raw, s, e) {
  while (e > s && raw[e - 1] === EQUALS) e--;
  let o = s, i = s;
  for (; i + 4 <= e; i += 4) {
    const v = VALUE[raw[i]] << 18 | VALUE[raw[i + 1]] << 12 | VALUE[raw[i + 2]] << 6 | VALUE[raw[i + 3]];
    raw[o++] = v >> 16; raw[o++] = v >> 8 & 255; raw[o++] = v & 255;
  }
  if (e - i >= 2) {                                                      // a last group of two or three letters
    const v = VALUE[raw[i]] << 18 | VALUE[raw[i + 1]] << 12 | (e - i === 3 ? VALUE[raw[i + 2]] << 6 : 0);
    raw[o++] = v >> 16; if (e - i === 3) raw[o++] = v >> 8 & 255;
  }
  return raw.subarray(s, o);
}
// The values under "b64" in a JSON text that are long plain base64, as [start, end] of their letters (no quotes).
// Outside a string, a quote always starts one; inside, a quote ends it unless an odd number of backslashes is in front.
function longBase64(raw) {
  const found = [];
  let valueAt = -1;                                                      // where the value of a key "b64" would begin
  for (let i = raw.indexOf(QUOTE); i !== -1;) {
    let q = raw.indexOf(QUOTE, i + 1);
    for (;;) {
      if (q === -1) return found;                                        // not closed: JSON.parse will say so
      let k = q - 1; while (k > i && raw[k] === BACKSLASH) k--;
      if ((q - 1 - k) % 2 === 0) break;
      q = raw.indexOf(QUOTE, q + 1);
    }
    if (i === valueAt && q - i - 1 >= LONG && plainBase64(raw, i + 1, q)) found.push([i + 1, q]);
    valueAt = q - i === 4 && raw[i + 1] === 0x62 && raw[i + 2] === 0x36 && raw[i + 3] === 0x34 && raw[q + 1] === COLON ? q + 2 : -1;
    i = raw.indexOf(QUOTE, q + 1);
  }
  return found;
}
// raw: the body as bytes. Returns what JSON.parse would, except that each long base64 value under "b64" is a Buffer
// with the bytes it stands for: a part of raw, which this changes. Throws like JSON.parse on what is not JSON; an
// empty body is an empty object.
function parseBody(raw) {
  const found = longBase64(raw);
  if (!found.length) return JSON.parse(raw.toString() || '{}');
  // The long values are left out of the text that is parsed; a mark in their place says which one it was. The mark
  // is new for every body, so a value that was sent cannot pass for one.
  const mark = '\u0000' + Math.random().toString(36).slice(2) + ':', parts = [];
  let at = 0;
  found.forEach(([s, e], n) => { parts.push(raw.subarray(at, s), Buffer.from(JSON.stringify(mark + n).slice(1, -1))); at = e; });
  parts.push(raw.subarray(at));
  return JSON.parse(Buffer.concat(parts).toString(), (key, value) => {
    if (key !== 'b64' || typeof value !== 'string' || !value.startsWith(mark)) return value;
    const [s, e] = found[+value.slice(mark.length)];
    return decode(raw, s, e);
  });
}

module.exports = { parseBody, decode, LONG };
