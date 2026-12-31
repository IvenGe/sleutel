'use strict';
// Which Claude models get the screen of a paired device as Anthropic's computer toolset, and which the neutral screen
// tool (web/app/core/providers.js toolset, web/app/paired/actions.js toolsetFor; design device-control §4.4, with the
// facts of the newest claude-api reference: shared/tool-use-concepts.md § Computer Use, shared/model-migration.md,
// shared/platform-availability.md, shared/error-codes.md).
//   node --test test/unit/toolset-models.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)).href);

// The model ids of shared/models.md.
const TAKE = ['claude-fable-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-mythos-5', 'claude-mythos-5-1', 'claude-mythos-5-2', 'claude-mythos-preview',
  'claude-opus-5', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-opus-4-8', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
const NOT = ['claude-opus-4-7', 'claude-opus-4-6', 'claude-opus-4-5', 'claude-opus-4-5-20251101', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'claude-haiku-4-5-20251001',
  'claude-sonnet-4-5-20250929', 'claude-opus-4-1-20250805', 'claude-opus-4-20250514', 'claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022', 'gpt-6-sol', ''];

test('the toolset regex takes Fable, Mythos, Opus 5.x, Opus 4.8, Sonnet 5.x and Haiku 5.5, and not Opus 4.5–4.7, Sonnet 4.6 or Haiku 4.5', async () => {
  const { PROVIDERS } = await load('core/providers.js');
  const re = PROVIDERS.anthropic.toolset;
  assert.ok(re instanceof RegExp, 'PROVIDERS.anthropic.toolset is the rule');
  for (const id of TAKE) assert.equal(re.test(id), true, id);
  for (const id of NOT) assert.equal(re.test(id), false, id || '(none)');
  // No other service speaks Anthropic's computer toolset.
  for (const p of Object.keys(PROVIDERS).filter(p => p !== 'anthropic')) assert.equal(PROVIDERS[p].toolset, undefined, p);
});

test('a model takes the toolset entry unless this browser saw it refuse it; a refusal is known by its words', async () => {
  const { PROVIDERS } = await load('core/providers.js');
  const { toolsetFor, toolsetRefused, TOOLSET } = await load('paired/actions.js');
  const { SETTINGS_SCHEMA } = await load('core/sync-rules.js');
  // The entry (claude-api shared/tool-use-concepts.md § Computer Use): one tools entry, no name and no display size;
  // configs turns off the members Sleutel does not offer (design 4.4: a button held between two calls would stay
  // pressed across a question or a stop).
  assert.deepEqual(TOOLSET, { type: 'computer_toolset_20260801', configs: { left_mouse_down: { enabled: false }, left_mouse_up: { enabled: false }, hold_key: { enabled: false } } });
  assert.equal(toolsetFor('anthropic', 'claude-opus-5-5', PROVIDERS.anthropic, {}), TOOLSET);
  assert.equal(toolsetFor('anthropic', 'claude-opus-5-5', PROVIDERS.anthropic), TOOLSET, 'nothing learned yet');
  assert.equal(toolsetFor('anthropic', 'claude-opus-4-7', PROVIDERS.anthropic, {}), null, 'an older model gets the screen tool');
  assert.equal(toolsetFor('anthropic', 'claude-opus-4-8', PROVIDERS.anthropic, { 'claude-opus-4-8': false }), null, 'a model that refused the toolset here gets the screen tool');
  assert.equal(toolsetFor('anthropic', 'claude-opus-5', PROVIDERS.anthropic, { 'claude-opus-4-8': false }), TOOLSET, 'what one model refused counts for that model only');
  assert.equal(toolsetFor('openai', 'gpt-6-sol', PROVIDERS.openai, {}), null);
  assert.equal(toolsetFor('anthropic', 'claude-opus-5', undefined, {}), null);
  // A 400 that names the toolset is a refusal of it (shared/error-codes.md: "'<model>' does not support tool types:
  // <type>."); any other answer is not.
  assert.equal(toolsetRefused(400, "'claude-opus-4-8' does not support tool types: computer_toolset_20260801. Did you mean one of computer_20251124?"), true);
  assert.equal(toolsetRefused(400, 'tools.0: Input tag \'computer_toolset_20260801\' found using \'type\' does not match any of the expected tags'), true);
  assert.equal(toolsetRefused(400, 'messages.1: the tool_result of toolu_1 lacks toolset_name'), false);
  assert.equal(toolsetRefused(529, 'computer_toolset_20260801 is overloaded'), false);
  assert.equal(toolsetRefused(400, ''), false);
  // What this browser learned stays in this browser: a model may take the toolset through another route elsewhere.
  assert.equal(SETTINGS_SCHEMA('toolsetOk'), 'device');
});
