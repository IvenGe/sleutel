'use strict';
// The settings of the API (lib/config.js): what each variable of the environment becomes, what counts when it
// is not set, and when the server refuses to start. The environment is handed in, so no test changes the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const readConfig = require('../../lib/config');

test('with only DEV_EMAIL set, everything else has its default', () => {
  assert.deepEqual(readConfig({ DEV_EMAIL: 'Dev@Example.com' }), {
    port: 8787, dataDir: '/data', team: '', auds: [], allowed: [], devEmail: 'dev@example.com', runnerUrl: '', runnerToken: '', maxBody: 100 * 1024 * 1024,
    bases: { anthropic: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com' },
    siteKeys: { anthropic: undefined }, anthropicPerMinute: 60, scheduler: true });
});

test('every variable is read', () => {
  const c = readConfig({ PORT: '9000', DATA_DIR: '/srv/sleutel', CF_TEAM_DOMAIN: 'https://team.example.com//', CF_ACCESS_AUD: ' aud-1, aud-2 ,,', ALLOWED_EMAILS: 'Ann@Example.com , bob@example.com',
    RUNNER_URL: 'http://runner:8790/', RUNNER_TOKEN: 'secret', MAX_BODY_MB: '5', BASE_ANTHROPIC: 'http://mock/anthropic/v1', BASE_OPENAI: 'http://mock/openai/v1', BASE_DEEPSEEK: 'http://mock/deepseek',
    SITE_ANTHROPIC_KEY: 'site-key', SITE_ANTHROPIC_PER_MINUTE: '5', NO_SCHEDULER: '1' });
  assert.deepEqual(c, {
    port: 9000, dataDir: '/srv/sleutel', team: 'https://team.example.com', auds: ['aud-1', 'aud-2'], allowed: ['ann@example.com', 'bob@example.com'], devEmail: '',
    runnerUrl: 'http://runner:8790', runnerToken: 'secret', maxBody: 5 * 1024 * 1024,
    bases: { anthropic: 'http://mock/anthropic/v1', openai: 'http://mock/openai/v1', deepseek: 'http://mock/deepseek' }, siteKeys: { anthropic: 'site-key' }, anthropicPerMinute: 5, scheduler: false });
});

test('only these variables are looked at', () => {
  const seen = new Set();
  readConfig(new Proxy({ DEV_EMAIL: 'dev@example.com' }, { get(target, name) { seen.add(name); return target[name]; } }));
  assert.deepEqual([...seen].sort(), ['ALLOWED_EMAILS', 'BASE_ANTHROPIC', 'BASE_DEEPSEEK', 'BASE_OPENAI', 'CF_ACCESS_AUD', 'CF_TEAM_DOMAIN', 'DATA_DIR', 'DEV_EMAIL', 'MAX_BODY_MB', 'NO_SCHEDULER',
    'PORT', 'RUNNER_TOKEN', 'RUNNER_URL', 'SITE_ANTHROPIC_KEY', 'SITE_ANTHROPIC_PER_MINUTE']);
});

test('messages a minute per person through the key of the site: 60 when not set or not a number, and at least 1', () => {
  const perMinute = v => readConfig({ DEV_EMAIL: 'd@example.com', SITE_ANTHROPIC_PER_MINUTE: v }).anthropicPerMinute;
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '4', '250'].map(perMinute), [60, 60, 60, 60, 1, 1, 4, 250]);
});

test('without DEV_EMAIL, the Cloudflare team and the application tag are both needed', () => {
  const why = { message: 'CF_TEAM_DOMAIN and CF_ACCESS_AUD are required (or DEV_EMAIL for local testing).' };
  assert.throws(() => readConfig({}), why);
  assert.throws(() => readConfig({ CF_TEAM_DOMAIN: 'https://team.example.com' }), why);
  assert.throws(() => readConfig({ CF_ACCESS_AUD: 'aud-1' }), why);
  assert.throws(() => readConfig({ CF_TEAM_DOMAIN: 'https://team.example.com', CF_ACCESS_AUD: ' , ' }), why);
  assert.throws(() => readConfig({ CF_TEAM_DOMAIN: '///', CF_ACCESS_AUD: 'aud-1' }), why);
  assert.doesNotThrow(() => readConfig({ CF_TEAM_DOMAIN: 'https://team.example.com', CF_ACCESS_AUD: 'aud-1' }));
  assert.doesNotThrow(() => readConfig({ DEV_EMAIL: 'dev@example.com' }));
});

test('a variable that is set but empty counts as not set', () => {
  const c = readConfig({ DEV_EMAIL: 'dev@example.com', PORT: '', DATA_DIR: '', MAX_BODY_MB: '', BASE_OPENAI: '', NO_SCHEDULER: '', RUNNER_URL: '' });
  assert.equal(c.port, 8787); assert.equal(c.dataDir, '/data'); assert.equal(c.maxBody, 100 * 1024 * 1024); assert.equal(c.bases.openai, 'https://api.openai.com/v1');
  assert.equal(c.scheduler, true); assert.equal(c.runnerUrl, '');
});

test('the scheduler is off for any value of NO_SCHEDULER, also "0"', () => {
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', NO_SCHEDULER: '0' }).scheduler, false);
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', NO_SCHEDULER: 'false' }).scheduler, false);
});

test('a number that is not a number is taken as it is (and then means: no number)', () => {
  const c = readConfig({ DEV_EMAIL: 'd@example.com', PORT: 'abc', MAX_BODY_MB: 'lots' });
  assert.ok(Number.isNaN(c.port)); assert.ok(Number.isNaN(c.maxBody));
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', PORT: '8080abc' }).port, 8080);
});
