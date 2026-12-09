// The Sleutel server: one call to its API, and what the answer means when it is not the data that was asked for.

// Gives the JSON the server answers with. Throws an error with auth set when nobody is signed in any more (the
// sign-in page answers in place of the API), with noApi set when there is no API behind this page, and a plain
// error for every other failure. signal (an AbortSignal, optional) stops a request that should not be waited for longer.
export async function api(method, path, body, signal) {
  const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
    headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
  return r.json();
}
