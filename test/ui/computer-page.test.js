'use strict';
// Settings › Computer: the sandbox computer and its environments, and the agent programs on it (sandbox/agents.js);
// Scheduled tasks and Shared links have pages of their own. The sandbox computer is played with page.route where a test
// says so. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/computer-page.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg) => ui.sl(fn, arg);
const closeSettings = () => page.evaluate(() => { const d = document.querySelector('#settings'); if (d.open) d.close(); });

test('Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal', async () => {
  await S(() => { const s = window.__sl.S.sandbox; s.on = true; s.envs = [...(s.envs || []), { id: 'agents', name: 'Agents', image: 'base', npm: ['@anthropic-ai/claude-code@2'] }]; window.__sl.saveSettings(); });
  // The sandbox computer is played here: it answers the look for agent programs with one.
  await page.route('**/api/sandbox/run', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ stdout: 'codex /usr/local/bin/codex\n', stderr: '', exit: 0 }) }));
  try {
    await S(() => window.__sl.openSettingsTab('computer')); await page.waitForSelector('#setAgents [data-harness]');
    assert.equal(await page.textContent('#ss-setAgents'), 'Agent programs');
    assert.deepEqual(await page.$$eval('#setAgents [data-harness]', c => c.map(x => x.dataset.harness)), ['claude']);
    assert.match(await page.locator('#setAgents [data-harness="claude"]').textContent(), /Claude Code.*on the sandbox computer, environment “Agents”/);
    await page.click('#agentsDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#agentsFound').textContent));
    assert.equal(await page.textContent('#agentsFound'), 'Found 2 agent programs on the sandbox computer.');
    assert.deepEqual(await page.$$eval('#setAgents [data-harness]', c => c.map(x => x.dataset.harness)), ['codex', 'claude']);
    assert.match(await page.locator('#setAgents [data-harness="codex"]').textContent(), /\/usr\/local\/bin\/codex, on the sandbox computer, environment “Default”\. Try codex exec "Say hello"/);
    await page.locator('#setAgents [data-harness="codex"] button', { hasText: 'Open terminal' }).click();
    await page.waitForSelector('#panel[open]');
    assert.match(await page.locator('#panel').textContent(), /Terminal · Default/);
    await page.evaluate(() => document.querySelector('#panel').close());
  } finally {
    await page.unroute('**/api/sandbox/run');
    await S(() => { const s = window.__sl.S.sandbox; s.on = false; s.envs = s.envs.filter(e => e.id !== 'agents'); window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('Computer and Scheduled tasks are two pages, and Shared links is on Data controls', async () => {
  // The page that is shown: the group it stands under in the rail, its title, and per section in sight its heading and
  // the boxes and blocks in it.
  const shown = () => page.evaluate(() => {
    const sec = document.querySelector('#settings .set-sec:not([hidden])');
    let group = document.getElementById('tab-' + sec.dataset.tab).previousElementSibling;
    while (group && !group.matches('.set-group')) group = group.previousElementSibling;
    return [group.textContent, sec.querySelector('h3').textContent, ...[...sec.querySelectorAll(':scope > .set-section, :scope > .set-plain')].filter(s => !s.hidden).map(s => {
      const t = s.querySelector(':scope > .set-section-head .set-section-title');
      return (t ? t.textContent + ': ' : '') + [...s.querySelectorAll(':scope > .set-box, :scope > [data-part]')].map(n => n.id || n.dataset.part).join(', ');
    })];
  });
  try {
    await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
    await page.click('#tab-computer'); await page.waitForSelector('#setSandbox > *');
    assert.deepEqual(await shown(), ['Automation', 'Computer', 'setSandbox', 'Agent programs: setAgents']);
    await page.click('#tab-tasks');
    assert.deepEqual(await shown(), ['Automation', 'Scheduled tasks', 'Tasks: setTasks']);
    await page.click('#tab-data');
    assert.deepEqual(await shown(), ['Data & privacy', 'Data controls', 'Shared links: setShares', 'Your chats: exportBtn']);
  } finally { await closeSettings(); }
});
