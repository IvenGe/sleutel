// Commands that deserve a second look before they run. Pure: it reads only what it is given (the network as
// sandbox/tool.js passes it, envNet), so test/unit/risk.test.js reads it as the page does.

/* ---- asking before a command runs ---- */
// With "risky", Sleutel asks for commands that reach outside the sandbox or throw away work that is kept. The list
// is a help, not a guarantee: a command can do these things in ways no list can see. "Always" asks for every command.
// A program counts where a command can start: at the start of a line, after a space, ; & | ( or a backquote, after a
// quote (bash -c "curl …", python3 -c "os.system('curl …')") and after a folder (/usr/bin/curl). The name must be followed
// by a space, so that "http" in an address or a file name (http.server, http://x) is no program.
const ANCHOR = String.raw`(?:^|[\s;&|(\x60"'/])`;
const METHOD = '(?:POST|PUT|PATCH|DELETE|post|put|patch|delete)';
// The start folder of an environment is its workspace too, when it is one the editor takes (sandbox/envs.js
// WORKDIR_RULE, written here so that this module needs nothing): anything else is never read into a pattern.
const WORKDIR_RULE = /^\/(workspace|home\/sandbox)(\/[A-Za-z0-9._@+-]+)*$/;
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// rm with -r (alone, among other letters or as --recursive) anywhere in its words, before or after what it removes (GNU
// rm takes options after its files too), of a whole workspace or home folder, also quoted, with a slash or /* after it or
// after its closing quote ("$PWD"/*), a brace that holds a * after it ({*,.*}), or after --.
const rmRule = dir => new RegExp(String.raw`\brm(?=[^;&|\n]*\s(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=[\s;&|]|$))[^;&|\n]*?\s(?:--\s+)?["']?(?:\/workspace|\/home\/sandbox|~|\$HOME|\$\{HOME\}|\$PWD|\$\{PWD\}|\.\.?|\*`
  + (dir ? '|' + escaped(dir) : '') + String.raw`)["']?\/?(?:\*|\{[^}\s]*\*[^}\s]*\})?["']?(?=\s|;|&|\||$)`, 'm');
// [kind, pattern (or a function of the start folder that gives one), what the question says]. out: it reaches outside
// the sandbox, kept: it throws away kept work. No i flag for the uploads: with it, -f and -D would count as -F and -d.
export const RISKS = [
  // git with its own options before the command (-C dir, -c name=value, --git-dir=…, --no-pager), their values also in
  // quotes ("my proj", x="a b"), and git subtree push and git lfs push. Each option is read one way only, so that a long
  // row of options is read at once (riskOf runs before every question, on the page's main thread): a name starts with a
  // letter or digit right after - or -- (else --x is - -x or -- x), and the value of -c or -C never starts with -
  // (else -c -c -c is one option and its value, or two options). git -C -x push still asks: -C and -x are options then.
  ['out', /\bgit\b(?:\s+(?:-[cC]\s+(?!-+\w)(?:[^\s"']|"[^"]*"|'[^']*')+|--?\w[\w-]*(?:=(?:[^\s"']|"[^"]*"|'[^']*')+)?))*\s+(?:(?:subtree|lfs)\s+)?(?:push|send-email)\b/, 'pushes to a git server'],
  // curl with a method that writes (also in quotes, or after other short options: -sSLX POST), or with data, a form or a
  // file to send; short options run together count too (-sd, -sSF), but not those that only look alike (-D a header
  // file, -o, -f).
  ['out', new RegExp(ANCHOR + String.raw`curl(?=\s)[^|;&\n]*?\s(?:-[sSfLkvqiIgGjJlNnOpRaBZ0-46#]*X\s*["']?${METHOD}\b|--request[= ]\s*["']?${METHOD}\b|-[sSfLkvqiIgGjJlNnOpRaBZ0-46#]*[dFT]|--data\S*|--json(?![\w-])|--form\S*|--upload-file)`, 'm'), 'sends data to a website'],
  // wget, HTTPie and xh read their short options otherwise (-d debug or download, -F force-html or follow, -T timeout):
  // only their long options that send count.
  ['out', new RegExp(ANCHOR + String.raw`(?:wget|https?|xh|xhs)(?=\s)[^|;&\n]*?\s(?:--data\S*|--json(?![\w-])|--form\S*|--upload-file|--post-data|--post-file|--body-data|--body-file|--method|--raw)`, 'm'), 'sends data to a website'],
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
// Each rule reads a command in a time that grows with the square of its words, before every question, on the page's
// main thread: one longer than LONG (the runner takes up to 100,000 characters) is asked about without being read.
const LONG = 20000;
export function riskOf(command, e, net = e ? e.net || 'none' : 'open') {
  const text = String(command || ''), out = net !== 'none', kept = !!e && e.scope === 'shared';
  if (text.length > LONG) return 'is too long for Sleutel to check';
  const dir = e && typeof e.workdir === 'string' && WORKDIR_RULE.test(e.workdir) ? e.workdir : '';
  const hit = RISKS.find(([kind, re]) => (kind === 'out' ? out : kept) && (typeof re === 'function' ? re(dir) : re).test(text));
  return hit ? hit[2] : '';
}
