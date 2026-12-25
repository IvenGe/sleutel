'use strict';
// The protocol vectors of paired devices (clients/protocol/vectors/*.json, PROTOCOL.md): the cases every client (Go,
// Kotlin) and the page are tested against. Here they are checked for what they must hold, and every expected value is
// checked against a reference reading of the rules written out below, so that a case that says the wrong thing is
// caught here, not in a client. The rules are those of DESIGN device-control §1.6 (show), §2.3 (decide, plain, the risk
// list, batches) and §5.4 (what a device hides in its output).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');

const PROTOCOL = path.join(__dirname, '..', '..', '..', 'clients', 'protocol');
const read = f => JSON.parse(fs.readFileSync(path.join(PROTOCOL, f), 'utf8'));
const SHELLS = ['bash', 'sh', 'zsh', 'fish', 'powershell', 'cmd'];
const familyOf = shell => (shell === 'powershell' ? 'powershell' : shell === 'cmd' ? 'cmd' : 'posix');
const windows = shell => shell === 'powershell' || shell === 'cmd';

/* ---------------- the reference reading (PROTOCOL.md) ---------------- */

// plain(command, shell): the words of a command that its shell's strict reader takes as plain text, or null.
function plain(command, shell) {
  if (typeof command !== 'string' || /[\r\n]/.test(command)) return null;
  const words = command.split(/[ \t]+/).filter(Boolean);
  if (!words.length) return null;
  const bare = windows(shell) ? /^[A-Za-z0-9_./:=+,-]+$/ : /^[A-Za-z0-9_./:=@%+,-]+$/;
  for (const w of words) {
    if (bare.test(w)) { if (shell === 'zsh' && w.startsWith('=')) return null; continue; }
    // a quoted word is literal text: no ; | & < > ( ) { } $ \ or backtick, which are syntax to the program that reads it
    if (['bash', 'sh', 'zsh', 'powershell'].includes(shell) && /^'[!"#%*+,\-./0-9:=?@A-Z[\]^_a-z~]*'$/.test(w)) continue;
    return null;
  }
  return words;
}
const matches = (prefix, command, shell) => {
  const p = plainPrefix(prefix, shell), c = plain(command, shell);
  return !!p && !!c && c.length >= p.length && p.every((w, i) => c[i] === w);
};
// A prefix is plain words only: no quotes.
const plainPrefix = (prefix, shell) => { const w = plain(prefix, shell); return w && w.every(x => !x.startsWith("'")) ? w : null; };
// What the Terms page says to a prefix: bad (no plain words), refuse (a program that runs whatever it is given, with
// nothing named for it to run), warn (a program that runs others through options or files), or ok. A program that runs
// what it is given says what the program it runs says, read where its entry of runs-anything.json (wrappers) puts it,
// and what each later word that names something says, read as a prefix from there.
// A program: the word without its folder (in PowerShell and cmd in lower case and without .exe, .cmd, .bat, .com, .ps1),
// and without a version at its end unless the name with its digits is itself on the refuse list (rundll32).
function programOf(word, shell, ra) {
  let p = word.split(/[\\/]/).pop();
  if (windows(shell)) p = p.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
  if (ra && onRefuseList(p, shell, ra)) return p;
  return p.replace(/[0-9]+(?:\.[0-9]+)*$/, '') || p;
}
const refuseList = (shell, ra) => ra.refuse[familyOf(shell)].map(p => (windows(shell) ? p.toLowerCase() : p));
// A program runs whatever it is given when it is on the refuse list or its name matches a pattern of refusePatterns
// (the dynamic loader, ld-linux-x86-64.so.2).
const onRefuseList = (prog, shell, ra) => refuseList(shell, ra).includes(prog) || ((ra.refusePatterns || {})[familyOf(shell)] || []).some(re => new RegExp(re).test(prog));
// The entry of a program under wrappers, or null: in PowerShell and cmd the names are read in lower case.
const entryOf = (prog, shell, ra) => {
  const k = Object.keys(ra.wrappers || {}).find(k => (windows(shell) ? k.toLowerCase() : k) === prog);
  return k === undefined ? null : ra.wrappers[k];
};
// A word names something: it is no option, holds no = and is no number or duration.
const namesIn = shell => w => !(w.startsWith('-') || (windows(shell) && w.startsWith('/')) || w.includes('=') || /^[0-9]+(?:\.[0-9]+)?[smhd]?$/.test(w));
// In bash, sh, zsh and fish a word at the start of a command that sets a variable (LC_ALL=C make): the program is the
// word after it. programAt is where the program of a prefix stands: after such words, or words.length when it is only those.
const assigns = (w, shell) => familyOf(shell) === 'posix' && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w);
const programAt = (words, shell) => { let k = 0; while (k < words.length && assigns(words[k], shell)) k++; return k; };
// Where the program that words[from] runs can stand, by its entry: every reading of its words, { at } for the word at
// that place, { at, rest } when it is the rest of the word at, written together with an option under runs (env -Smake),
// or null for a reading in which nothing stands there. An option under runs is followed by what it runs, or runs its
// value when it is written with one (env --split-string=make; a value that names nothing, as in env -S-i, does not say
// what it runs); one under values takes the next word (also when it is under flags too), one under flags or holding =
// does not; any other may take the next word or not, and both readings count. Under clusters a word of short options
// run together is read letter by letter (getopt's way or the shells', which read +oo as -oo), and under numbers -10 is
// an option without a value. -- ends the options (unless the program permutes), then come the operands, and the first
// word after them that names something is the program. A word that holds = is the program too, unless the program sets a variable with it (assigns: env, sudo) or
// gives what follows to a shell, which does so with NAME=value (evaluates: eval, watch); in PowerShell and cmd it is
// passed over. A program that permutes takes its options anywhere on the line: only a word after an option under runs
// is what it runs.
function programsOf(words, from, shell, e) {
  const names = namesIn(shell), out = new Map(), seen = new Set();
  const low = w => (windows(shell) ? w.toLowerCase() : w);
  const has = (list, w) => (list || []).some(x => low(x) === low(w));
  const option = w => /^[-+]/.test(w) || (windows(shell) && w.startsWith('/'));
  const found = r => out.set(r ? `${r.at} ${r.rest || ''}` : 'none', r);
  // What an option under runs runs when its value is written with it (env -Smake, env --split-string=make): the value,
  // when it names something; one that names nothing is read again by the program as its own words (env -S-i is env -i)
  // or holds no program at all.
  const runsValue = (pos, value) => found(value && names(value) ? { at: pos, rest: value } : null);
  // A word of short options run together (in the shells also one that starts with +: they read a letter alike with
  // either sign), letter by letter, each as its option with a - in front: a letter under flags is followed by the next
  // letter, one under runs by what it runs (the rest of the word, getopt's way, or the next word), one under values by
  // its value: getopt's way the rest of the word or, when it is the last letter, the next word; the shells' way the next
  // word, one for each such letter, the letters after it being read on. A letter the entry does not know may be a flag,
  // the letters after it being read on, or take a value as one under values does, and every reading counts: the words
  // after this one then start anywhere from lo to hi.
  const shortOptions = (pos, need) => {
    const w = words[pos];
    let lo = pos + 1, hi = pos + 1;
    for (let k = 1; k < w.length; k++) {
      const o = '-' + w[k], rest = w.slice(k + 1);
      if (has(e.runs, o)) {
        if (rest && e.clusters === 'getopt') runsValue(pos, rest);
        else for (let next = lo; next <= hi; next++) found(next < words.length && names(words[next]) ? { at: next } : null);
        return;
      }
      if (has(e.values, o)) {
        if (e.clusters === 'getopt') return walk(rest ? lo : lo + 1, need, false);
        lo++;
        hi++;
        continue;
      }
      if (has(e.flags, o)) continue;
      if (e.clusters === 'getopt') {
        walk(lo, need, false); // its value is the rest of the word or the next word, or as a flag it takes none
        walk(lo + 1, need, false);
      } else hi++; // the shells': it may take the next word, or none
    }
    for (let next = lo; next <= hi; next++) walk(next, need, false);
  };
  const walk = (pos, need, ended) => {
    const key = `${pos} ${need} ${ended}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (pos >= words.length) { found(null); return; }
    const w = words[pos];
    if (!ended && w === '--' && !e.permutes) return walk(pos + 1, need, true);
    if (!ended && option(w)) {
      if (has(e.runs, w)) { found(pos + 1 < words.length && names(words[pos + 1]) ? { at: pos + 1 } : null); return; }
      if (has(e.values, w)) return walk(pos + 2, need, false);
      if (w.includes('=') && has(e.runs, w.slice(0, w.indexOf('=')))) return runsValue(pos, w.slice(w.indexOf('=') + 1));
      if (w.includes('=') || has(e.flags, w) || (e.numbers && /^-[-+]?[0-9]+$/.test(w))) return walk(pos + 1, need, false);
      if (e.clusters && familyOf(shell) === 'posix' && (/^-[^-]/.test(w) || (e.clusters === 'shell' && /^\+[^-]/.test(w)))) return shortOptions(pos, need);
      walk(pos + 1, need, false);
      walk(pos + 2, need, false);
      return;
    }
    if (e.permutes) return walk(pos + 1, need, ended);
    if (need > 0) return walk(pos + 1, need - 1, ended);
    if (w.includes('=') && (windows(shell) || e.assigns || (e.evaluates && assigns(w, shell)))) return walk(pos + 1, need, ended);
    if (w.includes('=')) { found({ at: pos }); return; }
    if (!names(w)) return walk(pos + 1, need, ended);
    found({ at: pos });
  };
  walk(from + 1, e.operands || 0, false);
  const byRest = (a, b) => ((a.rest || '') < (b.rest || '') ? -1 : (a.rest || '') > (b.rest || '') ? 1 : 0); // as Go's strings.Compare
  return [...out.values()].sort((a, b) => (a === null) - (b === null) || (a && b && (a.at - b.at || byRest(a, b))) || 0);
}
// judged(words, from): { verdict, at, prog }, where prog is the program the verdict is about and at where it stands.
function judged(words, from, shell, ra, memo = new Map()) {
  if (memo.has(from)) return memo.get(from);
  const plainly = (prog, at) => ({ verdict: Object.hasOwn(ra.warn, prog) ? 'warn' : 'ok', at, prog });
  const prog = programOf(words[from], shell, ra), names = namesIn(shell);
  let out;
  if (!onRefuseList(prog, shell, ra)) out = plainly(prog, from);
  else {
    const e = entryOf(prog, shell, ra), here = { verdict: 'refuse', at: from, prog };
    // A program of the lists, for a program with subcommands: a word in that place may be a name or a subcommand's own.
    const known = p => onRefuseList(programOf(words[p], shell, ra), shell, ra) || Object.hasOwn(ra.warn, programOf(words[p], shell, ra));
    const reading = r => {
      if (r === null) return here;
      if (r.rest) { const p = programOf(r.rest, shell, ra); return onRefuseList(p, shell, ra) ? here : plainly(p, r.at); }
      return e.subcommands && !known(r.at) ? here : judged(words, r.at, shell, ra, memo);
    };
    const readings = !e ? [here] : programsOf(words, from, shell, e).map(reading);
    const later = words.map((w, i) => i).filter(i => i > from && names(words[i])).map(i => judged(words, i, shell, ra, memo));
    const runs = [...readings, ...later];
    out = runs.find(r => r.verdict === 'refuse') || runs.find(r => r.verdict === 'warn') || runs[0];
  }
  memo.set(from, out);
  return out;
}
// The verdict of a whole prefix: that of its program, after the words that set a variable; only such words run
// whatever follows them.
const prefixJudged = (words, shell, ra) => { const k = programAt(words, shell); return k < words.length ? judged(words, k, shell, ra) : { verdict: 'refuse', at: words.length, prog: '' }; };
function verdictOf(prefix, shell, ra) {
  const words = plainPrefix(prefix, shell);
  return words ? prefixJudged(words, shell, ra).verdict : 'bad';
}
// The text the Terms page shows with the verdict: the refusal names the words before the program it is about and that
// program's example (the default example when no program stands there); the warning is that program's.
function verdictText(prefix, shell, ra) {
  const words = plainPrefix(prefix, shell);
  if (!words) return `“${prefix}” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes.`;
  const { verdict, at, prog } = prefixJudged(words, shell, ra);
  if (verdict === 'refuse' && prog && !entryOf(prog, shell, ra)) return ra.texts.unknown.replace('{prefix}', prefix);
  if (verdict === 'refuse') return ra.texts.refuse.replace('{prefix}', prefix).replace('{example}', [...words.slice(0, at), ra.examples[prog] || ra.examples.default].join(' '));
  if (verdict === 'warn') return ra.warn[prog].replace('{prefix}', prefix);
  return undefined;
}
// The reasons of the device risk list (risk.json) that a command meets, in the list's order.
function risksOf(command, shell, risk) {
  return risk.reasons.filter(r => r.patterns.some(p => (!p.shells || p.shells.includes(familyOf(shell))) && new RegExp(p.re, p.flags || '').test(command))).map(r => r.id);
}
const MAX = { screen: 24 * 3600e3, input: 24 * 3600e3, files: 30 * 86400e3, commands: 24 * 3600e3, commandsWithPrefixes: 30 * 86400e3 };
// decide(terms, grants, job, step, now) of §2.3, for one job or one step of a batch.
function decide(c, risk, ra) {
  const { terms, grants = [], job, step = {}, now } = c, kind = job.kind, t = terms[kind] || { scope: 'off' };
  if (terms.paused) return { result: 'refuse', reason: 'paused' };
  if (terms.cloned) return { result: 'refuse', reason: 'cloned' };
  if (t.scope === 'off') return { result: 'refuse', reason: 'off' };
  const cmd = terms.commands || { scope: 'off' };
  if (step.terminal && cmd.scope === 'off') return { result: 'refuse', reason: 'terminal' };
  for (const [fact, reason] of [['locked', 'locked'], ['secureDesktop', 'secure-desktop'], ['elevated', 'elevated'], ['blanked', 'blanked'], ['own', 'own']]) if (step[fact]) return { result: 'refuse', reason };
  if (t.scope === 'allow' && t.apps && step.app !== undefined && !t.apps.includes(step.app)) return { result: 'refuse', reason: 'not-in-apps' };
  if (step.asked !== undefined && step.app !== step.asked) return { result: 'refuse', reason: 'changed' };
  const flagged = (kind === 'commands' || step.terminal) && risksOf(job.command || step.typed || '', job.shell, risk).length > 0;
  // A grant whose prefixes name a program that can run others (warn) can become any command: 24 hours, as for any command.
  // So does one whose program runs what it is given (refuse list, with what it runs named: xterm -e make).
  const wraps = p => { const w = plainPrefix(p, job.shell); return onRefuseList(programOf(w[programAt(w, job.shell)] || '', job.shell, ra), job.shell, ra); };
  const okPrefixes = x => x.prefixes && x.prefixes.length && x.prefixes.every(p => verdictOf(p, job.shell, ra) === 'ok' && !wraps(p));
  const standingHolds = (x, k) => x.scope === 'allow' && x.until > now && x.until - x.set <= (k === 'commands' && okPrefixes(x) ? MAX.commandsWithPrefixes : MAX[k]);
  const tainted = Array.isArray(job.tainted) && job.tainted.length > 0;
  let standing = standingHolds(t, kind) && !tainted && !flagged;
  if (standing && kind === 'commands' && t.prefixes && t.prefixes.length) standing = t.prefixes.some(p => matches(p, job.command, job.shell));
  if (standing && step.terminal) standing = standingHolds(cmd, 'commands') && !(cmd.prefixes && cmd.prefixes.length);
  if (standing) return { result: 'allow', via: 'standing' };
  const chatGrant = k => grants.some(g => g.chat === job.chat && g.kind === k && g.until > now);
  if (chatGrant(kind) && !flagged && (!step.terminal || chatGrant('commands'))) return { result: 'allow', via: 'chat' };
  return { result: 'ask' };
}
// A batch, step by step, given what decide said for each step and the answer to its one question (§2.3, §1.6).
function batchOf(decisions, answer) {
  const out = [], question = [];
  let stopped = false, asked = false;
  for (let i = 0; i < decisions.length; i++) {
    const d = decisions[i];
    if (stopped) { out.push('not-done'); continue; }
    if (d.result === 'refuse') { out.push('refused:' + d.reason); stopped = true; continue; }
    if (d.result === 'allow') { out.push('done'); continue; }
    if (!asked) { asked = true; for (let k = i; k < decisions.length; k++) if (decisions[k].result === 'ask') question.push(k); }
    if (answer === 'once' || answer === 'chat') out.push('done');
    else { out.push(answer === 'timeout' ? 'timeout' : 'denied'); stopped = true; }
  }
  return { question, steps: out };
}
// show(text) of §1.6: the text as the device shows it, its size, and the warnings.
const HARD = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\u034f\u115f\u1160\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Georgian', 'Cherokee', 'Hebrew', 'Arabic', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Thai', 'Devanagari'];
function show(text) {
  if (text === '') return { shown: '', lines: 0, chars: 0, warnings: [] };
  const cps = [...text];
  let hard = 0;
  const shownChars = cps.map(ch => {
    if (ch === '\n' || ch === '\t' || ch === ' ' || !HARD.test(ch)) return ch;
    hard++;
    return '⟦U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '⟧';
  }).join('');
  let lines = shownChars.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();      // a final line break is no empty line
  const count = lines.length;
  // A run of more than 8 spaces or tabs in a line pushes what follows out of sight: it is shown as its length.
  let long = false;
  lines = lines.map(l => l.replace(/[ \t]{9,}/g, run => {
    long = true;
    const spaces = run.split(' ').length - 1, n = run.length;
    return `⟦${n} ${spaces === n ? 'spaces' : spaces === 0 ? 'tabs' : 'spaces and tabs'}⟧`;
  }));
  const blank = l => /^[ \t]*$/.test(l), out = [];
  const empty = n => `⟦${n} empty line${n === 1 ? '' : 's'}⟧`;
  let blanks = 0;
  for (let i = 0; i < lines.length; i++) {
    if (blank(lines[i])) { let j = i; while (j < lines.length && blank(lines[j])) j++; const n = j - i, edge = i === 0 || j === lines.length;
      if (edge || n > 2) { out.push(empty(n)); blanks++; } else out.push(...lines.slice(i, j));
      i = j - 1; continue; }
    out.push(lines[i]);
  }
  const warnings = [];
  if (hard) warnings.push(`This text holds ${hard} character${hard === 1 ? '' : 's'} that ${hard === 1 ? 'is' : 'are'} hard to see; ${hard === 1 ? 'it is' : 'they are'} shown as ⟦U+…⟧.`);
  if (blanks) warnings.push('This text has empty lines at its start or end, or many in a row; they are shown as ⟦… empty lines⟧.');
  if (long) warnings.push('This text has long runs of spaces or tabs; they are shown as ⟦… spaces⟧ or ⟦… tabs⟧.');
  // A word: letters and their marks, of which none is hard to see (those are marked already, and split words).
  const seen = new Set();
  for (const word of cps.map(ch => (HARD.test(ch) ? ' ' : ch)).join('').match(/[\p{L}\p{M}]+/gu) || []) {
    const scripts = SCRIPTS.filter(s => new RegExp(`\\p{Script=${s}}`, 'u').test(word));
    if (scripts.length > 1 && !seen.has(word) && seen.size < 3) {
      seen.add(word);
      warnings.push(`The word “${word}” mixes ${scripts.slice(0, -1).join(', ')} and ${scripts[scripts.length - 1]} letters.`);
    }
  }
  return { shown: out.join('\n'), lines: count, chars: cps.length, warnings };
}
// What a device hides in its output before it leaves (§5.4, redact.json).
function redact(text, rules) {
  let hidden = 0, out = text;
  for (const r of rules.patterns) {
    out = out.replace(new RegExp(r.re, 'g' + (r.flags || '')), (...m) => { hidden++; return (r.keep ? m[r.keep] : '') + rules.marker.replace('{what}', r.what); });
  }
  return { out, hidden };
}

/* ---------------- the cases ---------------- */

test('decide.json holds the prefix cases that must not match ($(…), backticks, a single &, >, <(…), ${IFS}; PowerShell $(…), &, @(…), backtick escapes; cmd &, ^, %VAR%) and the runs-anything prefixes; risk.json and show.json are well formed', () => {
  const decideJson = read('vectors/decide.json'), ra = read('runs-anything.json'), risk = read('risk.json'), showJson = read('vectors/show.json');
  const never = (shell, re) => decideJson.plain.some(c => c.shell === shell && c.match === false && re.test(c.command) && matches(c.prefix, c.command.split(/[ \t]/).slice(0, plainPrefix(c.prefix, shell).length).join(' '), shell));
  const must = [
    ['bash', /\$\(/, '$(…)'], ['bash', /`/, 'backticks'], ['bash', /(^|[^&])&([^&]|$)/, 'a single &'], ['bash', />/, '>'], ['bash', /<\(/, '<(…)'], ['bash', /\$\{IFS\}/, '${IFS}'],
    ['zsh', /\$\(/, 'zsh $(…)'], ['zsh', /(^|\s)=/, 'zsh =cmd'],
    ['powershell', /\$\(/, 'PowerShell $(…)'], ['powershell', /&/, 'PowerShell &'], ['powershell', /@\(/, 'PowerShell @(…)'], ['powershell', /`/, 'PowerShell backtick escapes'],
    ['cmd', /&/, 'cmd &'], ['cmd', /\^/, 'cmd ^'], ['cmd', /%[A-Za-z_]+%/, 'cmd %VAR%'],
  ];
  for (const [shell, re, what] of must) assert.ok(never(shell, re), `a case of ${what} after a prefix that would otherwise match, which must not match`);
  assert.ok(decideJson.plain.some(c => c.match === true), 'and cases that do match');
  assert.ok(decideJson.plain.some(c => c.prefix === 'git status' && c.command === 'git statusx' && c.match === false));
  assert.ok(decideJson.plain.some(c => c.prefix === 'git status' && /^git -c /.test(c.command) && c.match === false));
  for (const prog of ['bash', 'sh', 'zsh', 'env', 'xargs', 'sudo', 'python', 'node']) assert.ok(decideJson.prefixes.some(c => familyOf(c.shell) === 'posix' && c.prefix === prog && c.verdict === 'refuse'), 'refused alone: ' + prog);
  for (const prog of ['powershell', 'pwsh', 'cmd', 'Invoke-Expression', 'Start-Process']) assert.ok(decideJson.prefixes.some(c => c.shell === 'powershell' && c.prefix === prog && c.verdict === 'refuse'), 'refused alone: ' + prog);
  for (const prog of ['bash', 'sh', 'zsh', 'env', 'xargs', 'sudo', 'python', 'node']) assert.ok(ra.refuse.posix.includes(prog), prog);
  for (const prog of ['powershell', 'pwsh', 'cmd', 'Invoke-Expression', 'Start-Process']) assert.ok(ra.refuse.powershell.includes(prog), prog);
  for (const prog of ['git', 'find', 'make', 'npm', 'npx', 'cargo', 'go', 'tar', 'rsync', 'ssh']) assert.ok(Object.hasOwn(ra.warn, prog), 'warned: ' + prog);
  assert.ok(decideJson.prefixes.some(c => c.prefix === 'python manage.py check' && c.verdict === 'ok'));
  assert.ok(decideJson.prefixes.some(c => /^git /.test(c.prefix) && c.verdict === 'warn'));
  // A program that runs what it is given takes the verdict of what it runs: env sh as sh, nice make as make, and an
  // option's own word does not hide it (sudo -u alice bash).
  for (const [prefix, verdict] of [['env sh', 'refuse'], ['nice bash', 'refuse'], ['setpriv bash', 'refuse'], ['xterm -e sh', 'refuse'], ['timeout 5 sh', 'refuse'], ['xargs sh', 'refuse'],
    ['env python3', 'refuse'], ['sudo -u alice bash', 'refuse'], ['nice make', 'warn'], ['xterm -e make', 'warn'], ['env make test', 'warn'], ['env sh build.sh', 'ok']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  assert.ok(decideJson.prefixes.some(c => c.shell === 'powershell' && c.prefix === 'cmd /c powershell' && c.verdict === 'refuse'));
  // Such a program followed only by its operand or an option's value names nothing that it runs: refused, and with what
  // it runs named, the verdict of what it runs.
  for (const [prefix, verdict] of [['flock /tmp/lock', 'refuse'], ['timeout inf', 'refuse'], ['timeout 1e3', 'refuse'], ['taskset 0x1', 'refuse'], ['chroot /', 'refuse'],
    ['env -u HOME', 'refuse'], ['xargs -a list', 'refuse'], ['sg users', 'refuse'], ['screen -S work', 'refuse'], ['tmux new-session', 'refuse'], ['sudo -u root', 'refuse'],
    ['flock /tmp/lock make', 'warn'], ['timeout inf make', 'warn'], ['env -u HOME make', 'warn'], ['tmux new-session make', 'warn'], ['xargs -a list grep TODO', 'ok']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  // Words that set a variable first are read as a shell reads them: the program after them counts, and words that only
  // set variables run whatever follows them. After nice and the like a word that holds = is the program they run; only
  // env and sudo set such variables. The shells' own words that run what follows are refused (no entry).
  for (const [shell, prefix, verdict] of [['bash', 'LC_ALL=C', 'refuse'], ['bash', 'FOO=1 sh', 'refuse'], ['bash', 'FOO=1 env', 'refuse'], ['bash', 'LANG=C make', 'warn'],
    ['bash', 'LC_ALL=C ls', 'ok'], ['zsh', 'FOO=1', 'refuse'], ['bash', 'nice ./a=b/xterm ls', 'refuse'], ['bash', 'nice ./a=b/sh x', 'ok'], ['bash', 'env ./a=b/sh', 'refuse'], ['bash', 'eval FOO=1', 'refuse'],
    ['bash', 'coproc', 'refuse'], ['bash', 'trap', 'refuse'], ['zsh', 'noglob', 'refuse'], ['zsh', 'nocorrect touch x', 'refuse'], ['zsh', '- sh', 'refuse'], ['fish', 'not make', 'refuse']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === shell && c.prefix === prefix && c.verdict === verdict), `${shell}: ${prefix}: ${verdict}`);
  }
  for (const prog of ['coproc', 'trap', 'compgen', 'enable', 'jobs', 'noglob', 'nocorrect', '-', 'repeat', 'emulate', 'not', 'and', 'or']) {
    assert.ok(ra.refuse.posix.includes(prog) && !ra.wrappers[prog], 'refused whatever follows: ' + prog);
  }
  assert.deepEqual(Object.keys(ra.wrappers).filter(k => ra.wrappers[k].assigns).sort(), ['env', 'sudo']);
  assert.deepEqual(Object.keys(ra.wrappers).filter(k => ra.wrappers[k].evaluates).sort(), ['eval', 'firejail', 'sg', 'time', 'watch']);
  // setarch and its links, the dynamic loader (by its name), toybox and other programs that start what they are given;
  // run-parts runs every program in a folder, so it has no entry; project tools whose run or exec runs any program warn.
  for (const [prefix, verdict] of [['setarch x86_64', 'refuse'], ['setarch x86_64 sh', 'refuse'], ['setarch x86_64 make', 'warn'], ['linux64', 'refuse'], ['x86_64', 'refuse'],
    ['/lib64/ld-linux-x86-64.so.2', 'refuse'], ['ld.so', 'refuse'], ['toybox sh', 'refuse'], ['rlwrap', 'refuse'], ['eatmydata', 'refuse'], ['run-parts ./checks', 'refuse'],
    ['uv run', 'warn'], ['poetry run', 'warn'], ['bundle exec', 'warn'], ['conda run', 'warn']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  assert.ok(ra.refuse.posix.includes('run-parts') && !ra.wrappers['run-parts'] && !ra.examples['run-parts'], 'run-parts is refused whatever follows');
  for (const [prefix, verdict] of [['choom -n 0', 'refuse'], ['choom -n 0 make', 'warn'], ['uclampset', 'refuse'], ['busybox hush', 'refuse'], ['scriptlive', 'refuse'], ['socat', 'warn']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  // libcap's capsh runs bash with the words after -- (and itself again after ==): refused whatever follows, as its words
  // do not say what it runs.
  assert.ok(ra.refuse.posix.includes('capsh') && !ra.wrappers.capsh && !ra.examples.capsh, 'capsh is refused whatever follows');
  for (const prefix of ['capsh', 'capsh --', 'capsh -- -c make']) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === 'refuse'), `${prefix}: refuse`);
  }
  // The value of an option under runs is what it runs also when it follows an equals sign (env --split-string=flock /tmp/l
  // runs flock); a value written with such an option that names nothing (env -S-i, which env reads as its own -i) is refused.
  for (const [prefix, verdict] of [['env --split-string=flock /tmp/l', 'refuse'], ['env --split-string=sh', 'refuse'], ['env --split-string=make test', 'warn'],
    ['env -S-Ssh', 'refuse'], ['env -S-i', 'refuse'], ['env --split-string=ls', 'ok']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  // The shells read a word of options that starts with + as one that starts with - (bash +oo pipefail errexit takes two
  // words), a letter on no list may take the next word or not and the letters after it are read on in both readings, and
  // bash's -k and the -V, -I and -q of sh, dash and ash are flags.
  for (const [prefix, verdict] of [['bash +oo pipefail errexit', 'refuse'], ['bash -koo pipefail errexit', 'refuse'], ['sh -Voo errexit nounset', 'refuse'],
    ['dash -Voo errexit nounset', 'refuse'], ['zsh -Goo a b', 'refuse'], ['nice bash +oo pipefail errexit', 'refuse'], ['bash -kc make', 'warn'], ['bash +c make', 'warn'],
    ['bash +oo pipefail errexit build.sh', 'ok']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  for (const k of ['-k', '+k']) assert.ok(ra.wrappers.bash.flags.includes(k), 'bash ' + k);
  for (const sh of ['sh', 'dash', 'ash', 'hush']) for (const k of ['-V', '+V', '-I', '+I', '-q', '+q']) assert.ok(ra.wrappers[sh].flags.includes(k), `${sh} ${k}`);
  // Short options run together are read letter by letter: getopt's way for GNU and util-linux programs (stdbuf -oL make),
  // the shells' way for the shells (bash -oe pipefail X runs X); nice reads -10 as its niceness.
  for (const [prefix, verdict] of [['stdbuf -oL make', 'warn'], ['bash -lc make', 'warn'], ['env -uHOME make', 'warn'], ['env -iu HOME make', 'warn'], ['env -iu HOME', 'refuse'],
    ['sudo -iu root', 'refuse'], ['nice -10 make', 'warn'], ['timeout -sKILL 5 make', 'warn'], ['xargs -n1 grep', 'ok'], ['env -Smake test', 'warn'], ['bash -oe pipefail', 'refuse']]) {
    assert.ok(decideJson.prefixes.some(c => c.shell === 'bash' && c.prefix === prefix && c.verdict === verdict), `${prefix}: ${verdict}`);
  }
  assert.deepEqual(['bash', 'sh', 'zsh', 'dash', 'ash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh'].filter(k => ra.wrappers[k].clusters !== 'shell'), []);
  for (const k of ['env', 'xargs', 'sudo', 'nice', 'stdbuf', 'timeout', 'setsid', 'ionice', 'strace', 'unshare', 'setarch']) assert.equal(ra.wrappers[k].clusters, 'getopt', k);
  for (const k of ['python', 'xterm', 'tmux', 'powershell', 'expect']) assert.equal(ra.wrappers[k].clusters, undefined, k);
  for (const name of ['ld.so', 'ld-linux.so.2', 'ld-linux-x86-64.so.2', 'ld-linux-aarch64.so.1', 'ld64.so.2', 'ld-musl-x86_64.so.1', 'ld-2.31.so']) {
    assert.equal(verdictOf(name, 'bash', ra), 'refuse', name);
  }
  for (const name of ['ldd', 'ld', 'ldconfig', 'ld.gold', 'libc.so.6']) assert.notEqual(verdictOf(name + ' x', 'bash', ra), 'refuse', name);
  // risk.json: every reason has an id, the words of the question and patterns in the shared dialect.
  assert.deepEqual(risk.reasons.map(r => r.id), ['admin', 'startup', 'access', 'runs-download', 'deletes', 'system', 'out', 'client']);
  for (const r of risk.reasons) {
    assert.match(r.text, /^[a-z][A-Za-z ,]+$/, r.id);
    assert.ok(r.patterns.length > 0);
    for (const p of r.patterns) {
      assert.deepEqual(Object.keys(p).filter(k => !['re', 'flags', 'shells', 'why'].includes(k)), [], r.id);
      assert.match(p.flags || '', /^[im]{0,2}$/, 'only i and m, which RE2, Java and JavaScript read alike');
      assert.doesNotMatch(p.re, /\(\?[=!<]|\\[1-9]|\(\?[a-z]|\\[pPkKgQEzZAG]|\*\+|\+\+|\?\+/, 'no lookaround, back-references, inline flags or other features one of the three lacks: ' + p.re);
      assert.doesNotThrow(() => new RegExp(p.re, p.flags || ''));
      for (const s of p.shells || []) assert.ok(['posix', 'powershell', 'cmd'].includes(s));
    }
  }
  // show.json: every case has the text, what is shown, the lines, the characters and the warnings.
  assert.ok(showJson.cases.length >= 12);
  for (const c of showJson.cases) {
    assert.deepEqual(Object.keys(c).sort(), ['chars', 'lines', 'name', 'shown', 'text', 'warnings']);
    assert.ok(typeof c.text === 'string' && typeof c.shown === 'string' && Number.isInteger(c.lines) && Number.isInteger(c.chars) && Array.isArray(c.warnings), c.name);
  }
});

test('every plain() case and every prefix of decide.json reads as the reference reader says', () => {
  const d = read('vectors/decide.json'), ra = read('runs-anything.json');
  assert.ok(d.plain.length >= 40);
  for (const c of d.plain) {
    assert.ok(SHELLS.includes(c.shell), c.shell);
    assert.ok(plainPrefix(c.prefix, c.shell), 'a prefix of plain words: ' + c.prefix);
    assert.equal(matches(c.prefix, c.command, c.shell), c.match, `${c.shell}: ${c.prefix} / ${c.command}${c.why ? ' (' + c.why + ')' : ''}`);
  }
  for (const c of d.prefixes) {
    assert.equal(verdictOf(c.prefix, c.shell, ra), c.verdict, `${c.shell}: ${c.prefix}`);
    if (c.verdict !== 'bad') assert.equal(c.text, verdictText(c.prefix, c.shell, ra), `${c.shell}: ${c.prefix}`);
  }
});

test('runs-anything.json: every wrapper entry is well formed, every example of a program with one is a prefix the Terms page takes, and a program with no entry is refused whatever follows', () => {
  const ra = read('runs-anything.json');
  const all = new Set(Object.values(ra.refuse).flat());
  assert.ok(Object.keys(ra.wrappers).length >= 80);
  for (const [prog, e] of Object.entries(ra.wrappers)) {
    assert.ok(all.has(prog), 'an entry for a program of a refuse list: ' + prog);
    assert.deepEqual(Object.keys(e).filter(k => !['subcommands', 'permutes', 'assigns', 'evaluates', 'numbers', 'clusters', 'operands', 'runs', 'values', 'flags'].includes(k)), [], prog);
    assert.ok(!('clusters' in e) || ['getopt', 'shell'].includes(e.clusters), `${prog}: clusters`);
    assert.ok(!('clusters' in e) || (!e.permutes && ra.refuse.posix.includes(prog)), `${prog}: only a program of bash, sh, zsh and fish that does not permute reads options run together`);
    for (const k of ['runs', 'values', 'flags']) assert.ok(!e[k] || (Array.isArray(e[k]) && e[k].every(o => /^([-+]|\/)/.test(o))), `${prog}: ${k} are options`);
    assert.ok(!('operands' in e) || (Number.isInteger(e.operands) && e.operands >= 0), prog);
    for (const k of ['subcommands', 'permutes', 'assigns', 'evaluates', 'numbers']) assert.ok(!(k in e) || e[k] === true, `${prog}: ${k}`);
  }
  // The patterns of refusePatterns are in the shared dialect, as risk.json's are.
  for (const [family, list] of Object.entries(ra.refusePatterns || {})) {
    assert.ok(['posix', 'powershell', 'cmd'].includes(family), family);
    for (const re of list) {
      assert.doesNotMatch(re, /\(\?[=!<]|\\[1-9]|\(\?[a-z]|\\[pPkKgQEzZAG]|\*\+|\+\+|\?\+/, re);
      assert.doesNotThrow(() => new RegExp(re));
    }
  }
  const unknown = p => ra.texts.unknown.replace('{prefix}', p);
  for (const shell of ['bash', 'powershell', 'cmd']) {
    for (const prog of ra.refuse[familyOf(shell)]) {
      const p = programOf(prog, shell, ra), prefix = prog + ' make test';
      if (!plainPrefix(prefix, shell)) continue;
      if (!entryOf(p, shell, ra)) {
        assert.equal(ra.examples[p], undefined, `${prog} has no entry, so no example`);
        assert.equal(verdictText(prefix, shell, ra), unknown(prefix), `${shell}: ${prefix}`);
        continue;
      }
      assert.ok(ra.examples[p], `${shell}: an example for ${prog}`);
      assert.notEqual(verdictOf(ra.examples[p], shell, ra), 'refuse', `${shell}: the example of ${prog}, ${ra.examples[p]}`);
      assert.equal(programOf(plainPrefix(ra.examples[p], shell)[0], shell, ra), p, `${shell}: the example of ${prog} starts with it`);
    }
  }
  // A program put on the refuse list without an entry is refused whatever follows it, and says why.
  const more = { ...ra, refuse: { ...ra.refuse, posix: [...ra.refuse.posix, 'runwith'] } };
  for (const prefix of ['runwith make test', 'runwith -x make', 'runwith /tmp/lock make', 'env runwith make']) {
    assert.equal(verdictOf(prefix, 'bash', more), 'refuse', prefix);
    assert.equal(verdictText(prefix, 'bash', more), unknown(prefix), prefix);
  }
});

test('every row of decide.json gives what decide() of §2.3 gives, and covers each rule', () => {
  const d = read('vectors/decide.json'), risk = read('risk.json'), ra = read('runs-anything.json');
  for (const c of d.decide) assert.deepEqual(decide(c, risk, ra), c.out, c.name);
  const seen = new Set(d.decide.map(c => c.out.result + ':' + (c.out.reason || c.out.via || '')));
  for (const want of ['refuse:paused', 'refuse:cloned', 'refuse:off', 'refuse:terminal', 'refuse:locked', 'refuse:secure-desktop', 'refuse:elevated', 'refuse:blanked', 'refuse:own', 'refuse:not-in-apps',
    'refuse:changed', 'allow:standing', 'allow:chat', 'ask:']) assert.ok(seen.has(want), 'a row for ' + want);
  for (const [what, test] of [['a standing grant after its end', c => /after its end/.test(c.name)], ['a standing grant longer than its kind may last', c => /longer than/.test(c.name)],
    ['a tainted job under a standing grant asks', c => c.job.tainted && c.job.tainted.length && c.out.result === 'ask'], ['a tainted job under a chat grant is allowed', c => c.job.tainted && c.job.tainted.length && c.out.via === 'chat'],
    ['a flagged command under a standing grant', c => /flagged/.test(c.name) && c.terms.commands.scope === 'allow'], ['a flagged command under a chat grant', c => /flagged/.test(c.name) && (c.grants || []).length],
    ['a chat grant of another chat', c => /another chat/.test(c.name)], ['a chat grant of another kind', c => /another kind/.test(c.name)], ['a chat grant after its end', c => /chat grant after/.test(c.name)]])
    assert.ok(d.decide.some(test), what);
});

test('every batch case of batch.json gives what the batch rules give: one question for every step that asks, a No ends it, changed stops it', () => {
  const b = read('vectors/batch.json');
  assert.ok(b.cases.length >= 6);
  for (const c of b.cases) assert.deepEqual(batchOf(c.decisions, c.answer), c.out, c.name);
});

test('every case of risk.json\'s vectors meets exactly the reasons it names, in every shell it names', () => {
  const risk = read('risk.json'), v = read('vectors/risk.json');
  assert.ok(v.cases.length >= 60);
  for (const c of v.cases) assert.deepEqual(risksOf(c.command, c.shell, risk), c.reasons, `${c.shell}: ${c.command}`);
  for (const r of risk.reasons) assert.ok(v.cases.some(c => c.reasons.includes(r.id)), 'a case that meets ' + r.id);
  assert.ok(v.cases.filter(c => !c.reasons.length).length >= 10, 'and commands that meet none');
});

test('every case of show.json is shown as show() of §1.6 shows it', () => {
  const v = read('vectors/show.json');
  for (const c of v.cases) {
    const got = show(c.text);
    assert.deepEqual({ shown: got.shown, lines: got.lines, chars: got.chars, warnings: got.warnings }, { shown: c.shown, lines: c.lines, chars: c.chars, warnings: c.warnings }, c.name);
  }
  const names = v.cases.map(c => c.name).join('\n');
  for (const want of ['markup', 'bidi', 'zero-width', 'escape', '500', 'mixes', 'long']) assert.match(names, new RegExp(want), 'a case of ' + want);
});

test('every case of redact.json hides what it says, and the patterns are in the shared dialect', () => {
  const rules = read('redact.json'), v = read('vectors/redact.json');
  assert.equal(rules.marker, '[hidden on the device: looks like a {what}]');
  for (const p of rules.patterns) {
    assert.ok(['private key', 'token'].includes(p.what));
    assert.match(p.flags || '', /^[im]{0,2}$/);
    assert.doesNotMatch(p.re, /\(\?[=!<]|\\[1-9]|\(\?[a-z]/, p.re);
  }
  for (const c of v.cases) assert.deepEqual(redact(c.text, rules), { out: c.out, hidden: c.hidden }, c.name);
});

test('terminals.json lists the terminals and Run dialogs per OS', () => {
  const t = read('terminals.json');
  assert.deepEqual(Object.keys(t).filter(k => k !== 'about').sort(), ['android', 'linux', 'macos', 'windows']);
  for (const os of ['windows', 'macos', 'linux', 'android']) assert.ok(Array.isArray(t[os]) && t[os].length && t[os].every(x => typeof x.match === 'string' && typeof x.name === 'string'), os);
  for (const [os, want] of [['windows', 'WindowsTerminal.exe'], ['windows', 'powershell.exe'], ['windows', 'cmd.exe'], ['macos', 'com.apple.Terminal'], ['macos', 'com.googlecode.iterm2'], ['linux', 'gnome-terminal-server'], ['linux', 'konsole'], ['android', 'com.termux']])
    assert.ok(t[os].some(x => x.match === want), `${os}: ${want}`);
});
