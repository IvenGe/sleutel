// Commands that deserve a second look before they run. Pure: it reads only what it is given (the network as
// sandbox/tool.js passes it, envNet), so test/unit/risk.test.js reads it as the page does.

/* ---- asking before a command runs ---- */
// With "risky", Sleutel asks for commands that reach outside the sandbox or throw away work that is kept. The list
// is a help, not a guarantee: a command can do these things in ways no list can see. "Always" asks for every command.
// A program counts where a command can start: at the start of a line, or after a space, ; & | ( or a backquote, so that
// "http" in an address or a file name (http.server, http://x) is no program.
const ANCHOR = String.raw`(?:^|[\s;&|(\x60])`;
const METHOD = '(?:POST|PUT|PATCH|DELETE|post|put|patch|delete)';
// The start folder of an environment is its workspace too, when it is one the editor takes (sandbox/envs.js
// WORKDIR_RULE, written here so that this module needs nothing): anything else is never read into a pattern.
const WORKDIR_RULE = /^\/(workspace|home\/sandbox)(\/[A-Za-z0-9._@+-]+)*$/;
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// rm with -r (alone, among other letters or as --recursive), before or after other options, of a whole workspace or
// home folder, also quoted, with a slash or /* after it, or after --.
const rmRule = dir => new RegExp(String.raw`\brm\s+(?:[^;&|\n]*?\s)?(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=\s)[^;&|\n]*?\s(?:--\s+)?["']?(?:\/workspace|\/home\/sandbox|~|\$HOME|\$\{HOME\}|\$PWD|\$\{PWD\}|\.\.?|\*`
  + (dir ? '|' + escaped(dir) : '') + String.raw`)\/?\*?["']?(?=\s|;|&|\||$)`, 'm');
// [kind, pattern (or a function of the start folder that gives one), what the question says]. out: it reaches outside
// the sandbox, kept: it throws away kept work. No i flag for the uploads: with it, -f and -D would count as -F and -d.
export const RISKS = [
  // git with its own options before the command (-C dir, -c name=value, --git-dir=…, --no-pager).
  ['out', /\bgit\b(?:\s+(?:-[cC]\s+\S+|--?[\w-]+(?:=\S+)?))*\s+(?:push|send-email)\b/, 'pushes to a git server'],
  // curl, wget, HTTPie and xh with a method that writes, or with data, a form or a file to send; short options run
  // together count too (-sd, -sSF), but not those that only look alike (-D a header file, -o, -f).
  ['out', new RegExp(ANCHOR + String.raw`(?:curl|wget|https?|xh|xhs)(?=\s)[^|;&\n]*?\s(?:-X\s*${METHOD}\b|--request[= ]\s*${METHOD}\b|-[sSfLkvqiIgGjJlNnOpRaBZ0-46#]*[dFT]|--data\S*|--json(?![\w-])|--form\S*|--upload-file|--post-data|--post-file|--body-data|--body-file|--method)`, 'm'), 'sends data to a website'],
  // HTTPie and xh: a method that writes, or data items (name=value, name:=json, field@file), after the address.
  ['out', new RegExp(ANCHOR + String.raw`(?:https?|xh|xhs)\s+(?:-\S+\s+)*(?:POST|PUT|PATCH|DELETE)\b`, 'm'), 'sends data to a website'],
  ['out', new RegExp(ANCHOR + String.raw`(?:https?|xh|xhs)(?=\s)[^|;&\n]*?\s[A-Za-z_][\w.-]*(?::=|=(?!=)|@)`, 'm'), 'sends data to a website'],
  ['out', /\b(?:sftp|ssh|nc|ncat|netcat|telnet|ftp|lftp)\s/, 'connects to another computer'],
  // scp and rsync only with another computer in them (name:path, user@name:, rsync://): a local copy reaches nothing.
  ['out', new RegExp(ANCHOR + String.raw`(?:scp|rsync)(?=\s)[^;&|\n]*?\s["']?(?:[\w.+-]+@)?[\w.-]+:`, 'm'), 'connects to another computer'],
  ['out', /\b(npm|pnpm|yarn)\s+publish\b|\btwine\s+upload\b|\bcargo\s+publish\b|\bgh\s+\w+\s+(create|merge|delete|close|edit|comment)\b/, 'publishes or changes something online'],
  ['kept', rmRule, 'deletes a whole workspace or home folder'],
  ['kept', /\bgit\s+(reset\s+--hard|clean\s+-\w*f)|\bdropdb\b|\bdrop\s+(database|table|schema)\b/i, 'throws work away that cannot be brought back'],
];
// The first reason a command meets, or ''. e: the environment (null: the default one); net: what it may reach
// (sandbox/envs.js envNet), by default what the environment says, and for the default one the internet.
export function riskOf(command, e, net = e ? e.net || 'none' : 'open') {
  const text = String(command || ''), out = net !== 'none', kept = !!e && e.scope === 'shared';
  const dir = e && typeof e.workdir === 'string' && WORKDIR_RULE.test(e.workdir) ? e.workdir : '';
  const hit = RISKS.find(([kind, re]) => (kind === 'out' ? out : kept) && (typeof re === 'function' ? re(dir) : re).test(text));
  return hit ? hit[2] : '';
}
