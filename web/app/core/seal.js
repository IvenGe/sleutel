// Sealing with a passphrase: a key is made from the passphrase (PBKDF2), and anything that can be written as JSON is
// sealed and opened with that key (AES-GCM). All of it is done by the browser's own WebCrypto.

// Bytes as text, in pieces of 32,768: handed to String.fromCharCode all at once, more than about 125,000 of them overflow the
// stack of the browser, and a vault with many chats or saved passwords is larger than that.
export const b64 = u => { const a = new Uint8Array(u); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
export async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(salt), iterations: 310000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(obj, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))); return { iv: b64(iv), data: b64(data) }; }
export async function unseal(blob, key) { const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data)); return JSON.parse(new TextDecoder().decode(data)); }
