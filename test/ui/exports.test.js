'use strict';
// What a chat or a reply becomes as a file: Markdown, Word, PDF and Excel, as the user downloads them from the menus.
// The files are read back here: Markdown with the page's own Markdown reader, Word and Excel by unpacking them with
// the page's JSZip, PDF with the page's PDF reader.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); await ui.use('anthropic', 'claude-haiku-5-5'); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

// Adds a chat with these messages ([role, text] pairs) and opens it. Replies are Claude Haiku's.
const addChat = (title, msgs) => ui.sl(([title, msgs]) => {
  const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at = Date.now();
  window.__sl.chats.push({ id, title, pinned: false, createdAt: at, updatedAt: at, titled: true,
    messages: msgs.map(([role, text]) => role === 'user' ? { role, content: [{ type: 'text', text }] } : { role, content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }) });
  window.__sl.saveChats(); window.__sl.openChat(id); return id;
}, [title, msgs]);
// Clicks and gives the file that the click downloads: its name and its bytes.
async function download(click) {
  const [dl] = await Promise.all([ui.page.waitForEvent('download', { timeout: 60000 }), click()]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(await dl.path()) };
}
// Chooses an entry in the menu of a chat in the sidebar.
async function chatMenu(name, entry) {
  const row = ui.page.locator('#chatList .chat-item').filter({ has: ui.page.locator(`.chat-more[aria-label="Options for ${name}"]`) });
  await row.hover(); await row.locator('.chat-more').click(); await ui.page.waitForSelector('.menu');
  await ui.page.locator('.menu button').filter({ hasText: entry }).first().click();
}
// The blocks the page's Markdown reader makes of a text: type, and the text of headings and code.
const blocks = md => ui.sl(md => marked.lexer(md).filter(t => t.type !== 'space').map(t => t.type + (t.type === 'heading' || t.type === 'code' ? ': ' + t.text : '')), md);
// The parts of a Word or Excel file (a zip), as text.
const unzip = (bytes, names) => ui.sl(async ([b64, names]) => { const z = await JSZip.loadAsync(b64, { base64: true }); return Promise.all(names.map(n => z.file(n).async('string'))); }, [bytes.toString('base64'), names]);

/* ================= a chat as a file ================= */

test('a chat whose reply stopped inside a code block downloads with the messages after it outside the code', async () => {
  await addChat('Cut off chat', [['user', 'write a script'], ['assistant', 'Here it is:\n\n```python\nprint("half a scr'],
    ['user', 'Thanks. Now explain **why** it works.'], ['assistant', 'Because of *this*.\n\n## Details\n\nMore text.']]);
  const md = await download(() => chatMenu('Cut off chat', 'Download as Markdown'));
  assert.equal(md.name, 'cut-off-chat.md');
  assert.deepEqual(await blocks(md.bytes.toString('utf8')), ['heading: Cut off chat', 'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'paragraph', 'code: print("half a scr',
    'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'paragraph', 'heading: Details', 'paragraph']);
  // Word is made from the same Markdown: the later messages are paragraphs and headings, not lines of code.
  const word = await download(() => chatMenu('Cut off chat', 'Download as Word'));
  const [doc] = await unzip(word.bytes, ['word/document.xml']);
  const paras = [...doc.matchAll(/<w:p>(?:<w:pPr><w:pStyle w:val="(\w+)"\/>.*?<\/w:pPr>)?(.*?)<\/w:p>/g)].map(m => [m[1] || 'Normal', [...m[2].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(t => t[1]).join('')]).filter(p => p[1]);
  assert.deepEqual(paras, [['Heading1', 'Cut off chat'], ['Heading2', 'You'], ['Normal', 'write a script'], ['Heading2', 'Claude Haiku 5.5'], ['Normal', 'Here it is:'], ['Code', 'print(&quot;half a scr'],
    ['Heading2', 'You'], ['Normal', 'Thanks. Now explain why it works.'], ['Heading2', 'Claude Haiku 5.5'], ['Normal', 'Because of this.'], ['Heading2', 'Details'], ['Normal', 'More text.']]);
});

test('a reply that stopped inside a code block in a list item is closed inside that item', async () => {
  await addChat('Cut off list', [['user', 'how?'], ['assistant', '1. Run this:\n   ```bash\n   ls -la'], ['user', 'And then?']]);
  const md = await download(() => chatMenu('Cut off list', 'Download as Markdown'));
  assert.deepEqual(await blocks(md.bytes.toString('utf8')), ['heading: Cut off list', 'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'list', 'heading: You', 'paragraph']);
});
