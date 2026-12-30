// Whether the model of a reply can see pictures, and which pictures Claude takes as they are (design device-control 4.3,
// 4.5): only a model that sees pictures is offered the screen of a paired device. Pure but for smallerPicture, which
// draws a large screenshot anew as a JPEG with the browser's canvas.
import { b64ToBytes, bytesToB64 } from '../core/stored-rules.js';

// The services Sleutel knows, as a whole. OpenRouter says it per model in its catalog (core/providers.js fromCatalog
// keeps it as pictures on the model the person took); a service added by its address and the local model have the
// person's own switch, This model can see pictures, off until it is turned on (pictures on the provider's description).
const BY_SERVICE = { anthropic: true, openai: true, gemini: true, deepseek: false };
// prov: the service's id; model: the model as the page keeps it ({ id, name, pictures }) or its id; provider: the
// service's description (core/providers.js PROVIDERS[prov]). A model the page knows nothing of sees no pictures.
export function seesPictures(prov, model, provider) {
  if (Object.hasOwn(BY_SERVICE, prov)) return BY_SERVICE[prov];
  if (!provider) return false;
  if (provider.catalog) return !!model && typeof model === 'object' && model.pictures === true;
  return provider.pictures === true;
}

// A picture fits what Claude takes as it is when each side, padded to a multiple of 28, is at most 1568 pixels and it
// costs at most 1568 visual tokens of ceil(w/28) * ceil(h/28) (claude-api shared/vision-coordinates.md:9-12, the
// standard tier; the models of the high-resolution tier take more, so a picture that fits this fits every Claude model).
// Claude's computer toolset refuses a screenshot over the limits instead of resizing it (vision-coordinates.md:44), and
// with the screen tool a resized picture would put every coordinate the model gives off: so the page sends a Claude
// model only pictures that fit, as the device makes them (design 4.4: 1456 pixels and 1568 tokens). The other services
// resize what they get themselves.
const EDGE = 1568, TOKENS = 1568, tiles = n => Math.ceil(n / 28);
export function pictureFits(prov, w, h) {
  if (prov !== 'anthropic') return true;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) return false;
  return tiles(w) * 28 <= EDGE && tiles(h) * 28 <= EDGE && tiles(w) * tiles(h) <= TOKENS;
}

// The size a picture really has, [w, h], read from its bytes (base64): a PNG's header (IHDR, the first chunk), a JPEG's
// frame header (the first SOF marker; the segments before it are stepped over by their lengths). null when the bytes are
// no picture of that type. The page sends no screenshot whose size is not the one the device gave (paired/run.js): with
// the computer toolset a picture over the limits is refused when it comes back as a tool_result, not resized
// (vision-coordinates.md:44), and the coordinates of the next actions are in the pixels the device said.
const binary = (data, chars) => { try { return atob(data.slice(0, chars - (chars % 4))); } catch { return null; } };
const u16 = (s, i) => (s.charCodeAt(i) << 8) | s.charCodeAt(i + 1);
const u32 = (s, i) => ((s.charCodeAt(i) << 24) | (s.charCodeAt(i + 1) << 16) | (s.charCodeAt(i + 2) << 8) | s.charCodeAt(i + 3)) >>> 0;
const PNG_HEAD = '\x89PNG\r\n\x1a\n';
function jpegSize(s) {
  if (s.charCodeAt(0) !== 0xff || s.charCodeAt(1) !== 0xd8) return null;
  for (let i = 2; i + 4 <= s.length;) {
    if (s.charCodeAt(i) !== 0xff) return null;
    const m = s.charCodeAt(i + 1);
    if (m === 0xff) { i++; continue; }                                       // a fill byte before a marker
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }       // markers without a length
    if (m === 0xd9 || m === 0xda) return null;                              // the end, or the picture's data, before any frame header
    // The frame headers: C0 to CF but C4 (tables), C8 (reserved) and CC (arithmetic coding).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return i + 9 <= s.length ? [u16(s, i + 7), u16(s, i + 5)] : undefined;
    i += 2 + u16(s, i + 2);
  }
  return undefined;                                                         // past what was read: read more
}
export function imageSize(type, data) {
  if (typeof data !== 'string' || !data) return null;
  if (type === 'image/png') {
    const s = binary(data, 32);
    return s && s.length >= 24 && s.startsWith(PNG_HEAD) && s.slice(12, 16) === 'IHDR' ? [u32(s, 16), u32(s, 20)] : null;
  }
  if (type !== 'image/jpeg') return null;
  // The frame header of a screenshot is near the start; one further in is read with the rest of the picture.
  for (const chars of [65536, data.length]) {
    const s = binary(data, chars), size = s && jpegSize(s);
    if (size !== undefined || chars >= data.length) return size || null;
  }
  return null;
}

// A PNG screenshot over 400 KB goes out as a JPEG of the same pixels when that is smaller: every round of a reply sends
// its screenshots again (chat/formats/anthropic.js keeps them all), so their bytes count many times. The size stays, so
// the coordinates stay, and the history stays as it went out, as this is done once, when the picture comes (claude-api
// shared/preserved-thinking-migration/causes.md:52, "Downscale at ingestion"). Quality 0.85: the text on a screen stays
// readable. Gives { pic, blob }: the picture to send, and its bytes as a Blob for the step to show; the picture as it came
// when it is small, when this browser cannot draw it so, or when the JPEG is not smaller.
export const SHRINK_OVER = 400e3;
export async function smallerPicture(pic) {
  const bytes = b64ToBytes(pic.data), blob = new Blob([bytes], { type: pic.type });
  if (pic.type !== 'image/png' || bytes.length <= SHRINK_OVER || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') return { pic, blob };
  try {
    const bmp = await createImageBitmap(blob);
    if (bmp.width !== pic.w || bmp.height !== pic.h) { bmp.close(); return { pic, blob }; }
    const canvas = new OffscreenCanvas(pic.w, pic.h), g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, pic.w, pic.h);          // a JPEG has no transparency: what has none shows white
    g.drawImage(bmp, 0, 0); bmp.close();
    const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    if (jpg.size >= bytes.length) return { pic, blob };
    return { pic: { ...pic, type: 'image/jpeg', data: bytesToB64(new Uint8Array(await jpg.arrayBuffer())) }, blob: jpg };
  } catch { return { pic, blob }; }
}
