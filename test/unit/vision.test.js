'use strict';
// Which models see pictures (web/app/chat/vision.js; design device-control §4.3, §4.5): only a model that can see a
// screenshot is offered the screen of a paired device. Per service; for OpenRouter by its catalog; for a service added
// by its address and for the local model by the person's own switch. And which pictures Claude takes as they are.
//   node --test test/unit/vision.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)).href);

test('seesPictures per service, the catalog flag, the own-service switch', async () => {
  const { seesPictures } = await load('chat/vision.js');
  const { PROVIDERS, fromCatalog, setOwnServices } = await load('core/providers.js');
  const { SETTINGS_SCHEMA } = await load('core/sync-rules.js');
  const sees = (p, model) => seesPictures(p, model, PROVIDERS[p]);
  // The services Sleutel knows: Claude, GPT and Gemini see pictures; DeepSeek does not.
  assert.equal(sees('anthropic', 'claude-haiku-5-5'), true);
  assert.equal(sees('openai', 'gpt-6-sol'), true);
  assert.equal(sees('gemini', 'gemini-3.8-flash'), true);
  assert.equal(sees('deepseek', 'deepseek-flash'), false);
  // OpenRouter: what its catalog says of each model (architecture.input_modalities), kept with the model the person took;
  // a model whose entry says nothing sees none.
  const kimi = { id: 'moonshotai/kimi-k3.1-pro', name: 'MoonshotAI: Kimi K3.1 Pro', architecture: { input_modalities: ['text', 'image'] } };
  const textOnly = { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek: DeepSeek V4 Pro', architecture: { input_modalities: ['text'] } };
  assert.deepEqual(fromCatalog(kimi), { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', pictures: true });
  assert.deepEqual(fromCatalog(textOnly), { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', pictures: false });
  assert.deepEqual(fromCatalog({ id: 'x/y', name: 'X: Y' }), { id: 'x/y', name: 'Y' }, 'a catalog that lists no modalities adds no flag');
  assert.deepEqual(fromCatalog({ id: 'x/z', architecture: {} }), { id: 'x/z', name: 'x/z' });
  assert.equal(sees('openrouter', fromCatalog(kimi)), true);
  assert.equal(sees('openrouter', fromCatalog(textOnly)), false);
  assert.equal(sees('openrouter', { id: 'x/y', name: 'Y' }), false, 'a model taken before the catalog said so');
  assert.equal(sees('openrouter', 'moonshotai/kimi-k3.1-pro'), false, 'an id alone says nothing about the model');
  // A service added by its address: its switch "This model can see pictures", off until the person turns it on.
  setOwnServices([{ id: 'own-abc123', name: 'Box', base: 'http://gpu-box:8000/v1' }, { id: 'own-def456', name: 'Eyes', base: 'https://api.example.com/v1', pictures: true },
    { id: 'own-ghi789', name: 'Yes?', base: 'https://x.test/v1', pictures: 'yes' }]);
  try {
    assert.equal(sees('own-abc123', 'any-model'), false);
    assert.equal(sees('own-def456', 'any-model'), true);
    assert.equal(sees('own-ghi789', 'any-model'), false, 'only a switch that is on counts');
    assert.equal(PROVIDERS['own-def456'].pictures, true);
    assert.equal(PROVIDERS['own-abc123'].pictures, false);
  } finally { setOwnServices(undefined); }
  // The local model sees none until its switch says so; nothing known sees none.
  assert.equal(sees('local', 'llama'), false);
  assert.equal(seesPictures('local', 'llama', { ...PROVIDERS.local, pictures: true }), true);
  assert.equal(seesPictures('gone-service', 'm', undefined), false);
  assert.equal(seesPictures('own-zzz999', 'm', undefined), false);
  // The switch travels with the service it belongs to (core/sync-rules.js), as a pick of the person.
  assert.equal(SETTINGS_SCHEMA('services#own-def456.pictures'), 'value');
  assert.equal(SETTINGS_SCHEMA('services#own-def456'), 'object');
});

test('a screenshot Claude takes as it is: within 1568 pixels a side and 1568 visual tokens', async () => {
  const { pictureFits } = await load('chat/vision.js');
  // claude-api shared/vision-coordinates.md: an image costs ceil(w/28) * ceil(h/28) visual tokens; the standard tier
  // takes 1568 px a side and 1568 tokens. 1920x1080 becomes 1456x819 there, not 1568x882; the device fits its
  // screenshots that way (design 4.4), and with the computer toolset a picture over the limits is refused, not resized.
  assert.equal(pictureFits('anthropic', 1456, 819), true);
  assert.equal(pictureFits('anthropic', 819, 1456), true);
  assert.equal(pictureFits('anthropic', 1568, 882), false);
  assert.equal(pictureFits('anthropic', 1920, 1080), false);
  assert.equal(pictureFits('anthropic', 1075, 1520), false);
  assert.equal(pictureFits('anthropic', 924, 1307), true);
  assert.equal(pictureFits('anthropic', 1568, 28), true);
  assert.equal(pictureFits('anthropic', 1569, 28), false, 'a side past 1568 pixels');
  assert.equal(pictureFits('anthropic', 0, 819), false);
  // The other services resize what they get themselves.
  assert.equal(pictureFits('openai', 1920, 1080), true);
  assert.equal(pictureFits('gemini', 4000, 3000), true);
});
