'use strict';
// The width and height of a picture read from its first bytes (web/app/files/image-size.js), checked without a browser:
// ui/attachments.js fitImage asks it whether a picture fits what the AI services take (8000 px on its longest side)
// before it decides to keep the original. The headers are made here, byte by byte.
//   node --test test/unit/image-size.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'files', 'image-size.js');
const load = () => import(pathToFileURL(FILE));
const bytes = (...parts) => Uint8Array.from(parts.flatMap(p => typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : Array.isArray(p) ? p : [p]));
const u32be = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16be = n => [(n >> 8) & 255, n & 255];
const u16le = n => [n & 255, (n >> 8) & 255];
const u24le = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const u32le = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

// A PNG: its signature, then the IHDR chunk with the width and the height (and a CRC that is not checked).
const png = (w, h) => bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], u32be(13), 'IHDR', u32be(w), u32be(h), [8, 6, 0, 0, 0], u32be(0));
// A JPEG from a phone: SOI, an APP1 segment (Exif) of 30 kB, a DQT, then SOF2 (progressive) with the height first.
function jpeg(w, h) {
  const app1 = new Array(30000 - 2).fill(0x41);
  return bytes([0xff, 0xd8], [0xff, 0xe1], u16be(30000), app1, [0xff, 0xdb], u16be(67), new Array(65).fill(1),
    [0xff, 0xc2], u16be(17), [8], u16be(h), u16be(w), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1], [0xff, 0xc4], u16be(4), [0, 0]);
}
const gif = (w, h) => bytes('GIF89a', u16le(w), u16le(h), [0xf7, 0, 0]);
const riff = (chunk, body) => bytes('RIFF', u32le(4 + 8 + body.length), 'WEBP', chunk, u32le(body.length), body);
// Lossy (VP8): a frame tag, the start code 9d 01 2a, then the width and height in 14 bits each (the top 2 bits scale).
const vp8 = (w, h) => riff('VP8 ', [0x50, 0x2a, 0x00, 0x9d, 0x01, 0x2a, ...u16le(w), ...u16le(h), 0, 0, 0, 0]);
// Lossless (VP8L): the signature 0x2f, then width - 1 and height - 1 in 14 bits each, little-endian bits.
function vp8l(w, h) {
  const v = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return riff('VP8L', [0x2f, ...u32le(v >>> 0), 0, 0, 0]);
}
// Extended (VP8X): flags, three reserved bytes, then width - 1 and height - 1 in 24 bits each.
const vp8x = (w, h) => riff('VP8X', [0x10, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1)]);

test('a PNG taller than 8000 px: its size from the IHDR chunk', async () => {
  const { imageSize } = await load();
  assert.deepStrictEqual(imageSize(png(1000, 9000)), { width: 1000, height: 9000 });
  assert.deepStrictEqual(imageSize(png(1, 1)), { width: 1, height: 1 });
  // an ArrayBuffer works as well as a Uint8Array
  assert.deepStrictEqual(imageSize(png(640, 480).buffer), { width: 640, height: 480 });
});

test('a JPEG: the segments are walked past a 30 kB Exif block to the frame (SOF2), height before width', async () => {
  const { imageSize } = await load();
  assert.deepStrictEqual(imageSize(jpeg(4032, 3024)), { width: 4032, height: 3024 });
  // a baseline frame (SOF0) after fill bytes between the segments
  const base = bytes([0xff, 0xd8], [0xff, 0xff, 0xe0], u16be(16), 'JFIF', [0], new Array(9).fill(0), [0xff, 0xc0], u16be(17), [8], u16be(9000), u16be(1200), new Array(10).fill(0));
  assert.deepStrictEqual(imageSize(base), { width: 1200, height: 9000 });
  // DHT (c4), JPG (c8) and DAC (cc) are not frames: a scan that comes before any frame gives nothing
  const noFrame = bytes([0xff, 0xd8], [0xff, 0xc4], u16be(4), [0, 0], [0xff, 0xcc], u16be(4), [0, 0], [0xff, 0xda], u16be(8), new Array(6).fill(0));
  assert.strictEqual(imageSize(noFrame), null);
});

test('a GIF and the three kinds of WebP', async () => {
  const { imageSize } = await load();
  assert.deepStrictEqual(imageSize(gif(640, 480)), { width: 640, height: 480 });
  assert.deepStrictEqual(imageSize(bytes('GIF87a', u16le(16), u16le(9000), [0, 0, 0])), { width: 16, height: 9000 });
  assert.deepStrictEqual(imageSize(vp8(2000, 1500)), { width: 2000, height: 1500 });
  assert.deepStrictEqual(imageSize(vp8l(9000, 3000)), { width: 9000, height: 3000 });
  assert.deepStrictEqual(imageSize(vp8l(16384, 1)), { width: 16384, height: 1 });
  assert.deepStrictEqual(imageSize(vp8x(12000, 800)), { width: 12000, height: 800 });
});

test('a header cut short, a TIFF, other bytes and nothing at all give null', async () => {
  const { imageSize } = await load();
  assert.strictEqual(imageSize(png(1000, 9000).slice(0, 20)), null);
  assert.strictEqual(imageSize(jpeg(4032, 3024).slice(0, 20000)), null, 'the frame lies beyond what was read');
  assert.strictEqual(imageSize(gif(640, 480).slice(0, 8)), null);
  assert.strictEqual(imageSize(vp8(2000, 1500).slice(0, 26)), null);
  assert.strictEqual(imageSize(bytes('II*', [0], u32le(8), new Array(40).fill(0))), null);
  assert.strictEqual(imageSize(bytes('MM', [0, 42], u32be(8), new Array(40).fill(0))), null);
  assert.strictEqual(imageSize(bytes('%PDF-1.4\n')), null);
  assert.strictEqual(imageSize(new Uint8Array(0)), null);
  assert.strictEqual(imageSize(null), null);
  assert.strictEqual(imageSize(undefined), null);
  // a PNG whose IHDR says 0 px is no size
  assert.strictEqual(imageSize(png(0, 10)), null);
});

test('the module imports nothing and names no window or document: Node and a worker can use it', () => {
  const src = fs.readFileSync(FILE, 'utf8'), code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /^\s*import\b|\bimport\s*\(/m);
  assert.doesNotMatch(code, /\b(window|document|self|globalThis)\b/);
  assert.match(src, /^\/\/ /, 'it starts with a comment that says what it is');
});

// The AI services refuse a picture sent under another type than the one its bytes have (a PNG saved as photo.jpg, which
// the browser types image/jpeg), and the picture then goes with every later message of the chat: ui/attachments.js
// fitImage sends it under the type its first bytes say.
test('the type of a picture by its first bytes, whatever its name says', async () => {
  const { imageType } = await load();
  assert.strictEqual(imageType(png(300, 200)), 'image/png');
  assert.strictEqual(imageType(jpeg(4032, 3024).slice(0, 64)), 'image/jpeg');
  assert.strictEqual(imageType(gif(640, 480)), 'image/gif');
  assert.strictEqual(imageType(vp8l(9000, 3000).buffer), 'image/webp');
  assert.strictEqual(imageType(bytes('II*', [0], u32le(8), new Array(40).fill(0))), null, 'a TIFF is none of the four');
  assert.strictEqual(imageType(bytes([0x00, 0x00, 0x00, 0x18], 'ftypheic', [0, 0, 0, 0], 'mif1heic')), null, 'nor is a HEIC photo');
  assert.strictEqual(imageType(bytes([0xff, 0xd8])), null, 'too short to tell');
  assert.strictEqual(imageType(null), null);
});
