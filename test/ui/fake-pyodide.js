'use strict';
// A stand-in for Pyodide in the browser tests, so that Run works without the 10 MB of the real one and without the
// network. fakePyodide(ctx, { delay }) answers pyodide.js of the folder that features/python.js loads with a script that
// defines loadPyodide(): it gives an object with every call the worker of python.js makes (setStdout, setStderr,
// loadPackagesFromImports, FS and runPythonAsync), and takes delay ms to load. Its answers carry CORS for every site,
// as the CDN's do. It needs no eval (the frame of python.js forbids it). runPythonAsync reads the code line by line:
//   print("text")        prints text
//   #probe origin        prints the origin the code runs in
//   #probe storage       opens indexedDB and caches, and prints 'ok' or the name of the error for each ('absent'
//                        when there is no caches at all)
//   #probe fetch <url>   prints 'fetched <url>' or 'failed <url>'
//   #probe file <name>   prints the size of /data/<name>, or 'missing'
//   #png                 makes one small chart picture, as a matplotlib figure is
//   #bigpng <n>          makes one chart picture of n characters of base64 (not a picture a browser can show)
//   #big <n>             prints n times the letter x, in one print
//   #file <name> <text>  writes <text> to /out/<name>, a file the run gives back
//   #bigfile <name> <n>  writes n bytes to /out/<name>
//   #sleep <ms>          waits that long
//   #error <text>        stops with that error
//   #forge               posts answers of its own from the worker, as code can: text that is no string, and a 'done'
//                        whose pictures and files are mostly not what a run gives (see below), with one good of each
// Other lines do nothing. Gives { loads }: how many times pyodide.js was asked for (once for each new worker), and
// stop(), which takes the stand-in away again.
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
// A picture of 8 by 8 pixels, in the colour of a bar of a chart.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGOwbvqGFTEMLQkAT35swc7BrU0AAAAASUVORK5CYII=';

function script(delay) {
  return `'use strict';
self.loadPyodide = async () => {
  await new Promise(r => setTimeout(r, ${Number(delay) || 0}));
  const files = new Map(), enc = new TextEncoder(), wait = ms => new Promise(r => setTimeout(r, ms));
  let out = () => {}, figures = [];
  const FS = {
    mkdirTree() {},
    readdir(dir) { const at = dir.replace(/\\/$/, '') + '/'; return ['.', '..', ...[...files.keys()].filter(k => k.startsWith(at) && !k.slice(at.length).includes('/')).map(k => k.slice(at.length))]; },
    unlink(p) { files.delete(p); },
    writeFile(p, data) { files.set(p, typeof data === 'string' ? enc.encode(data) : new Uint8Array(data)); },
    readFile(p) { if (!files.has(p)) throw new Error('No such file: ' + p); return files.get(p); },
    chdir() {},
  };
  const storage = async () => {
    let db, cache;
    try { const r = indexedDB.open('sleutel-probe'); db = await new Promise(ok => { r.onsuccess = () => { r.result.close(); ok('ok'); }; r.onerror = () => ok(r.error ? r.error.name : 'error'); }); } catch (e) { db = e.name; }
    if (typeof caches === 'undefined') cache = 'absent'; else try { await caches.open('sleutel-probe'); cache = 'ok'; } catch (e) { cache = e.name; }
    return 'indexedDB ' + db + ', caches ' + cache;
  };
  return {
    FS,
    setStdout({ batched }) { out = batched; },
    setStderr() {},
    async loadPackagesFromImports() {},
    async runPythonAsync(code) {
      // The worker asks for the pictures of the figures as a list of base64 strings.
      if (/_p\\.get_fignums\\(\\)/.test(code)) { const list = figures; figures = []; return { toJs: () => list, destroy() {} }; }
      for (const line of code.split('\\n')) {
        let m;
        if ((m = /^\\s*print\\((["'])(.*)\\1\\)\\s*$/.exec(line))) out(m[2]);
        else if (line === '#probe origin') out('origin ' + self.origin);
        else if (line === '#probe storage') out(await storage());
        else if ((m = /^#probe fetch (\\S+)$/.exec(line))) { try { await fetch(m[1], { mode: 'no-cors', credentials: 'include' }); out('fetched ' + m[1]); } catch { out('failed ' + m[1]); } }
        else if ((m = /^#probe file (.+)$/.exec(line))) { const f = files.get('/data/' + m[1]); out('file ' + m[1] + ' ' + (f ? f.length : 'missing')); }
        else if (line === '#png') figures.push(${JSON.stringify(PNG)});
        else if ((m = /^#bigpng (\\d+)$/.exec(line))) figures.push('A'.repeat(Number(m[1])));
        else if ((m = /^#big (\\d+)$/.exec(line))) out('x'.repeat(Number(m[1])));
        else if ((m = /^#file (\\S+) (.*)$/.exec(line))) files.set('/out/' + m[1], enc.encode(m[2]));
        else if ((m = /^#bigfile (\\S+) (\\d+)$/.exec(line))) files.set('/out/' + m[1], new Uint8Array(Number(m[2])));
        else if ((m = /^#sleep (\\d+)$/.exec(line))) await wait(Number(m[1]));
        else if ((m = /^#error (.*)$/.exec(line))) throw new Error(m[1]);
        else if (line === '#forge') {
          self.postMessage({ t: 'out', x: { not: 'text' } }); self.postMessage({ t: 'status', x: 42 }); self.postMessage({ t: 'shout', x: 'loud' });
          self.postMessage({ t: 'done', x: { shown: ['not text'], imgs: ['not base64!', 42, ${JSON.stringify(PNG)}, '"><b>x</b>'],
            files: [{ name: 7, bytes: new Uint8Array([1]) }, { name: 'a.txt', bytes: 'text' }, null, { name: '', bytes: new Uint8Array([1]) }, { name: 'kept.txt', bytes: enc.encode('kept') }] } });
        }
      }
      return undefined;
    },
  };
};`;
}

async function fakePyodide(ctx, { delay = 0 } = {}) {
  const url = PYODIDE + 'pyodide.js', body = script(delay), state = { loads: 0 };
  const answer = route => { state.loads++; return route.fulfill({ body, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); };
  await ctx.route(url, answer);
  return { get loads() { return state.loads; }, stop: () => ctx.unroute(url, answer) };
}

module.exports = { fakePyodide, PYODIDE, PNG };
