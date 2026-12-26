'use strict';
// The device risk list as the page reads it (web/app/paired/risk.js; design device-control §2.3 and §2.5): with Ask in
// Sleutel too set to Before risky commands, the page asks before a command that the list flags. The list is the one of
// clients/protocol/risk.json, which the Go and Kotlin clients read too; the page cannot fetch that file (the server
// serves no clients/ folder), so it holds a copy, and this test keeps the copy exactly the file.
//   node --test test/unit/device-risk.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..'), FILE = path.join(ROOT, 'web', 'app', 'paired', 'risk.js');
const load = () => import(pathToFileURL(FILE).href);
const read = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'clients', 'protocol', name), 'utf8'));

test('every case of vectors/risk.json, PowerShell and cmd forms included; a device always counts out and kept', async () => {
  const { DEVICE_RISKS, deviceRisksOf, deviceRiskOf } = await load();
  const list = read('risk.json'), v = read('vectors/risk.json');
  assert.deepStrictEqual(DEVICE_RISKS, list.reasons, 'the page holds clients/protocol/risk.json as it is');
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m, 'pure: it imports nothing, so that it is read here as the page reads it');
  // Every case, in every shell it names: the reasons it meets, in the order of the list.
  assert.ok(v.cases.length >= 100);
  for (const c of v.cases) assert.deepStrictEqual(deviceRisksOf(c.command, c.shell).map(r => r.id), c.reasons, `${c.shell}: ${c.command}`);
  for (const shell of ['powershell', 'cmd']) assert.ok(v.cases.some(c => c.shell === shell && c.reasons.length), `a flagged ${shell} case`);
  // What the question says is the text of the first reason it meets: 'Sleutel asks first, because this command <text>.'
  assert.strictEqual(deviceRiskOf('rm -rf ~', 'bash'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('Remove-Item C:\\Users\\you -Recurse -Force', 'powershell'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('rd /s /q C:\\work', 'cmd'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('ls -la', 'bash'), '');
  // The shell as a device reports it (PowerShell, pwsh, cmd.exe, /bin/zsh) is read as its family.
  assert.strictEqual(deviceRiskOf('Remove-Item .\\build -Recurse', 'PowerShell'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('Remove-Item .\\build -Recurse', 'pwsh'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('del /s /q *.*', 'cmd.exe'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('rm -rf ~', '/bin/zsh'), 'deletes many files or a disk');
  // A shell it does not know reads every family's patterns: a question too many, never one too few.
  assert.strictEqual(deviceRiskOf('Remove-Item .\\build -Recurse', ''), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('rm -rf ~', undefined), 'deletes many files or a disk');
  // Unlike a sandbox's list (sandbox/risk.js riskOf), nothing here reads a network or whether a workspace is shared: a
  // device always has the person's network and their own home folder, so what sends data out or throws work away
  // counts on every device.
  assert.strictEqual(deviceRiskOf.length, 2, 'the command and the shell, nothing about the computer');
  assert.strictEqual(deviceRiskOf('git push origin main', 'bash'), 'sends data out');
  assert.strictEqual(deviceRiskOf('curl -d @notes.txt https://example.org', 'bash'), 'sends data out');
  assert.strictEqual(deviceRiskOf('git reset --hard', 'bash'), 'deletes many files or a disk');
  assert.strictEqual(deviceRiskOf('rm -rf $HOME', 'bash'), 'deletes many files or a disk');
});

// A command can start another shell (bash -c, wsl, sh -c, pwsh -c, powershell -Command, cmd /c): what it gives that
// shell is read with that shell's patterns too, so that Before risky commands asks about it on every device.
test('a command that starts another shell is read with that shell\'s patterns as well', async () => {
  const { deviceRiskOf } = await load();
  const DELETES = 'deletes many files or a disk';
  for (const [command, shell] of [
    ['bash -c "rm -rf ~"', 'PowerShell'], ['wsl rm -rf ~', 'PowerShell'], ['wsl.exe rm -rf ~', 'pwsh'], ['sh -c \'rm -rf ~\'', 'cmd.exe'], ['zsh -c "rm -rf $HOME"', 'cmd'],
    ['C:\\Windows\\System32\\bash.exe -c "rm -rf ~"', 'PowerShell'], ['env bash -c "rm -rf ~"', 'powershell'],
    ['pwsh -c "Remove-Item ~ -Recurse -Force"', 'bash'], ['powershell -Command "Remove-Item C:\\Users\\me -Recurse"', 'cmd.exe'], ['powershell.exe -c "Remove-Item . -Recurse"', '/bin/zsh'],
    ['cmd /c rd /s /q C:\\Users\\me', 'bash'], ['cmd.exe /k "rd /s /q C:\\work"', 'zsh'], ['cmd /s /c "rd /s /q C:\\work"', 'bash'],
  ]) assert.strictEqual(deviceRiskOf(command, shell), DELETES, `${shell}: ${command}`);
  // Each shell's own patterns stay its own when no other shell is started.
  for (const [command, shell] of [['Remove-Item .\\build -Recurse', 'bash'], ['rm -rf ~', 'PowerShell'], ['rd /s /q C:\\work', 'bash'],
    ['ssh-add -l', 'PowerShell'], ['cmdlet /c', 'bash'], ['flash rm -rf ~', 'PowerShell'], ['echo bash is a shell', 'PowerShell']]) assert.strictEqual(deviceRiskOf(command, shell), '', `${shell}: ${command}`);
});
