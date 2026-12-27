// The width and height of a picture, read from the first bytes of its file (PNG, JPEG, GIF, WebP) without decoding it,
// and its type: ui/attachments.js fitImage asks whether a picture fits what the AI services take before it keeps the
// original. Pure: bytes in, { width, height } (or the type) or null out (another format, or a header cut short).

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
const size = (width, height) => width > 0 && height > 0 ? { width, height } : null;

// PNG: the signature, then IHDR first with the width and the height.
function png(b) {
  if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null;
  return size(u32be(b, 16), u32be(b, 20));
}
// JPEG: the segments after SOI are walked to the first frame (SOF0-3, 5-7, 9-11, 13-15), which holds the height and then
// the width. C4 (DHT), C8 (JPG) and CC (DAC) share the range but are no frames; a scan before a frame gives nothing.
function jpeg(b) {
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }                                    // fill bytes before a marker
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }    // markers without a length
    if (m === 0xd9 || m === 0xda || i + 3 >= b.length) return null;
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return i + 8 < b.length ? size(u16be(b, i + 7), u16be(b, i + 5)) : null;
    i += 2 + len;
  }
  return null;
}
const gif = b => b.length >= 10 ? size(u16le(b, 6), u16le(b, 8)) : null;
// WebP: RIFF, WEBP, then one of three chunks: VP8 (lossy), VP8L (lossless) or VP8X (extended, with the canvas size).
function webp(b) {
  if (ascii(b, 12, 'VP8 ')) return b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? size(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff) : null;
  if (ascii(b, 12, 'VP8L')) { if (b.length < 25 || b[20] !== 0x2f) return null; const v = u32le(b, 21); return size((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1); }
  if (ascii(b, 12, 'VP8X')) return b.length >= 30 ? size(u24le(b, 24) + 1, u24le(b, 27) + 1) : null;
  return null;
}

// The type of a picture by its first bytes, whatever its name says: a PNG saved as photo.jpg (which the browser types
// image/jpeg) is a PNG to the AI services, which refuse a picture sent under another type. null for any other format,
// and for bytes too few to tell.
export function imageType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!b || b.length < 12) return null;
  if (b[0] === 0x89 && ascii(b, 1, 'PNG\r\n\x1a\n')) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'image/gif';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  return null;
}

export function imageSize(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!b || b.length < 10) return null;
  if (b[0] === 0x89 && ascii(b, 1, 'PNG\r\n\x1a\n')) return png(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return gif(b);
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return webp(b);
  return null;
}
