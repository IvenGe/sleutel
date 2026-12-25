// What the model is told about the computers of a reply: the text for its instructions and the run_command tool. Pure:
// it imports nothing and gets the environments and what the server says it offers handed in, so that
// test/unit/sandbox-hint.test.js can pin every word under Node. sandbox/tool.js hands it what the page knows.

// Extra packages of an environment, per kind of package (sandbox/envs.js gives them to the rest of the page).
export const PKG_KINDS = [['apt', 'system'], ['pip', 'Python'], ['npm', 'npm']];
const SBX_BASE = 'Debian, bash, Python 3.12 with numpy/pandas/matplotlib/requests/openpyxl/python-docx/python-pptx, Node.js, git, curl, jq, sqlite3, pandoc, ImageMagick, build tools';
export const RUN_TOOL = { name: 'run_command', description: 'Run a bash command in your isolated Linux sandbox and get back stdout, stderr and the exit code. The sandbox keeps its files between commands (working folder /workspace).',
  parameters: { type: 'object', properties: { command: { type: 'string', description: 'The bash command or script to run.' }, timeout_seconds: { type: 'integer', description: 'Time limit, 1 to 90 seconds (default 60).' } }, required: ['command'] } };

// What one computer is, for the lines about it. c: { e, name, net, keys }: its environment (null: Default), its name,
// its network ('none', 'limited' or 'open'; Default's follows a setting of the page) and the names of the variables with
// sandbox secrets it gets. ctx: { info, has }: what the server says it offers (its /status) when it knows
// environments, else null, and has(feature) for its features ('packages', 'workdir').
function factsOf(c, ctx) {
  const e = c.e, info = ctx.info, d = (info && info.defaults) || {}, cap = (info && info.limits) || {};
  const img = info && Array.isArray(info.images) ? info.images.find(i => i.key === ((e && e.image) || 'base')) : null;
  const shared = !!e && e.scope === 'shared', disk = shared || (!!e && e.storage === 'disk');
  const lim = (v, dflt, max) => Math.round(Math.min(+v || dflt, max || Infinity));
  const idle = lim(e && e.idleMin, d.idleMin || 60, cap.idleMin), mem = lim(e && e.memMb, d.memMb || 0, cap.memMb), room = disk ? lim(e.diskMb, d.diskMb || 2048, cap.diskMb) : 0;
  const reach = e ? [e.registries ? 'GitHub and the package registries of npm, PyPI, Go and Rust' : '', (e.hosts || []).slice(0, 40).join(', ')].filter(Boolean).join(', and ') : '';
  const extra = e && ctx.has('packages') ? PKG_KINDS.map(([k, t]) => Array.isArray(e[k]) && e[k].length ? `${t} packages ${e[k].join(', ')}` : '').filter(Boolean).join('; ').slice(0, 1500) : '';
  const dir = e && e.workdir && e.workdir !== '/workspace' && ctx.has('workdir') ? e.workdir : '';
  return { e, img, shared, disk, idle, mem, room, reach, extra, dir, net: c.net, keys: (c.keys || []).slice(0, 50) };
}
// The lines both texts say alike, about one computer or about the server.
const software = f => `${f.img && f.img.hint ? f.img.hint : `It has ${SBX_BASE}.`}${f.extra ? ` This environment also has, already installed: ${f.extra}${f.e.npm && f.e.npm.length ? ' (the npm packages are commands)' : ''}.` : ''}`;
const netLine = f => f.net === 'open' ? '- It has internet access (public websites only).'
  : f.net === 'limited' ? `- Its network is limited to ${f.reach || 'the hosts the user listed'}, through a proxy that is already set up for curl, git, pip, npm and go (the HTTP_PROXY and HTTPS_PROXY variables). Every other host is refused with “Blocked by the network allowlist”. When you need a host that is refused, say which one, so the user can add it to this environment in Settings. A program or test that talks to servers it starts itself can trip over the proxy; run that one with “env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy COMMAND”.`
    : '- It has NO internet access.';
const jobLine = info => info ? '- Each command may run at most 90 seconds. For anything that takes longer (builds, test runs, servers) use the job helper: “job start NAME COMMAND” runs it in the background, “job wait NAME [SECONDS]” waits and prints its new output (exit code 75 means it is still running), and there are “job log NAME”, “job list” and “job stop NAME”.'
  : '- Each command may run at most 90 seconds; start longer jobs in the background (nohup … &) and check on them with later commands.';
const keepLine = f => f.disk ? `- ${f.shared ? `The workspace is kept on the server between chats: after ${f.idle} minutes without use the programs in it stop, the files stay.` : `The sandbox and its files are deleted after ${f.idle} minutes without use.`} /workspace and the home folder may hold ${f.room} MB together; going over that stops everything that runs in the sandbox.`
  : `- The sandbox is deleted after ${f.idle} minutes without use, with its files, which live in its memory${f.mem ? ` (/workspace can hold about ${Math.floor(f.mem / 2)} MB, the home folder ${Math.floor(f.mem / 4)} MB)` : ''}.`;
const memLine = f => f.mem ? `- It has ${f.mem} MB of memory; a program that needs more is killed (exit code 137).` : '';
const scriptLine = ({ e }) => e && (e.setup || e.start) ? `- The user's own scripts prepare this environment: ${[e.setup ? 'a setup script ran when the workspace was made' : '', e.start ? 'a start script runs every time the sandbox starts' : ''].filter(Boolean).join(', and ')}.` : '';
const keysLine = ({ keys }) => keys.length ? `- These variables hold keys or passwords the user gave this environment: ${keys.join(', ')}. Use them by name (as $${keys[0]}); what you see of their values is hidden as [secret NAME], so do not try to print them.` : '';
// Under the mask its commands run with the placeholders (commandOf), on files that hold them too (maskedFiles): the
// model works with them, and asks for the mask to go off when a task cannot do without a real value. Only a text file it
// leaves comes back with the real values (realFile), so it is told which files keep the placeholders. The files in
// /workspace/data go again in place of the copies there when the mask goes on or off (maskedFiles), so what it changes
// in them is lost then. The line writes no placeholder, so masking it changes nothing.
const MASK_LINE = '- The privacy mask is on: commands run exactly as you write them, placeholders included, and the files in /workspace/data hold placeholders where the user\'s files hold private values. Work with the placeholders. A text file you save in /workspace/out reaches the user with the real values; any other file (Excel, Word, PDF, a picture, an archive) keeps the placeholders. If a task needs a real value, or such a file, tell the user to turn the privacy mask off. The files in /workspace/data are put there again when the privacy mask is turned on or off, so do not change them in place: save changed copies in /workspace or /workspace/out.';
const notesLine = ({ e }) => e && e.notes ? `- About this environment, from the user:\n${e.notes}` : '';
const USE = 'when running code, checking something, converting files or doing calculations gives a better answer than guessing. Look at the output and fix errors yourself before answering. In your answer, explain the result; don\'t paste long raw output.';
const SUDO = 'so install extra Python packages with pip install --user and npm packages with npm install -g.';

const quoted = names => names.map(n => `“${n}”`);
const and = list => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
// Computers this chat ran commands on before that this message cannot use, as the last line: their files are elsewhere.
const earlierLine = names => names.length ? `- Earlier in this chat, commands also ran on ${and(quoted(names))}, ${names.length > 1 ? 'separate computers with files of their own; they are' : 'a separate computer with files of its own; it is'} not available for this message.` : '';

// The text for one computer, as it was before a chat could have several. ctx.masked: the privacy mask is on for the
// service it goes to; ctx.earlier: the names of the computers used earlier in this chat.
export function oneHint(c, ctx) {
  const f = factsOf(c, ctx);
  return '# Your sandbox computer\n' + [
    `You can run commands with the run_command tool in an isolated Linux sandbox ${f.shared ? `that all chats of the user in the environment “${c.name}” share, so files and programs from their other chats can be there too` : 'that belongs to this chat'}. ${software(f)} You are a normal user without sudo, ${SUDO}`,
    `- ${f.dir ? `Your commands start in ${f.dir}, or in /workspace as long as that folder does not exist` : 'Working folder: /workspace'}. Files the user attached are in /workspace/data. Save files the user should get in /workspace/out: they appear as downloads under your reply.`,
    netLine(f), jobLine(ctx.info), keepLine(f), memLine(f),
    '- It cannot see the user\'s own computer or the server.',
    scriptLine(f), keysLine(f), ctx.masked ? MASK_LINE : '', notesLine(f),
    `- Use it ${USE}`,
    earlierLine(ctx.earlier || []),
  ].filter(Boolean).join('\n');
}
