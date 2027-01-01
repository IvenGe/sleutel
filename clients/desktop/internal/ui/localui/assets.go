package localui

// The Terms page: plain HTML, a stylesheet and a script of its own, all from this origin (its policy allows nothing
// else, no inline script). The script draws what /api/view gives with textContent only, never as markup, and posts
// every change as JSON.

const pageHTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sleutel client: terms</title>
<link rel="stylesheet" href="/terms.css">
<script src="/terms.js" defer></script>
</head>
<body>
<main>
<h1>What Sleutel may do on this computer</h1>
<p>These terms live only on this computer. Sleutel's server and its pages cannot change them.</p>
<p class="warn">A command that Sleutel runs can do anything you can, also change these terms and leave programs running after it ends. Allow commands only where you would let someone type at this computer.</p>
<p id="status" class="status"></p>
<p id="message" class="message" role="status" aria-live="polite"></p>
<section id="update" class="notice" hidden>
<p><b id="update-text"></b></p>
<p><button id="update-now" hidden>Update</button> <a id="update-open" target="_blank" rel="noopener noreferrer">Open the release page</a> <button id="update-not-now">Not now</button></p>
<p id="update-line" class="sub"></p>
</section>
<section id="pairing" hidden>
<h2>Pair this computer with your Sleutel</h2>
<label>Address of your Sleutel <input id="pair-address" placeholder="https://sleutel.example.org" autocomplete="off"></label>
<label>Pairing code <input id="pair-code" placeholder="K7Q4-M2XD" autocomplete="off"></label>
<label>Name of this computer <input id="pair-name" placeholder="Laptop" autocomplete="off"></label>
<button id="pair">Pair</button>
<p class="sub">In Sleutel: Settings › Computer › Paired devices › Pair a device…</p>
<p id="pairing-line"></p>
</section>
<section id="terms">
<div id="kinds"></div>
<h2>Folders of Files</h2>
<p class="sub">Sleutel reads and writes files only in these folders, as Files allows. Choose a folder for what you want it to see, not your whole home folder.</p>
<ul id="folders"></ul>
<p><label>Folder <input id="folder-path" placeholder="~/Documents" autocomplete="off"></label> <button id="add-folder">Add folder</button></p>
<p id="folder-warning" class="warn" hidden><span id="folder-warning-text"></span> <button id="folder-confirm">Confirm</button></p>
<p class="sub" id="standing-note">For when nobody is at this computer. Then Sleutel can act here without asking you, and so can anyone who can use your Sleutel account, whoever runs your Sleutel server, and anyone who can change its code. What is on the screen, in a file or in a web page can steer the AI. Anthropic advises giving an AI a separate computer for this. Everything is still in the log, and the frame shows while the screen is used.</p>
<p>When nobody answers a question within <input id="question" type="number" min="30" max="300" step="1"> seconds, the answer is No.</p>
<p>“Allow this chat” lasts <select id="chat"><option value="5">5</option><option value="15">15</option><option value="60">60</option></select> minutes.</p>
<h2>Private screen</h2>
<label class="check"><input id="hide" type="checkbox"> Hide what looks like private keys and tokens in command output</label>
<p class="sub">A command can read everything you can read. These filters catch common key formats, not everything. Keep “Ask every time” on for commands if this computer holds secrets.</p>
<p>Stop key <b id="stopkey">Ctrl+Alt+Shift+Esc</b></p>
<label class="check"><input id="signin" type="checkbox"> Start the client when I sign in</label>
<label class="check"><input id="connected" type="checkbox"> Stay connected to Sleutel</label>
<button id="save">Save changes</button>
<p class="sub">Making the terms narrower works at once. Anything wider is asked in the client's own window, which only you at this computer can answer.</p>
<h2>Sleutel on this computer</h2>
<label class="check"><input id="paused" type="checkbox"> Pause Sleutel on this computer</label>
<p id="left-line" hidden><span id="left-text"></span> <button id="end-left">End them</button></p>
<p><button id="rotate">Make a new key</button> <button id="unpair" class="danger">Unpair this computer…</button> <button id="remove" class="danger">Unpair and remove…</button></p>
</section>
<section id="grants"></section>
<section id="notes"></section>
<section>
<h2>What Sleutel did</h2>
<p class="sub">Kept on this computer only, never sent anywhere. Kept <input id="logdays" type="number" min="1" max="365" step="1"> days.</p>
<label class="check"><input id="typedout" type="checkbox"> Leave typed text out of this log</label>
<button id="clear">Clear the log</button>
<ol id="log"></ol>
</section>
<p class="sub" id="version"></p>
</main>
</body>
</html>
`

const pageCSS = `body { font: 15px/1.45 system-ui, sans-serif; margin: 0; background: #fafafa; color: #1a1a1a; }
main { max-width: 760px; margin: 0 auto; padding: 24px; }
h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 28px; }
.warn { background: #fff1c8; color: #6b4500; padding: 10px 12px; border-radius: 6px; }
.sub { color: #555; font-size: 13px; }
.status { font-weight: 600; }
.message:empty { display: none; }
.message { background: #e8f0fe; padding: 8px 12px; border-radius: 6px; }
.notice { background: #e6f4ea; padding: 4px 12px; border-radius: 6px; }
.kind { border-top: 1px solid #ddd; padding: 12px 0; }
.kind h3 { font-size: 15px; margin: 0 0 6px; display: flex; justify-content: space-between; gap: 12px; }
label { display: block; margin: 6px 0; }
label.check { display: flex; gap: 8px; align-items: center; }
textarea { width: 100%; min-height: 4em; font: 13px monospace; }
input, select, textarea, button { font: inherit; }
button { padding: 4px 12px; }
button.danger { color: #a10000; }
#folders { padding-left: 0; list-style: none; }
#folders li { display: flex; gap: 12px; align-items: baseline; padding: 4px 0; }
#folders .path { color: #555; font-size: 13px; overflow-wrap: anywhere; }
#log { font: 12px/1.5 monospace; padding-left: 0; list-style: none; max-height: 360px; overflow: auto; background: #fff; border: 1px solid #ddd; padding: 6px; }
`

const pageJS = `'use strict';
// The Terms page of the Sleutel client: it reads the client's state, lets the person narrow the terms here, and asks
// the client's own window for anything wider (the client does that; this page only sends what was chosen).
const $ = id => document.getElementById(id);
let view = null;
const kindText = {
  commands: 'As you, in your own shell, starting in ~/Sleutel. A command can reach everything you can, not only that folder, and it can also take screenshots and type, as any program can.',
  input: 'With the mouse and keyboard Sleutel can do what you can do with them. It never types into a terminal or the Run dialog unless Run commands allows that command too, and never into this client or the apps you blank.',
  files: 'Only in the folders you choose. Sleutel never writes files that run on their own (start-up folders, settings files that start with a dot, SSH keys, Git hooks, programs).',
  screen: 'Screenshots go to the AI service of the chat.'
};
const say = text => { $('message').textContent = text || ''; };
async function call(route, body) {
  const r = await fetch(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch {}
  if (j.view) draw(j.view);
  say(j.error || j.text || (r.ok ? 'Done.' : 'That did not work.'));
  return j.home ? 'home' : r.ok;
}
// Add folder: the client's own window names the folder and asks. The home folder is first answered with its warning,
// shown here with Confirm, which sends the same path again with the person's confirmation.
async function addFolder(confirm) {
  const path = $('folder-path').value.trim();
  if (!path) { say('Type the path of a folder, as ~/Documents.'); return; }
  const done = await call('/api/folders/add', confirm ? { path, confirm: true } : { path });
  $('folder-warning').hidden = done !== 'home';
  $('folder-warning-text').textContent = done === 'home' ? $('message').textContent : '';
  if (done === true) $('folder-path').value = '';
}
function drawFolders(fs) {
  const ul = $('folders'); ul.textContent = '';
  if (!fs.length) { const li = document.createElement('li'); li.className = 'sub'; li.textContent = 'No folders yet: Files can do nothing here.'; ul.append(li); }
  for (const f of fs) {
    const li = document.createElement('li');
    const name = document.createElement('b'); name.textContent = f.name;
    const where = document.createElement('span'); where.className = 'path'; where.textContent = f.path;
    // Each Remove says which folder it takes away, for a screen reader and the keyboard, as the phone's screen does.
    const b = document.createElement('button'); b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove “' + f.name + '”');
    b.addEventListener('click', () => call('/api/folders/remove', { name: f.name }));
    li.append(name, where, b); ul.append(li);
  }
}
const pad = n => String(n).padStart(2, '0');
const local = ms => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
function kindBox(k, g) {
  const box = document.createElement('div'); box.className = 'kind'; box.dataset.kind = k.kind;
  const h = document.createElement('h3'); const name = document.createElement('span'); name.textContent = k.name;
  const sel = document.createElement('select'); sel.className = 'scope';
  // Allow without asking only where this computer offers it for the kind (k.standing), or where it is set already.
  const scopes = [['off', 'Off'], ['ask', 'Ask every time'], ['allow', 'Allow without asking until…']].filter(([v]) => v !== 'allow' || k.standing || g.scope === 'allow');
  for (const [v, t] of scopes) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); }
  sel.value = g.scope || 'off'; sel.disabled = !k.can;
  h.append(name, sel); box.append(h);
  const p = document.createElement('p'); p.className = 'sub'; p.textContent = k.can ? (k.text || kindText[k.kind]) : 'This version of the client cannot do this yet.'; box.append(p);
  if (k.note) { const n = document.createElement('p'); n.className = 'sub'; n.textContent = k.note; box.append(n); }
  if (k.can) {
    const until = document.createElement('label'); until.textContent = 'Until ';
    const ui = document.createElement('input'); ui.type = 'datetime-local'; ui.className = 'until'; ui.value = g.until ? local(g.until) : local(Date.now() + 3600e3); until.append(ui); box.append(until);
    if (k.kind === 'commands') {
      const pl = document.createElement('label'); pl.textContent = 'Only commands that start with (one on each line; none: any command)';
      const ta = document.createElement('textarea'); ta.className = 'prefixes'; ta.value = (g.prefixes || []).join('\n'); pl.append(ta); box.append(pl);
    }
    const show = () => { for (const el of box.querySelectorAll('label')) el.hidden = sel.value !== 'allow'; };
    sel.addEventListener('change', show); show();
  }
  return box;
}
// The notice of a newer client: Update where the client offers it, the release page (on GitHub only) and Not now; the
// line says why there is no Update, or what an update under way does now.
function drawUpdate(u) {
  $('update').hidden = !u;
  if (!u) return;
  $('update-text').textContent = u.text;
  $('update-now').hidden = !u.update;
  $('update-now').textContent = 'Update';
  const open = $('update-open'); open.textContent = 'Open the release page';
  if (typeof u.link === 'string' && u.link.startsWith('https://github.com/')) open.href = u.link; else open.removeAttribute('href');
  $('update-not-now').textContent = 'Not now';
  $('update-line').textContent = u.line || u.why || '';
}
function draw(v) {
  view = v;
  drawUpdate(v.update);
  $('status').textContent = v.status;
  $('pairing').hidden = !!v.paired;
  $('pairing-line').textContent = v.pairing || '';
  $('terms').hidden = !v.paired;
  const kinds = $('kinds'); kinds.textContent = '';
  for (const k of v.kinds) kinds.append(kindBox(k, v.terms.terms[k.kind] || { scope: 'off' }));
  const s = v.terms.settings;
  drawFolders(s.folders || []);
  $('question').value = s.questionSeconds; $('chat').value = String(s.chatMinutes); $('hide').checked = !!s.hideSecrets;
  $('signin').checked = !!s.startAtSignIn; $('connected').checked = !!s.stayConnected; $('typedout').checked = !!s.leaveTypedOut; $('logdays').value = s.logDays;
  $('paused').checked = !!v.terms.terms.paused;
  $('left-line').hidden = !v.left; $('left-text').textContent = v.left === 1 ? '1 program from Sleutel commands is still running.' : v.left + ' programs from Sleutel commands are still running.';
  $('stopkey').textContent = v.stopKey || 'Ctrl+Alt+Shift+Esc';
  const grants = $('grants'); grants.textContent = '';
  for (const g of v.grants || []) {
    const p = document.createElement('p'); p.textContent = g.text + ' ';
    const b = document.createElement('button'); b.textContent = g.button; b.addEventListener('click', () => call('/api/grant', { id: g.id }));
    p.append(b); grants.append(p);
  }
  const notes = $('notes'); notes.textContent = '';
  for (const n of v.notes || []) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = n; notes.append(p); }
  const log = $('log'); log.textContent = '';
  for (const l of v.log || []) { const li = document.createElement('li'); li.textContent = l; log.append(li); }
  $('version').textContent = 'Sleutel client ' + v.version + (v.paired ? ' · paired with ' + v.paired.host + ' as “' + v.paired.name + '”' : ' · not paired');
}
function chosen() {
  const next = JSON.parse(JSON.stringify(view.terms));
  for (const box of document.querySelectorAll('.kind')) {
    const k = box.dataset.kind, was = view.terms.terms[k] || { scope: 'off' }, scope = box.querySelector('.scope').value;
    if (scope !== 'allow') { next.terms[k] = scope === was.scope ? was : { scope }; continue; }
    const until = new Date(box.querySelector('.until').value).getTime();
    const ta = box.querySelector('.prefixes');
    const prefixes = ta ? ta.value.split('\n').map(x => x.trim()).filter(Boolean) : [];
    const same = was.scope === 'allow' && was.until === until && JSON.stringify(was.prefixes || []) === JSON.stringify(prefixes);
    next.terms[k] = same ? was : { scope: 'allow', set: Date.now(), until, ...(prefixes.length ? { prefixes } : {}) };
  }
  const s = next.settings;
  s.questionSeconds = +$('question').value; s.chatMinutes = +$('chat').value; s.hideSecrets = $('hide').checked;
  s.startAtSignIn = $('signin').checked; s.stayConnected = $('connected').checked; s.leaveTypedOut = $('typedout').checked; s.logDays = +$('logdays').value;
  return next;
}
async function load(live) {
  const r = await fetch('/api/view');
  if (!r.ok) { say('Open the Terms page again from the Sleutel client.'); return; }
  const v = await r.json();
  // Every few seconds only what the client says is drawn again, not the choices the person may be making.
  if (!live || !view || !!v.paired !== !!view.paired) { draw(v); return; }
  view.status = v.status;
  drawUpdate(v.update);
  $('status').textContent = v.status; $('pairing-line').textContent = v.pairing || '';
  $('left-line').hidden = !v.left; $('left-text').textContent = v.left === 1 ? '1 program from Sleutel commands is still running.' : v.left + ' programs from Sleutel commands are still running.';
  const log = $('log'); log.textContent = '';
  for (const l of v.log || []) { const li = document.createElement('li'); li.textContent = l; log.append(li); }
}
document.addEventListener('DOMContentLoaded', () => {
  $('save').addEventListener('click', () => call('/api/terms', { terms: chosen() }));
  $('paused').addEventListener('change', e => call(e.target.checked ? '/api/pause' : '/api/resume'));
  $('end-left').addEventListener('click', () => call('/api/end-left'));
  $('rotate').addEventListener('click', () => call('/api/rotate'));
  $('unpair').addEventListener('click', () => call('/api/unpair'));
  $('remove').addEventListener('click', () => call('/api/remove'));
  $('clear').addEventListener('click', () => call('/api/log/clear'));
  $('add-folder').addEventListener('click', () => addFolder(false));
  $('folder-confirm').addEventListener('click', () => addFolder(true));
  $('update-now').addEventListener('click', () => call('/api/update'));
  $('update-not-now').addEventListener('click', () => call('/api/update/not-now'));
  $('pair').addEventListener('click', () => call('/api/pair', { address: $('pair-address').value, code: $('pair-code').value, name: $('pair-name').value }));
  load(false);
  setInterval(() => load(true), 5000);
});
`
