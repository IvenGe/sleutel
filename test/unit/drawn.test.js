'use strict';
// The keys the conversation is drawn with (web/app/ui/drawn.js: headKey, tailKey, chatKey, settingsKey), checked without
// a browser. ui/thread.js keeps what it drew of a message while its keys stay the same: the message itself and its place
// (headKey), what the parts under its text read of the messages around it (tailKey), the chat (chatKey) and the settings
// (settingsKey). A key that stays the same while something changed would leave an old message on the screen.
//   node --test test/unit/drawn.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'ui', 'drawn.js');
const load = () => import(pathToFileURL(FILE).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;

const q = (text, extra) => ({ role: 'user', content: [{ type: 'text', text }], ...extra });
const r = (text, extra) => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', ...extra });
const chatOf = (messages, extra = {}) => ({ id: 'c1', title: 'Trip', createdAt: 1, updatedAt: 1, messages, ...extra });
// A reply with most of what a reply can hold: steps, sources, usage, pictures, a run, the answers of other models.
const full = () => r('Here **it** is.', {
  steps: [{ t: 'cmd', label: 'Ran ls', command: 'ls', output: 'a\nb', done: true }],
  sources: [{ url: 'https://example.org/a', title: 'A' }], usage: { in: 10, out: 20 },
  images: { '#abc': { data: 'AAAA', mime: 'image/png', model: 'gpt-image-1' } }, runs: { k1: { out: '1\n', imgs: ['data:image/png;base64,AAAA'] } },
  compare: [{ id: 'x1', prov: 'openai', model: 'gpt-6-sol', text: 'Other words.' }],
});
// A text of 2 MB as base64 holds it: letters only.
const BIG = 2 * 1024 * 1024;
const big = (seed = 'A') => seed.repeat(BIG);
const at = (s, k, ch) => s.slice(0, k) + ch + s.slice(k + 1);

test('the module needs no page: it imports only core/cut.js and chat/cutoff.js', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  const imports = [...src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]).sort();
  same(imports, ['../chat/cutoff.js', '../core/cut.js']);
  same(Object.keys(await load()).sort(), ['chatKey', 'headKey', 'settingsKey', 'tailKey']);
});

test('headKey changes with every part of a message that is drawn, and with its place', async () => {
  const { headKey } = await load();
  const base = full(), key = headKey(base, 3);
  is(typeof key, 'string');
  is(headKey(structuredClone(base), 3), key, 'a copy of the same message has the same key');
  is(headKey(JSON.parse(JSON.stringify(base)), 3), key, 'also a copy read back from storage');
  const changes = {
    'a content text': m => { m.content[0].text = 'Here **it** was.'; },
    'a step field': m => { m.steps[0].output = 'a\nc'; },
    'versions': m => { m.versions = [[{ ...m }], [{ ...m }]]; m.vi = 1; },
    'vi': m => { m.versions = [[{}], [{}]]; m.vi = 0; },
    'pending': m => { m.pending = true; },
    'images': m => { m.images['#abc'].model = 'dall-e-3'; },
    'runs': m => { m.runs.k1.out = '2\n'; },
    'compare': m => { m.compare[0].text = 'Still other words.'; },
    'error': m => { m.error = 'The service did not answer.'; },
    'usage': m => { m.usage.out = 21; },
    'stopReason': m => { m.stopReason = 'max_tokens'; },
    'unfinished': m => { m.unfinished = true; },
    'sources': m => { m.sources.push({ url: 'https://example.org/b' }); },
    'agents': m => { m.agents = { n: 2, in: 5, out: 6 }; },
    'provider': m => { m.provider = 'openai'; },
    'model': m => { m.model = 'claude-sonnet-5-5'; },
    'effort': m => { m.effort = 'high'; },
    'planStep': m => { m.planStep = 2; },
    'cont': m => { m.cont = true; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const m = structuredClone(base); change(m);
    assert.notStrictEqual(headKey(m, 3), key, `${what} changes the key`);
  }
  // A versions list that switches back to the version it showed reads the same again.
  const v = structuredClone(base); v.versions = [[{}], [{}]]; v.vi = 1;
  const w = structuredClone(v); w.vi = 0; assert.notStrictEqual(headKey(w, 3), headKey(v, 3));
  w.vi = 1; is(headKey(w, 3), headKey(v, 3));
  assert.notStrictEqual(headKey(base, 4), key, 'another place changes the key');
  assert.notStrictEqual(headKey(q('Hello'), 0), headKey(q('Hello.'), 0), 'a question changes its key with its text');
});

test('a large picture or chart is compared by its length and three parts of it, so its key stays short', async () => {
  const { headKey } = await load();
  // Where the 2 MB stand: the bytes of an attached picture, a picture that was made, and a chart of a run.
  const places = {
    'content[].source.data': (m, s) => { m.content.push({ type: 'image', fileName: 'p.png', source: { type: 'base64', media_type: 'image/png', data: s } }); },
    'images[k].data': (m, s) => { m.images['#abc'].data = s; },
    'runs[k].imgs': (m, s) => { m.runs.k1.imgs = ['data:image/png;base64,' + s]; },
  };
  for (const [where, put] of Object.entries(places)) {
    const with_ = s => { const m = full(); put(m, s); return headKey(m, 1); };
    const key = with_(big());
    assert.ok(key.length < 2000, `${where}: the key is short (${key.length} characters)`);
    is(with_(big()), key, `${where}: the same picture gives the same key`);
    const s = big(), mid = Math.floor(s.length / 2);
    for (const [what, other] of [['another length', s + 'A'], ['another first part', at(s, 10, 'B')],
      ['another middle part', at(s, mid, 'B')], ['another last part', at(s, s.length - 10, 'B')]]) {
      assert.notStrictEqual(with_(other), key, `${where}: ${what} changes the key`);
    }
  }
  // A text the person reads is compared whole, however long: one letter in the middle of 2 MB changes the key.
  const long = big('x'), a = headKey(r(long), 1), b = headKey(r(at(long, BIG / 2 + 7, 'y')), 1);
  assert.notStrictEqual(a, b);
});

test('a message that cannot be written out gets a key that matches no other', async () => {
  const { headKey } = await load();
  const m = r('Loop'); m.self = m;
  const one = headKey(m, 0), two = headKey(m, 0);
  is(typeof one, 'string');
  assert.notStrictEqual(one, two, 'drawn again, the message is drawn anew');
  assert.notStrictEqual(one, headKey(r('Loop'), 0));
});

test('tailKey changes with what the parts under a message read of the messages around it', async () => {
  const { tailKey } = await load();
  // The last message or not (Retry, Ask … instead, the notes, Continue).
  const two = chatOf([q('One'), r('Two')]), three = chatOf([q('One'), r('Two'), q('Three')]);
  assert.notStrictEqual(tailKey(two, 1), tailKey(three, 1), 'a reply that is no longer the last');
  is(tailKey(chatOf([q('One'), r('Two')]), 1), tailKey(two, 1), 'the same chat gives the same key');
  // A question's Delete: its reply being written, or with other versions.
  const plain = tailKey(two, 0);
  assert.notStrictEqual(tailKey(chatOf([q('One'), r('Two', { pending: true })]), 0), plain, 'the reply after it is being written');
  assert.notStrictEqual(tailKey(chatOf([q('One'), r('Two', { versions: [[{}], [{}]], vi: 1 })]), 0), plain, 'the reply after it got versions');
  // Continue under a reply that was cut off, which reads the question before it.
  const cut = chatOf([q('One'), r('Two', { stopReason: 'max_tokens' })]);
  assert.notStrictEqual(tailKey(cut, 1), tailKey(chatOf([q('One', { planStep: 1 }), r('Two', { stopReason: 'max_tokens' })]), 1),
    'the reply to a step of a plan has no Continue of its own');
  assert.notStrictEqual(tailKey(cut, 1), tailKey(chatOf([q('One'), r('Two', { stopReason: 'max_tokens' }), q('More')]), 1));
});

test('chatKey changes with what the drawing reads of the chat, not with its messages or its marks', async () => {
  const { chatKey } = await load();
  const base = () => chatOf([q('One'), r('Two')], { labels: ['work'], projectId: 'p1', maskMap: { '[NAME-1]': 'Ann' }, computers: { main: 'e1' }, plan: { steps: [] } });
  const key = chatKey(base());
  is(chatKey(structuredClone(base())), key);
  const ignored = {
    messages: c => { c.messages.push(q('Three')); }, updatedAt: c => { c.updatedAt = 99; }, unread: c => { c.unread = true; },
    canvas: c => { c.canvas = { title: 'Doc', versions: [{ text: 'x' }], vi: 0 }; }, cut: c => { c.cut = ['a.b']; },
    brief: c => { c.brief = 'Short.'; }, namesSeen: c => { c.namesSeen = { Ann: 1 }; },
  };
  for (const [what, change] of Object.entries(ignored)) { const c = base(); change(c); is(chatKey(c), key, `${what} leaves the key as it is`); }
  const read = {
    title: c => { c.title = 'Other trip'; }, labels: c => { c.labels = ['home']; }, maskMap: c => { c.maskMap['[NAME-2]'] = 'Bob'; },
    computers: c => { c.computers = { main: 'e2' }; }, plan: c => { c.plan = { steps: [{ text: 'Go' }] }; }, private: c => { c.private = true; },
    projectId: c => { c.projectId = 'p2'; },
  };
  for (const [what, change] of Object.entries(read)) { const c = base(); change(c); assert.notStrictEqual(chatKey(c), key, `${what} changes the key`); }
  const loop = base(); loop.self = loop;
  assert.notStrictEqual(chatKey(loop), chatKey(loop), 'a chat that cannot be written out matches nothing');
});

test('settingsKey changes with the settings the drawing reads, and holds no part of them', async () => {
  const { settingsKey } = await load();
  const base = () => ({
    provider: 'anthropic', model: 'claude-haiku-5-5', keys: { openai: 'sk-zq-secret-one' }, prices: { 'anthropic::claude-haiku-5-5': { in: 1, out: 5 } },
    models: { anthropic: [{ id: 'claude-haiku-5-5' }] }, mask: { on: false }, sandbox: { envs: [{ id: 'e1', name: 'Web', hosts: ['a.org'] }] },
    spend: { days: { '2026-12-30': { 'anthropic::x': { in: 1, out: 2, n: 1 } } } }, saved: { local: 1, frontier: 2 }, effortOk: { a: 1 }, maskSeen: { x: 1 },
  });
  const s = base(), was = structuredClone(s), key = settingsKey(s);
  same(s, was, 'the settings are left as they were');
  assert.ok(typeof key === 'number' || (typeof key === 'string' && /^\d{1,24}$/.test(key)), `a number or a short string of digits: ${key}`);
  assert.doesNotMatch(String(key), /secret|anthropic|claude/);
  is(settingsKey(base()), key);
  const read = {
    prices: x => { x.prices['anthropic::claude-haiku-5-5'].out = 6; }, models: x => { x.models.anthropic.push({ id: 'claude-opus-5-5' }); },
    'a key': x => { x.keys.openai = 'sk-zq-secret-two'; }, 'a mask setting': x => { x.mask.on = true; },
    'an environment': x => { x.sandbox.envs[0].hosts.push('b.org'); }, 'the model': x => { x.model = 'claude-sonnet-5-5'; },
  };
  for (const [what, change] of Object.entries(read)) { const x = base(); change(x); assert.notStrictEqual(settingsKey(x), key, `${what} changes the key`); }
  const written = {
    spend: x => { x.spend.days['2026-12-30']['anthropic::x'].n = 2; }, saved: x => { x.saved.local = 5; },
    effortOk: x => { x.effortOk.b = 2; }, maskSeen: x => { x.maskSeen.y = 1; },
  };
  for (const [what, change] of Object.entries(written)) { const x = base(); change(x); is(settingsKey(x), key, `${what} leaves the key as it is`); }
});

test('a picture changed in place outside the three parts changes the key of that message from one draw to the next', async () => {
  const { headKey } = await load();
  // ui/thread.js gives each message what its last key met (mem), and keeps it with the element for the next draw.
  const places = {
    'content[].source.data': [(m, s) => { m.content.push({ type: 'image', fileName: 'p.png', source: { type: 'base64', media_type: 'image/png', data: s } }); }, m => m.content[1].source, 'data'],
    'images[k].data': [(m, s) => { m.images['#abc'].data = s; }, m => m.images['#abc'], 'data'],
    'runs[k].imgs': [(m, s) => { m.runs.k1.imgs = ['data:image/png;base64,' + s]; }, m => m.runs.k1.imgs, 0],
  };
  for (const [where, [put, holderOf, k]] of Object.entries(places)) {
    const withPicture = () => { const m = full(); put(m, big()); return m; };
    const m = withPicture(), mem = {}, first = headKey(m, 1, mem);
    is(first, headKey(withPicture(), 1), `${where}: the first key is the one without mem, as of a copy`);
    is(headKey(m, 1, mem), first, `${where}: drawn again unchanged, the same key`);
    // One letter at a quarter of the string: not in its first, middle or last part, and the same length.
    const holder = holderOf(m), quarter = Math.floor(holder[k].length / 4);
    holder[k] = at(holder[k], quarter, 'B');
    const second = headKey(m, 1, mem);
    assert.notStrictEqual(second, first, `${where}: the changed picture changes the key`);
    is(headKey(m, 1, mem), second, `${where}: and then stays the same`);
    assert.ok(second.length < 2000, `${where}: the key stays short (${second.length} characters)`);
    // Changed back, it is again another picture than the one drawn last.
    holder[k] = at(holder[k], quarter, 'A');
    assert.notStrictEqual(headKey(m, 1, mem), second, `${where}: changed back, the key changes again`);
  }
});
