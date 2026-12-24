// The Sleutel server: the calls to its API, and what the answer means when it is not the data that was asked for.

// Gives the JSON the server answers with. Throws an error with auth set when nobody is signed in any more (the
// sign-in page answers in place of the API), with noApi set when there is no API behind this page, and for every other
// failure an error 'HTTP <status>' with its status; a refusal the caller can act on (409: a conflict or the lock, 413:
// too large, 507: the server is full) carries the JSON the server said it with as body (null when it sent none).
// signal (an AbortSignal, optional) stops a request that should not be waited for longer.
const SAYS_WHY = new Set([409, 413, 507]);
export async function api(method, path, body, signal) {
  const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
    headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
  if (!r.ok) {
    let said = null;
    if (SAYS_WHY.has(r.status)) { try { said = await r.json(); } catch {} }
    throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, body: said });
  }
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
  return r.json();
}
// A call whose answer is told whatever its status, for the files kept on the server (core/stored.js): bytes go out as
// application/octet-stream (body: a Uint8Array) or JSON goes out (json), and what comes back is { status, json } for a
// JSON answer or { status, bytes } for the bytes of a file (range: [first, last] of them). Throws as api() does when
// nobody is signed in any more or when there is no API behind this page; a network failure throws as fetch does.
export async function apiBytes(method, path, { body, json, headers = {}, range, signal } = {}) {
  const h = { ...headers };
  if (body !== undefined) Object.assign(h, { 'content-type': 'application/octet-stream', 'x-sleutel': '1' });
  else if (json !== undefined) Object.assign(h, { 'content-type': 'application/json', 'x-sleutel': '1' });
  if (range) h.range = `bytes=${range[0]}-${range[1]}`;
  const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal, headers: h,
    body: body !== undefined ? body : json !== undefined ? JSON.stringify(json) : undefined });
  if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('application/json')) { let j = null; try { j = await r.json(); } catch {} return { status: r.status, json: j }; }
  if (ct.includes('application/octet-stream')) return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  throw Object.assign(new Error('no api'), { noApi: true, status: r.status });
}
