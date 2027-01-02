'use strict';
// The settings of the API (lib/config.js): what each variable of the environment becomes, what counts when it
// is not set, and when the server refuses to start. The environment is handed in, so no test changes the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const readConfig = require('../../lib/config');

const MB = 1024 * 1024, DAY = 86400e3;

test('with only DEV_EMAIL set, everything else has its default (a body: 40 MB at most, SYNC-DESIGN 3.3; deleted chats kept 60 days, 1 GB per account, 3.7)', () => {
  assert.deepEqual(readConfig({ DEV_EMAIL: 'Dev@Example.com' }), {
    port: 8787, dataDir: '/data', team: '', auds: [], allowed: [], devEmail: 'dev@example.com', runnerUrl: '', runnerToken: '', maxBody: 40 * 1024 * 1024,
    bases: { anthropic: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com' },
    siteKeys: { anthropic: undefined }, anthropicPerMinute: 60, siteLimit: null, limitsFile: '', ownerEmail: null, scheduler: true,
    files: { maxFile: 256 * MB, part: 8 * MB, quota: 2048 * MB, minFree: 2048 * MB, graceMs: 7 * DAY },
    sync: { old: 'auto', maxChat: 32 * MB, maxProposals: 256 * MB, page: 16 * MB }, trash: { days: 60, maxBytes: 1024 * MB },
    backup: { dir: '', keep: 14, hour: 2 } });
});

test('every variable is read', () => {
  const c = readConfig({ PORT: '9000', DATA_DIR: '/srv/sleutel', CF_TEAM_DOMAIN: 'https://team.example.com//', CF_ACCESS_AUD: ' aud-1, aud-2 ,,', ALLOWED_EMAILS: 'Ann@Example.com , bob@example.com',
    RUNNER_URL: 'http://runner:8790/', RUNNER_TOKEN: 'secret', MAX_BODY_MB: '5', BASE_ANTHROPIC: 'http://mock/anthropic/v1', BASE_OPENAI: 'http://mock/openai/v1', BASE_DEEPSEEK: 'http://mock/deepseek',
    SITE_ANTHROPIC_KEY: 'site-key', SITE_ANTHROPIC_PER_MINUTE: '5', SITE_ANTHROPIC_LIMIT: '20', SITE_ANTHROPIC_LIMITS_FILE: '/owner/limits', OWNER_EMAIL: ' Owner@Example.Test ', NO_SCHEDULER: '1',
    FILES_MAX_MB: '100', FILES_PART_MB: '4', FILES_QUOTA_MB: '500', FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '0', SYNC_OLD: 'closed', MAX_CHAT_MB: '10', PROPOSALS_MAX_MB: '64', PAGE_MB: '4',
    TRASH_DAYS: '30', TRASH_MAX_MB: '500', BACKUP_DIR: '/backups', BACKUP_KEEP: '7', BACKUP_HOUR: '23' });
  assert.deepEqual(c, {
    port: 9000, dataDir: '/srv/sleutel', team: 'https://team.example.com', auds: ['aud-1', 'aud-2'], allowed: ['ann@example.com', 'bob@example.com'], devEmail: '',
    runnerUrl: 'http://runner:8790', runnerToken: 'secret', maxBody: 5 * 1024 * 1024,
    bases: { anthropic: 'http://mock/anthropic/v1', openai: 'http://mock/openai/v1', deepseek: 'http://mock/deepseek' }, siteKeys: { anthropic: 'site-key' }, anthropicPerMinute: 5, siteLimit: 20e6, limitsFile: '/owner/limits', ownerEmail: 'owner@example.test', scheduler: false,
    files: { maxFile: 100 * MB, part: 4 * MB, quota: 500 * MB, minFree: 0, graceMs: 0 }, sync: { old: 'closed', maxChat: 10 * MB, maxProposals: 64 * MB, page: 4 * MB },
    trash: { days: 30, maxBytes: 500 * MB }, backup: { dir: '/backups', keep: 7, hour: 23 } });
});

test('only these variables are looked at', () => {
  const seen = new Set();
  readConfig(new Proxy({ DEV_EMAIL: 'dev@example.com' }, { get(target, name) { seen.add(name); return target[name]; } }));
  assert.deepEqual([...seen].sort(), ['ALLOWED_EMAILS', 'BACKUP_DIR', 'BACKUP_HOUR', 'BACKUP_KEEP', 'BASE_ANTHROPIC', 'BASE_DEEPSEEK', 'BASE_OPENAI', 'CF_ACCESS_AUD', 'CF_TEAM_DOMAIN', 'DATA_DIR', 'DEV_EMAIL',
    'FILES_GRACE_DAYS', 'FILES_MAX_MB', 'FILES_MIN_FREE_MB', 'FILES_PART_MB', 'FILES_QUOTA_MB', 'MAX_BODY_MB', 'MAX_CHAT_MB', 'NO_SCHEDULER', 'OWNER_EMAIL',
    'PAGE_MB', 'PORT', 'PROPOSALS_MAX_MB', 'RUNNER_TOKEN', 'RUNNER_URL', 'SITE_ANTHROPIC_KEY', 'SITE_ANTHROPIC_LIMIT', 'SITE_ANTHROPIC_LIMITS_FILE', 'SITE_ANTHROPIC_PER_MINUTE', 'SYNC_OLD', 'TRASH_DAYS', 'TRASH_MAX_MB']);
});

test('sync: SYNC_OLD is auto or closed (any case, white space around it), and anything else stops the start; the three limits are whole MB, at least 1 (SYNC-DESIGN 3.7)', () => {
  const sync = env => readConfig({ DEV_EMAIL: 'd@example.com', ...env }).sync;
  assert.deepEqual([undefined, '', 'auto', 'AUTO', ' closed ', 'Closed'].map(v => sync({ SYNC_OLD: v }).old), ['auto', 'auto', 'auto', 'auto', 'closed', 'closed']);
  for (const v of ['close', 'off', '0', 'yes']) assert.throws(() => sync({ SYNC_OLD: v }), { message: `SYNC_OLD is auto or closed, not "${v}".` }, v);
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '32', '40.5', '500'].map(v => sync({ MAX_CHAT_MB: v }).maxChat / MB), [32, 32, 32, 1, 1, 1, 32, 40, 500]);
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '256', '1024'].map(v => sync({ PROPOSALS_MAX_MB: v }).maxProposals / MB), [256, 256, 256, 1, 1, 1, 256, 1024]);
  // PAGE_MB: what one answer of a labelled pull holds at most (one record larger than that comes alone)
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '16', '2.9', '64'].map(v => sync({ PAGE_MB: v }).page / MB), [16, 16, 16, 1, 1, 1, 16, 2, 64]);
});

test('the trash (SYNC-DESIGN 3.4 Clean-up, 3.7): TRASH_DAYS whole days, at least 1, default 60; TRASH_MAX_MB whole MB, at least 1, default 1024', () => {
  const trash = env => readConfig({ DEV_EMAIL: 'd@example.com', ...env }).trash;
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '60', '7.9', '3650'].map(v => trash({ TRASH_DAYS: v }).days), [60, 60, 60, 1, 1, 1, 60, 7, 3650]);
  assert.deepEqual([undefined, '', 'lots', '0', '-3', '1', '1024', '2.5', '50000'].map(v => trash({ TRASH_MAX_MB: v }).maxBytes / MB), [1024, 1024, 1024, 1, 1, 1, 1024, 2, 50000]);
});

test('the file store: no number gives the default, a number out of range the bound; a file is never larger than the quota', () => {
  const files = env => readConfig({ DEV_EMAIL: 'd@example.com', ...env }).files;
  const each = (name, values) => values.map(v => files({ [name]: v }));
  assert.deepEqual(each('FILES_MAX_MB', [undefined, '', 'lots', '0', '-5', '1', '300', '4000']).map(f => f.maxFile / MB), [256, 256, 256, 1, 1, 1, 300, 2048], 'at least 1, at most the quota');
  assert.deepEqual(each('FILES_PART_MB', [undefined, 'x', '0', '1', '8', '64', '65', '1000']).map(f => f.part / MB), [8, 8, 1, 1, 8, 64, 64, 64], '1 to 64');
  assert.deepEqual(each('FILES_QUOTA_MB', [undefined, 'x', '-1', '0', '1', '10000']).map(f => f.quota / MB), [2048, 2048, 0, 0, 1, 10000], 'at least 0; 0 is off');
  assert.deepEqual(each('FILES_MIN_FREE_MB', [undefined, 'x', '-1', '0', '50']).map(f => f.minFree / MB), [2048, 2048, 0, 0, 50]);
  assert.deepEqual(each('FILES_GRACE_DAYS', [undefined, 'x', '-1', '0', '30', '3650', '4000']).map(f => f.graceMs / DAY), [7, 7, 0, 0, 30, 3650, 3650], '0 to 3650');
  assert.equal(files({ FILES_QUOTA_MB: '1' }).maxFile, MB, 'the largest file is the quota');
  assert.equal(files({ FILES_QUOTA_MB: '0', FILES_MAX_MB: '4000' }).maxFile, 4000 * MB, 'with the store off the quota does not bound it');
  assert.equal(files({ FILES_PART_MB: '2.5' }).part, 2 * MB, 'whole numbers, as the other settings');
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
  assert.equal(c.port, 8787); assert.equal(c.dataDir, '/data'); assert.equal(c.maxBody, 40 * 1024 * 1024); assert.equal(c.bases.openai, 'https://api.openai.com/v1');
  assert.equal(c.scheduler, true); assert.equal(c.runnerUrl, '');
});

test('the scheduler is off for any value of NO_SCHEDULER, also "0"', () => {
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', NO_SCHEDULER: '0' }).scheduler, false);
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', NO_SCHEDULER: 'false' }).scheduler, false);
});

// Changed on purpose (IMPROVE5, server-4): MAX_BODY_MB that is no whole number used to be taken as it is (NaN), and the
// API then took bodies of any size. Now it means the default, 40 MB, and the least is 1 MB (0 refused every body with a
// byte in it). PORT is taken as it is, as before.
test('a number that is not a number is taken as it is (and then means: no number), but MAX_BODY_MB that is none keeps the limit on bodies', () => {
  const MB = 1024 * 1024;
  const c = readConfig({ DEV_EMAIL: 'd@example.com', PORT: 'abc', MAX_BODY_MB: 'lots' });
  assert.ok(Number.isNaN(c.port)); assert.equal(c.maxBody, 40 * MB, 'lots: the default, 40 MB');
  assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', PORT: '8080abc' }).port, 8080);
  const body = v => readConfig({ DEV_EMAIL: 'd@example.com', MAX_BODY_MB: v }).maxBody / MB;
  assert.deepEqual(['0', '-5', '12', '12abc', '', undefined, 'forty', '1', '100'].map(body), [1, 1, 12, 12, 40, 40, 40, 1, 100]);
});

// IMPROVE5 fix round (both checkers): the README said 'a value that is no whole number means 40', while the API takes
// the whole number a value begins with (12.5 is 12 MB, 1e3 is 1 MB, which refuses every upload over 1 MB). The line
// now says what counts and gives examples; each example is what the API takes.
test('the README says what a MAX_BODY_MB that is no plain whole number counts as, with examples the API takes so', () => {
  const fs = require('fs'), path = require('path');
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'README.md'), 'utf8');
  const item = readme.split(/\n(?=- |\S)/).find(p => p.startsWith('- `MAX_BODY_MB`'));
  assert.ok(item, 'the README has a MAX_BODY_MB item');
  const text = item.replace(/\s+/g, ' ');
  assert.match(text, /A value that does not begin with a whole number means 40/);
  assert.match(text, /the least is 1\b/);
  assert.match(text, /A larger body is read to its end/, 'what is read to its end is the body, not the value');
  const examples = [...text.matchAll(/\b(\d[\w.]*) is (\d+)\b/g)];
  assert.ok(examples.length >= 2, 'the item gives examples: ' + text);
  for (const [, value, mb] of examples) assert.equal(readConfig({ DEV_EMAIL: 'd@example.com', MAX_BODY_MB: value }).maxBody, +mb * MB, value);
  assert.ok(examples.some(([, value]) => value === '1e3'), 'the item warns that 1e3 is no thousand');
});

// What each person may spend on the site's key a month (lib/ledger.js createMeter): dollars with at most two decimals, in
// micro-dollars here; empty for no limit. Anything else is a mistake that would leave the key without the limit its owner
// meant, so the server refuses to start, as it does for SYNC_OLD.
test('SITE_ANTHROPIC_LIMIT is dollars a month per person, empty for none, and anything else stops the start', () => {
  const limit = v => readConfig({ DEV_EMAIL: 'd@example.com', SITE_ANTHROPIC_LIMIT: v }).siteLimit;
  assert.deepEqual([undefined, '', ' '].map(limit), [null, null, null]);
  assert.deepEqual(['20', '7.50', '0', '0.01', '7.5', ' 12 ', '1000000'].map(limit), [20e6, 7.5e6, 0, 1e4, 7.5e6, 12e6, 1e12]);
  const why = { message: 'SITE_ANTHROPIC_LIMIT is dollars per person per month, as 20 or 7.50, or empty for no limit.' };
  for (const v of ['-1', '1e3', '$20', '20,5', '7.505', 'abc', '20.', '.5', '0x10', 'none', '20 dollars']) assert.throws(() => limit(v), why, v);
});

test('the file of limits is named by SITE_ANTHROPIC_LIMITS_FILE', () => {
  const file = v => readConfig({ DEV_EMAIL: 'd@example.com', SITE_ANTHROPIC_LIMITS_FILE: v }).limitsFile;
  assert.deepEqual([undefined, '', '/owner/limits'].map(file), ['', '', '/owner/limits']);
});

// The owner of the site (lib/owner.js): the one address that sees the people and a check of the server. Trimmed and in
// lower case here, as the sign-in gives addresses; empty is no owner. Anything that is not one address would name nobody,
// or someone else, so the server refuses to start; the line it says does not repeat the value, which is an address.
test('OWNER_EMAIL names the owner, trimmed and in lower case; empty is no owner; anything but one address stops the start, without saying it', () => {
  const owner = v => readConfig({ DEV_EMAIL: 'd@example.com', OWNER_EMAIL: v }).ownerEmail;
  assert.deepEqual([undefined, '', '  '].map(owner), [null, null, null]);
  assert.deepEqual(['owner@example.test', ' Owner@Example.Test ', 'OWNER@EXAMPLE.TEST\t', 'first.last+site@sub.example.test'].map(owner),
    ['owner@example.test', 'owner@example.test', 'owner@example.test', 'first.last+site@sub.example.test']);
  const why = { message: 'OWNER_EMAIL is one e-mail address, as owner@example.test, or empty for no owner.' };
  for (const v of ['someone', 'someone@', '@elsewhere.test', 'one@example.test, two@example.test', 'one@example.test;two@example.test', 'one@exa mple.test', 'a@b@c', 'one example.test']) {
    assert.throws(() => owner(v), why, v);
    try { owner(v); } catch (e) { assert.ok(!e.message.includes(v.trim()), 'the value is not repeated: ' + v); }
  }
});

// The nightly copy of the data folder (lib/backup.js): where (BACKUP_DIR; none without it), how many are kept (0: no copy
// is made at all) and from which hour of the day in UTC. install.sh sets BACKUP_DIR=/backups; an API started by hand
// makes no copy unless it is told where.
test('BACKUP_DIR names the folder of the nightly copies, BACKUP_KEEP how many (0: none), BACKUP_HOUR the UTC hour', () => {
  const backup = env => readConfig({ DEV_EMAIL: 'd@example.com', ...env }).backup;
  assert.deepEqual(backup({}), { dir: '', keep: 14, hour: 2 }, 'no folder: no copy');
  assert.deepEqual([undefined, '', '/backups', '/srv/copies'].map(v => backup({ BACKUP_DIR: v }).dir), ['', '', '/backups', '/srv/copies']);
  assert.deepEqual([undefined, '', 'many', '-3', '0', '1', '14', '30.5', '365', '1000'].map(v => backup({ BACKUP_KEEP: v }).keep), [14, 14, 14, 0, 0, 1, 14, 30, 365, 365], '0 to 365; 0 turns them off');
  assert.deepEqual([undefined, '', 'night', '-1', '0', '2', '23', '24', '99'].map(v => backup({ BACKUP_HOUR: v }).hour), [2, 2, 2, 0, 0, 2, 23, 23, 23], 'an hour of the day, 0 to 23');
});

// An address with a character that looks like another (lib/auth.js addressOf): lower case or NFKC would make it the address
// of someone else (U+212A KELVIN SIGN + ate@ is kate@), so OWNER_EMAIL, DEV_EMAIL and ALLOWED_EMAILS are read the way a
// sign-in is, and one such address stops the start. The words do not repeat the value: it is an address, and the log is
// read by more than the owner. Every other address is read in lower case as before.
const LOOKS = ['\u212Aate@example.test', '\u212AATE@EXAMPLE.TEST', '\uFF4Bate@example.test', '\uFF2Bate@example.test', 'kate@ex\uFF41mple.test', '\uFB01ona@example.test', '\u0130da@example.test',
  'rene\u0301e@example.test', 'REN\u00C9E@example.test', '\u00C5sa@example.test', '\u00C9milie@example.test', 'kate@B\u00DCCHER.example', 'J\u030C@example.test', 'i\u0307da@example.test',
  'kate\uD800@example.test'];
test('OWNER_EMAIL, DEV_EMAIL or ALLOWED_EMAILS with an address that looks like others stops the start, without saying it', () => {
  // The words name a capital outside A to Z too: to the owner \u00C5 is a plain letter, and a setting that started the API
  // before (\u00C5sa@ in ALLOWED_EMAILS) stops it now, so the words say what to change.
  const plain = 'holds characters that look like others (as the Kelvin sign for K, a fullwidth letter, a ligature or a capital outside A to Z, such as \u00C9). Write it in plain letters, and such a capital in lower case.';
  const stops = (env, message, v) => {
    assert.throws(() => readConfig(env), { message }, v);
    try { readConfig(env); } catch (e) { for (const part of v.split('@')) assert.ok(!e.message.includes(part), 'the value is not repeated: ' + v); }
  };
  for (const v of LOOKS) {
    stops({ DEV_EMAIL: 'd@example.test', OWNER_EMAIL: ` ${v} ` }, `OWNER_EMAIL ${plain}`, v);
    stops({ DEV_EMAIL: v }, `DEV_EMAIL ${plain}`, v);
    stops({ DEV_EMAIL: 'd@example.test', ALLOWED_EMAILS: `ann@example.test, ${v} ,bob@example.test` }, `Address 2 of ALLOWED_EMAILS ${plain}`, v);
    stops({ CF_TEAM_DOMAIN: 'https://team.example.com', CF_ACCESS_AUD: 'aud-1', ALLOWED_EMAILS: v }, `Address 1 of ALLOWED_EMAILS ${plain}`, v);
  }
  // An accented lower-case letter (which NFKC keeps) and capitals A to Z are read as before.
  const c = readConfig({ DEV_EMAIL: 'Ren\u00E9e@Example.Test', OWNER_EMAIL: ' Ren\u00E9e@Example.Test ', ALLOWED_EMAILS: 'Ren\u00E9e@Example.Test, \u043Ewner@example.test' });
  assert.deepEqual([c.devEmail, c.ownerEmail, c.allowed], ['ren\u00E9e@example.test', 'ren\u00E9e@example.test', ['ren\u00E9e@example.test', '\u043Ewner@example.test']]);
});
