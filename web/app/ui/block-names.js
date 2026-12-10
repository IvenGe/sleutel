// A block of code in a reply is a file: this reads the language and the file name from the line that opens the
// block, and gives a block without a name one. No page is needed, so it is tested in test/unit/block-names.test.js.

const EXT = { python: 'py', py: 'py', javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx', html: 'html', css: 'css', scss: 'scss', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', powershell: 'ps1', bat: 'bat', sql: 'sql', yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini', markdown: 'md', md: 'md', java: 'java', c: 'c', cpp: 'cpp', 'c++': 'cpp', csharp: 'cs', cs: 'cs', go: 'go', rust: 'rs', php: 'php', ruby: 'rb', swift: 'swift', kotlin: 'kt', xml: 'xml', svg: 'svg', csv: 'csv', tex: 'tex', latex: 'tex', r: 'r', lua: 'lua', text: 'txt', txt: 'txt', plaintext: 'txt', dockerfile: 'Dockerfile', makefile: 'Makefile' };
const FILE_RE = /^[\w.\-\/ ()\[\]@+]*[\w\-]\.[A-Za-z0-9]{1,8}$|^(Dockerfile|Makefile)$/;
// What follows the three backticks: "js", "js src/app.js", "python title=calc.py", "js:src/util.js" or just "main.py".
export function parseInfo(info) {
  info = (info || '').trim(); let lang = info, file = '';
  const m = info.match(/^([^\s:]*)[\s:]+(.+)$/);
  if (m) { lang = m[1]; file = m[2].replace(/^(title|filename|file|name|path)\s*=\s*/i, '').replace(/^["'`{]+|["'`}]+$/g, '').trim(); }
  if (!FILE_RE.test(file)) file = '';
  if (!file && /^[\w\-]+\.[A-Za-z0-9]{1,8}$/.test(lang)) { file = lang; lang = file.split('.').pop(); }
  return { lang, file };
}
// A first line such as "# file: tools/run.py" or "// src/app.js" names the file as well.
const firstLineName = code => { const m = code.split('\n', 1)[0].match(/^\s*(?:#|\/\/|--|;|\/\*|<!--)\s*(?:file(?:name)?\s*:\s*)?([\w.\-\/]+\.[A-Za-z0-9]{1,8})\s*(?:\*\/|-->)?\s*$/); return m ? m[1] : ''; };
const safePath = f => f.replace(/\\/g, '/').split('/').filter(x => x && x !== '.' && x !== '..').join('/');
// The file that a block is. block: { lang, hint: the name its opening line gave, raw: its text }; n: how many files
// the reply has so far; used: their names; docKinds: the extensions and languages that make a block a document.
// Gives { file, named: the reply chose the name, doc: the kind of document, if it is one }.
// The language comes from the reply: a block opened with ```constructor or ```__proto__ must find nothing in these
// tables, not what every object has.
const own = (table, key) => typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
export function fileOf({ lang, hint, raw }, n, used, docKinds) {
  let file = safePath(hint || firstLineName(raw)), named = !!file;
  if (!file) { const ext = own(EXT, lang) || 'txt'; file = /^[A-Z]/.test(ext) ? ext : `file-${n + 1}.${ext}`; }
  const doc = own(docKinds, (file.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase()) || own(docKinds, lang);
  if (doc) { file = (named ? file.replace(/\.[A-Za-z0-9]+$/, '') : { docx: 'document', pdf: 'document', pptx: 'presentation', xlsx: 'workbook' }[doc]) + '.' + doc; named = true; }
  if (used.has(file)) { const dot = file.lastIndexOf('.'); file = dot > 0 ? `${file.slice(0, dot)}-${n + 1}${file.slice(dot)}` : `${file}-${n + 1}`; }
  return { file, named, doc };
}
