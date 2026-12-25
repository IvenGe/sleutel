// Libraries that are only fetched when a file is made with them, and the hash of every script and stylesheet Sleutel
// takes from a CDN.
import { el } from '../core/dom.js';
import { LIBS } from '../chat/system.js';

// The hash of every script and stylesheet Sleutel takes from a CDN (Subresource Integrity). The browser uses such a
// file only when its bytes give this hash, so a CDN, or anything in between, that hands out a changed file has it
// refused instead of run with the rights of the page (a stylesheet could restyle the page). Each is the sha384 of the
// file as the CDN gives it:
//   curl -sSf <address> | openssl dgst -sha384 -binary | openssl base64 -A
// and for a file of cdnjs also its sha512, compared with the sri that api.cdnjs.com/libraries/<name>/<version>?fields=sri
// gives. The four tags at the end of index.html carry the same hashes in their integrity attribute.
// test/unit/sri.test.js holds every CDN address of web/app and index.html to this table, and each hash to the copy of
// the file the browser tests keep: a new library, or a new version, gets its hash here. Without a hash: Pyodide
// (features/python.js loads it by importScripts in a worker, which takes none), the fonts of files/glyphs.js (bytes
// for a PDF, which run no code) and the fonts of KaTeX (fonts/KaTeX_*.woff2, which its stylesheet loads from its own
// folder: bytes too, and a font is no code).
export const HASHES = Object.freeze({
  'https://cdnjs.cloudflare.com/ajax/libs/marked/4.3.0/marked.min.js': 'sha384-QsSpx6a0USazT7nK7w8qXDgpSAPhFsb2XtpoLFQ5+X2yFN6hvCKnwEzN8M5FWaJb',
  'https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.5.2/purify.min.js': 'sha384-Zde7GXYEqivtf6MDEdlJYlSvFw8HvMuFNe97MxA/ZaALvsMNSB/+vUheqcIZyTlL',
  'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js': 'sha384-F/bZzf7p3Joyp5psL90p/p89AZJsndkSoGwRpXcZhleCWhd8SnRuoYo4d0yirjJp',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js': 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG',
  // LIBS of chat/system.js: PDF and PowerPoint files.
  'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/pdfmake.min.js': 'sha384-vseuUuO/VRMn00lXYd5m/Pk4l/7RjMqhXGf6G0RALy+On0txYb39dQsUQDAd7q5L',
  'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/vfs_fonts.js': 'sha384-zmD5tDN2awbMigS/yVcxHObSsdXXKh/27Y/bSII38WfNl+D7O/aVCIteAXsLY3p3',
  'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js': 'sha384-Cck14aA9cifjYolcnjebXRfWGkz5ltHMBiG4px/j8GS+xQcb7OhNQWZYyWjQ+UwQ',
  // features/mask.js: pdf.js reads attached PDFs; its worker is fetched as text (checkedText).
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js': 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js': 'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2',
  // features/visuals.js: what a preview loads, a diagram and the pictures (PNG, PowerPoint, PDF) made from it.
  'https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js': 'sha384-WmdflGW9aGfoBdHc4rRyWzYuAjEmDwMdGdiPNacbwfGKxBW/SO6guzuQ76qjnSlr',
  'https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js': 'sha384-UbfRVKN3/elS1r7JcK2FhmPP+KlJ4CvYwbyYD7tH+uTkbT9bNJr9eJeQ0FoFbAgz',
  // ui/markdown.js: KaTeX draws the formulas of a reply, the first time a reply has one.
  'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.2/katex.min.js': 'sha384-e3vlPAvhDRdkx+oYeJja1PD+npQ2/+zdMck4nH0/fqHOCK2iDt9S3/RYjeuZwKFJ',
  'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.2/katex.min.css': 'sha384-pHXqrv3W6LFGpC4ffQEL90CJmTBI3rdcCWFOTfFiHrD3lMEY5zC3v4hYBhS2YGIi',
});

// The hash of an address, or '' when it has none (an own key only: a name such as constructor is not one).
const hashOf = url => Object.hasOwn(HASHES, url) ? HASHES[url] : '';

/* ---- shared helpers for the other formats ---- */
const loaded = {};
// A script with a hash in HASHES is asked for with CORS (which the check needs; the CDNs allow it) and runs only when
// its file has that hash; a failed load is tried again the next time. One without a hash loads as before.
export const loadScript = url => loaded[url] || (loaded[url] = new Promise((ok, no) => {
  const sc = el('script');
  if (hashOf(url)) { sc.integrity = hashOf(url); sc.crossOrigin = 'anonymous'; }
  sc.src = url; sc.onload = ok; sc.onerror = () => { delete loaded[url]; sc.remove(); no(new Error('load')); }; document.head.appendChild(sc);
}));
// A stylesheet, as loadScript a script: asked for with CORS and used only when its file has the hash of HASHES. One
// without a hash is refused and not asked for: a stylesheet can restyle the whole page. A failed load is tried again
// the next time.
export const loadStyle = url => hashOf(url) ? loaded[url] || (loaded[url] = new Promise((ok, no) => {
  const l = el('link'); l.rel = 'stylesheet'; l.integrity = hashOf(url); l.crossOrigin = 'anonymous';
  l.href = url; l.onload = ok; l.onerror = () => { delete loaded[url]; l.remove(); no(new Error('load')); }; document.head.appendChild(l);
})) : Promise.reject(new Error('no hash for ' + url));
export const loadLib = async kind => { for (const u of LIBS[kind]) await loadScript(u); };
// A file fetched as bytes, once (a font for a PDF). A failed fetch is tried again the next time.
const fetched = {};
export const loadBytes = url => fetched[url] || (fetched[url] = fetch(url).then(r => { if (!r.ok) throw new Error('load'); return r.arrayBuffer(); }).then(b => new Uint8Array(b))
  .catch(() => { delete fetched[url]; throw new Error('load'); }));
// A file of a CDN as text, for code that is not run from a <script> tag and so gets no check of the browser (the
// worker of pdf.js, made into a blob: address): only when its bytes have the hash of HASHES. Throws for a changed file,
// for a failed fetch, and for an address without a hash, which is then not fetched at all.
export async function checkedText(url) {
  const want = hashOf(url);
  if (!want) throw new Error('no hash for ' + url);
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error('load');
  const bytes = await r.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-384', bytes));
  if ('sha384-' + btoa(String.fromCharCode(...sum)) !== want) throw new Error('changed: ' + url);
  return new TextDecoder().decode(bytes);
}
