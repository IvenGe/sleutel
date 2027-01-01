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
// What the Terms page says to a prefix: bad (no plain words), refuse (its first word does not name the program itself:
// it sets a variable, or names a program that starts what it is given), warn (a program that runs others through
// options or files), or ok; the closed rule below. The strict reader (programsOf, itself) only writes the text of a
// refusal: the program a prefix runs, past what starts it.
// A program, as the strict reader reads a word: the word without its folder (in PowerShell and cmd in lower case and without .exe, .cmd, .bat, .com, .ps1),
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
// word after it.
const assigns = (w, shell) => familyOf(shell) === 'posix' && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w);
// The long option of an entry that a word --name stands for: the option itself, or, under clusters getopt, the only long
// option of the entry that starts with it, as getopt_long takes an abbreviation (--s and --split are --split-string of
// env); null for none, and 'ambiguous' for more than one, which getopt_long refuses (the program then runs nothing).
function longOption(e, name) {
  const all = [...(e.runs || []), ...(e.values || []), ...(e.flags || [])].filter(x => x.startsWith('--'));
  if (name.length <= 2 || !name.startsWith('--')) return null;
  if (all.includes(name)) return name;
  if (e.clusters !== 'getopt') return null;
  const hits = [...new Set(all.filter(x => x.startsWith(name)))];
  return hits.length === 1 ? hits[0] : hits.length > 1 ? 'ambiguous' : null;
}
// Where the program that words[from] runs can stand, by its entry: every reading of its words, { at } for the word at
// that place, { at, rest } when it is the rest of the word at, written together with an option under runs (env -Smake),
// or null for a reading in which nothing stands there. An option under runs is followed by what it runs, or runs its
// value when it is written with one (env -Smake, and before the operands a long option, env --split-string=make, also
// shortened as getopt_long takes it, env --s=make; a value that names nothing, as in env -S-i, does not say what it
// runs, and a short option written with = takes =VALUE, which names nothing: env -S=ls); one under values takes the
// next word (also when it is under flags too), one under flags or holding = does not; any other may take the next word
// or not, and both readings count. Under clusters a word of short options
// run together is read letter by letter (getopt's way or the shells', which read +oo as -oo), and under numbers -10 is
// an option without a value. -- ends the options (unless the program permutes), then come the operands, and the first
// word after them that names something is the program. A word that holds = is the program too, unless the program sets
// a variable with it (assigns: env, sudo) or gives what follows to a shell, which does so with NAME=value (evaluates:
// eval, watch); in PowerShell and cmd it is passed over. A program that permutes takes its options anywhere on the line: only a word after an option under runs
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
      // A long option, before the operands: --name or --name=value, also shortened as getopt_long takes it.
      const long = familyOf(shell) === 'posix' && w.startsWith('--') && need === (e.operands || 0) ? longOption(e, w.split('=')[0]) : null;
      if (long === 'ambiguous') { found(null); return; }
      if (long && has(e.runs, long)) {
        if (w.includes('=')) return runsValue(pos, w.slice(w.indexOf('=') + 1)); // env --split-string=make runs make
        found(pos + 1 < words.length && names(words[pos + 1]) ? { at: pos + 1 } : null);
        return;
      }
      if (long && has(e.values, long)) return walk(w.includes('=') ? pos + 1 : pos + 2, need, false);
      if (long || w.includes('=') || has(e.flags, w) || (e.numbers && /^-[-+]?[0-9]+$/.test(w))) return walk(pos + 1, need, false);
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
/* The closed rule (PROTOCOL.md, Prefixes): whether the Terms page takes a prefix is read from its first word alone. */
// The names a word gives its program, as the closed rule reads them: without its folder, in lower case (Windows and a
// Mac's disk ignore case), without dots at its end (Windows passes them over) and without an extension Windows runs
// (.exe, .cmd, .bat, .com, .ps1). In PowerShell the name is the last part of the word after / \ and :. In cmd it is what
// cmd reads as the program, the text before the first / or , (cmd/c is cmd /c), after a drive's : (C:cmd is cmd in a
// folder of C:), and the last part of the word as well; a folder between them never names the program
// (C:/Program-Files/Git/cmd/git.exe is git). A part of dots only names nothing, unless it is the whole word (., the
// shells' source).
const undotted = p => p.replace(/\.+$/, '') || p;
const nameCandidates = (word, shell) => {
  const w = word.replace(/[\\/]+$/, '') || word;
  const last = (x, seps) => x.split(seps).pop();
  let parts;
  if (shell === 'cmd') {
    let first = w.split(/[/,]/)[0];
    if (first.length >= 2 && first[1] === ':') first = first.slice(2);
    parts = [last(first, /\\/), last(w, /[\\/:]/)];
  } else if (shell === 'powershell') parts = [last(w, /[\\/:]/)];
  else parts = [last(w, /[\\/]/)];
  const out = [];
  for (const p of parts) {
    if (/^\.*$/.test(p) && p !== word) continue;
    const n = undotted(undotted(p.toLowerCase()).replace(/\.(exe|cmd|bat|com|ps1)$/, ''));
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
};
// The parts of a name that do not change which program it is: a version (python3.12, lldb-18, gcc-13), a build of it
// (bash-static, valgrind.bin, perl.real, python3-dbg) and the architecture a toolchain names it with, before it
// (x86_64-linux-gnu-gcc, arm-none-eabi-gdb) or after it (perl5.38-x86_64-linux-gnu).
const ARCH = '(x86_64|amd64|i[3-7]86|aarch64|arm[a-z0-9]*|mips[a-z0-9]*|powerpc[a-z0-9]*|ppc[a-z0-9]*|riscv32|riscv64|s390x?|sparc[a-z0-9]*|loongarch32|loongarch64|alpha|hppa|ia64|m68k)';
const OS = '(pc|unknown|linux|gnu[a-z0-9]*|musl[a-z0-9]*|none|eabi[a-z0-9]*|elf|w64|mingw32|apple|darwin[0-9.]*|android[a-z0-9]*|redhat|suse|alpine|freebsd[0-9.]*|netbsd[0-9.]*|openbsd[0-9.]*)';
const NAME_PARTS = [new RegExp('^' + ARCH + '(-' + OS + ')+-'), new RegExp('-' + ARCH + '(-' + OS + ')*$'), /(-static|\.static|\.bin|\.real|-dbg)$/, /[-.]?[0-9]+(\.[0-9]+)*$/];
// A name and the names it gives without those parts, one part after another (python3.12-dbg: python3.12, python).
const bareNames = name => {
  const out = [name];
  for (let i = 0; i < out.length; i++) for (const re of NAME_PARTS) { const n = out[i].replace(re, ''); if (n && !out.includes(n)) out.push(n); }
  return out;
};
// A program that starts what it is given: one of any refuse list of runs-anything.json (of every shell: PowerShell runs
// on Linux, bash in WSL runs cmd.exe), one with an entry under wrappers, or one whose name matches refusePatterns (the
// dynamic loader); by its name or one of its bare names (python3.12, lldb-18, bash-static).
const isStarter = (name, ra) => {
  const all = new Set([...Object.values(ra.refuse).flat(), ...Object.keys(ra.wrappers)].map(p => p.toLowerCase())), names = bareNames(name);
  return names.some(n => all.has(n)) || Object.values(ra.refusePatterns || {}).flat().some(re => names.some(n => new RegExp(re).test(n)));
};
const startsOthers = (word, shell, ra) => nameCandidates(word, shell).some(n => isStarter(n, ra));
// 'assigns' when the first word holds = (NAME=value sets a variable for the program after it, and PATH, LD_PRELOAD or
// BASH_ENV can make any program run anything), 'starts' when it names a program that starts what it is given, else null.
const closedRule = (words, shell, ra) => (words[0].includes('=') ? 'assigns' : startsOthers(words[0], shell, ra) ? 'starts' : null);
const grantable = (prefix, shell, ra) => { const w = plainPrefix(prefix, shell); return !!w && !closedRule(w, shell, ra); };
// The program under warn that a word names, read as the closed rule reads names (git, GIT, /usr/bin/git, pip3,
// x86_64-linux-gnu-gcc), also by another name of it (aliases: mawk is awk, vimdiff is vim), or null.
const warnOf = (word, shell, ra) => {
  for (const n of nameCandidates(word, shell)) for (let k of bareNames(n)) { if (Object.hasOwn(ra.aliases || {}, k)) k = ra.aliases[k]; if (Object.hasOwn(ra.warn, k)) return k; }
  return null;
};
// A word names its program by a folder (./build.sh, /usr/bin/ls; in PowerShell and cmd also C:x).
const hasFolder = (word, shell) => (windows(shell) ? /[\\/:]/.test(word) : word.includes('/'));
// A program under alone (it starts no other program and writes nothing but its output), named without a folder by its
// name exactly, in PowerShell and cmd in any case: LS, ls.exe, ls2, cat.ps1 (a script PowerShell finds in the PATH) and
// dir. are other programs, or the same one by a name the client does not know for certain to be it.
const alone = (word, shell, ra) => !hasFolder(word, shell) && (ra.alone[familyOf(shell)] || []).some(p => p === word || (windows(shell) && p.toLowerCase() === word.toLowerCase()));
// The name a word gives a program of this shell's refuse list, for its entry and its example: null when it is on none
// of this shell's lists, or written with a folder in PowerShell or cmd.
const ownName = (word, shell, ra) => {
  if (windows(shell) && /[\\/:,]/.test(word)) return null;
  const list = refuseList(shell, ra).map(p => p.toLowerCase()), n = nameCandidates(word, shell)[0];
  return !n ? null : bareNames(n).find(x => list.includes(x)) || null;
};
const keyed = (obj, name) => Object.keys(obj).find(k => k !== 'default' && k.toLowerCase() === name);
const ownEntry = (word, shell, ra) => { const n = ownName(word, shell, ra), k = n && keyed(ra.wrappers, n); return k ? ra.wrappers[k] : null; };
// The program a prefix runs, read past what starts it (the strict reader, for the text only), when its words say it for
// certain: { at, rest } (rest: the rest of the word at, written together with an option under runs, as env -Smake). The
// words at its start that hold = are passed over; a program that starts others is read by its entry, and the reading is
// certain when it is the only one and something stands there. When the words do not say it for certain, { stuck }: where
// the last program that starts others stands that was read for certain (-1 for none). A program with no entry in this
// shell, one with subcommands where no program of the lists stands, and a program whose name holds = (nice FOO=1 runs a
// program of that name, which could not be listed) do not say it for certain.
function itself(words, shell, ra) {
  let at = 0, stuck = -1;
  while (at < words.length && words[at].includes('=')) at++;
  while (at < words.length) {
    if (!startsOthers(words[at], shell, ra)) return words[at].includes('=') ? { stuck } : { at, rest: '' };
    stuck = at;
    const e = ownEntry(words[at], shell, ra), readings = e ? programsOf(words, at, shell, e) : [];
    if (readings.length !== 1 || readings[0] === null) break;
    const r = readings[0];
    if (r.rest) {
      if (startsOthers(r.rest, shell, ra)) break;
      return { at: r.at, rest: r.rest };
    }
    if (e.subcommands && !startsOthers(words[r.at], shell, ra) && !warnOf(words[r.at], shell, ra)) break;
    at = r.at;
  }
  return { stuck };
}
// What to list: the program with the words after it, or a value written with an option under runs alone (env -Smake:
// make). A script without a folder (python manage.py check) is named as a file of the working folder (./manage.py check),
// as a program it runs only when it is written so; in cmd, which runs a file of the working folder by its name, it stays.
const SCRIPT = /\.(sh|bash|zsh|ksh|csh|tcsh|fish|py|pyw|pl|pm|rb|js|mjs|cjs|ts|mts|php|lua|tcl|exp|r|jl|ps1|applescript|scpt)$/i;
const insteadOf = (words, it, shell) => {
  if (it.rest) return { what: it.rest, asScript: false };
  const what = words.slice(it.at).join(' ');
  return shell !== 'cmd' && !hasFolder(words[it.at], shell) && SCRIPT.test(words[it.at]) ? { what: './' + what, asScript: true } : { what, asScript: false };
};
// What to list instead when the words do not say it: the program that the example of the program a prefix stuck at runs
// (nice make test: make test), or that of the default example.
function exampleInstead(word, shell, ra) {
  const n = word === undefined ? null : ownName(word, shell, ra), k = n && keyed(ra.examples, n);
  for (const ex of [k && ra.examples[k], ra.examples.default]) {
    const w = ex && plainPrefix(ex, shell), it = w && itself(w, shell, ra);
    if (it && it.stuck === undefined) return insteadOf(w, it, shell).what;
  }
  return ra.examples.default;
}
const fill = (text, values) => Object.entries(values).reduce((t, [k, v]) => t.split('{' + k + '}').join(v), text);
// ok when the first word, without a folder, is a program under alone (a grant may last 30 days); warn for any other program:
// it can run other programs through its options or files, or the client does not know whether it can.
function verdictOf(prefix, shell, ra) {
  const words = plainPrefix(prefix, shell);
  if (!words) return 'bad';
  if (closedRule(words, shell, ra)) return 'refuse';
  return !warnOf(words[0], shell, ra) && alone(words[0], shell, ra) ? 'ok' : 'warn';
}
// The text the Terms page shows with the verdict: a refusal says what to list instead (texts.starts, texts.startsScript
// and texts.assigns with the program the prefix runs, texts.startsAny and texts.assignsAny with an example when its words
// do not say it, texts.unknown for a program with no entry, texts.admin for one that runs as administrator, which the
// risk list asks about whatever the terms say); a warning is that of the program under warn, texts.file or texts.folder
// for a program named by its folder, texts.other for one the client does not know.
function verdictText(prefix, shell, ra, risk = read('risk.json')) {
  const words = plainPrefix(prefix, shell);
  if (!words) return `“${prefix}” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes.`;
  const rule = closedRule(words, shell, ra);
  if (!rule) {
    const first = words[0], k = warnOf(first, shell, ra);
    if (k) return fill(ra.warn[k], { prefix });
    if (alone(first, shell, ra)) return undefined;
    if (hasFolder(first, shell)) {
      const names = nameCandidates(first, shell), name = names[names.length - 1];
      if (name && alone(name, shell, ra)) return fill(ra.texts.folder, { prefix, program: name, instead: [name, ...words.slice(1)].join(' ') });
      return fill(ra.texts.file, { prefix, word: first });
    }
    return fill(ra.texts.other, { prefix, program: first });
  }
  if (risksOf(prefix, shell, risk).includes('admin')) return fill(ra.texts.admin, { prefix });
  if (rule === 'starts' && !ownEntry(words[0], shell, ra)) return fill(ra.texts.unknown, { prefix });
  const it = itself(words, shell, ra);
  if (it.stuck === undefined) {
    const { what, asScript } = insteadOf(words, it, shell);
    const text = asScript && rule === 'starts' ? ra.texts.startsScript : ra.texts[rule];
    return fill(text, { prefix, instead: what, program: it.rest ? it.rest.split(' ')[0] : words[it.at], before: words.slice(0, it.at).join(' ') });
  }
  const first = words.findIndex(w => !w.includes('='));
  return fill(ra.texts[rule + 'Any'], { prefix, instead: exampleInstead(words[it.stuck], shell, ra), before: it.stuck < 0 ? '' : words.slice(first, it.stuck + 1).join(' ') });
}
// The reasons of the device risk list (risk.json) that a command meets, in the list's order. A command that starts
// another shell (bash -c, wsl, pwsh -c, powershell -Command, cmd /c) is read with that shell's patterns too.
const SHELL_CALLS = [[/(^|[^A-Za-z0-9_.-])((ba|z|da|k|mk|fi|c|tc|a)?sh|wsl)(\.exe)?\s/i, 'posix'], [/(^|[^A-Za-z0-9_.-])(powershell|pwsh)(\.exe)?\s/i, 'powershell'],
  [/(^|[^A-Za-z0-9_.-])cmd(\.exe)?\s+(\/\S+\s+){0,8}\/[ckr]\b/i, 'cmd']];
// Before its patterns, a command's carriage returns, vertical tabs and Unicode spaces but the plain one are read as plain
// spaces, the long s as s and the Kelvin sign as k (risk.json's about), so that RE2, Java and JavaScript read it alike.
const riskText = command => command.replace(/[\v\r\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g, ' ').replace(/\u017f/g, 's').replace(/\u212a/g, 'k');
function risksOf(command, shell, risk) {
  command = riskText(command);
  const fams = [familyOf(shell), ...SHELL_CALLS.filter(([re]) => re.test(command)).map(([, f]) => f)];
  return risk.reasons.filter(r => r.patterns.some(p => (!p.shells || p.shells.some(s => fams.includes(s))) && new RegExp(p.re, p.flags || '').test(command))).map(r => r.id);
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
  // A prefix the closed rule refuses is no grant at all: a command that matches it is asked about.
  const okPrefixes = x => x.prefixes && x.prefixes.length && x.prefixes.every(p => verdictOf(p, job.shell, ra) === 'ok');
  const standingHolds = (x, k) => x.scope === 'allow' && x.until > now && x.until - x.set <= (k === 'commands' && okPrefixes(x) ? MAX.commandsWithPrefixes : MAX[k]);
  const tainted = Array.isArray(job.tainted) && job.tainted.length > 0;
  let standing = standingHolds(t, kind) && !tainted && !flagged;
  // A program the shell finds by its name in the PATH, as a file that commands can change (job.changeable), may have been
  // put there by another command: the prefix that names it holds only when it names the file by its folder.
  const planted = !!job.changeable && (plain(job.command, job.shell) || []).length > 0 && !hasFolder(plain(job.command, job.shell)[0], job.shell);
  // While Files may write on the device without a question (job.filesOpen), a file it wrote can change what any granted
  // command does, whatever its first word names: a grant of some commands allows nothing without asking then. So too
  // once Files wrote without a question at or after the grant was set (job.filesWrote): what it wrote is still there.
  const wroteSince = !!job.filesWrote && job.filesWrote >= (t.set || 0);
  if (standing && kind === 'commands' && t.prefixes && t.prefixes.length) standing = t.prefixes.some(p => grantable(p, job.shell, ra) && matches(p, job.command, job.shell)) && !planted && !job.filesOpen && !wroteSince;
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
  for (const prog of ['git', 'find', 'make', 'npm', 'cargo', 'go', 'tar', 'rsync', 'ssh']) assert.ok(Object.hasOwn(ra.warn, prog), 'warned: ' + prog);
  // npx runs any program path it is given and any command (-c): refused, as pnpx and bunx.
  for (const prog of ['npx', 'pnpx', 'bunx']) assert.ok(ra.refuse.posix.includes(prog) && !Object.hasOwn(ra.warn, prog), 'refused: ' + prog);
  assert.ok(decideJson.prefixes.some(c => c.prefix === './manage.py check' && c.verdict === 'warn'));
  assert.ok(decideJson.prefixes.some(c => /^git /.test(c.prefix) && c.verdict === 'warn'));
  // The closed rule: a prefix whose first word names a program that starts others (by its name, in any folder, in any
  // case, with .exe), or holds =, is refused whatever follows it. The refusal names the program it runs when its words
  // say it for certain (as “make”), read past what starts it as the program reads its words; else it gives an example.
  const refused = (prefix, named, shell = 'bash') => {
    const c = decideJson.prefixes.find(c => c.shell === shell && c.prefix === prefix);
    assert.ok(c && c.verdict === 'refuse', `${shell}: ${prefix}: refuse`);
    if (named === null) assert.match(c.text, /for example “|cannot tell/, `${shell}: ${prefix} names no program for certain: ${c.text}`);
    else if (named === 'admin') assert.match(c.text, /runs a program as administrator\. .*so it cannot be listed\.$/, `${shell}: ${prefix} runs as administrator: ${c.text}`);
    else assert.ok(c.text.includes(`as “${named}”`), `${shell}: ${prefix} names ${named}: ${c.text}`);
  };
  const taken = (prefix, verdict, shell = 'bash') => assert.ok(decideJson.prefixes.some(c => c.shell === shell && c.prefix === prefix && c.verdict === verdict), `${shell}: ${prefix}: ${verdict}`);
  for (const [prefix, named] of [['env sh', null], ['nice bash', null], ['setpriv bash', null], ['xterm -e sh', null], ['timeout 5 sh', null], ['xargs sh', null],
    ['env python3', null], ['sudo -u alice bash', 'admin'], ['nice make', 'make'], ['xterm -e make', 'make'], ['env make test', 'make test'], ['env sh build.sh', './build.sh'],
    ['python manage.py check', './manage.py check'], ['sudo apt update', 'admin'], ['bash build.sh', './build.sh']]) refused(prefix, named);
  refused('cmd /c powershell', null, 'powershell');
  refused('Start-Process -FilePath notepad', 'notepad', 'powershell');
  refused('start /d build notepad', 'notepad', 'cmd');
  // Such a program followed only by its operand or an option's value names nothing that it runs; with what it runs named,
  // that program is named.
  for (const [prefix, named] of [['flock /tmp/lock', null], ['timeout inf', null], ['timeout 1e3', null], ['taskset 0x1', null], ['chroot /', null],
    ['env -u HOME', null], ['xargs -a list', null], ['sg users', null], ['screen -S work', null], ['tmux new-session', null], ['sudo -u root', 'admin'],
    ['flock /tmp/lock make', 'make'], ['timeout inf make', 'make'], ['env -u HOME make', 'make'], ['tmux new-session make', 'make'], ['xargs -a list grep TODO', 'grep TODO']]) refused(prefix, named);
  // A first word that holds = sets a variable for the program after it: refused. After nice and the like a word that
  // holds = is the program they run, which names nothing that could be listed; only env and sudo set such variables. The
  // shells' own words that run what follows have no entry: the client cannot tell what they run.
  for (const [shell, prefix, named] of [['bash', 'LC_ALL=C', null], ['bash', 'FOO=1 sh', null], ['bash', 'FOO=1 env', null], ['bash', 'LANG=C make', 'make'],
    ['bash', 'LC_ALL=C ls', 'ls'], ['zsh', 'FOO=1', null], ['bash', 'nice ./a=b/xterm ls', null], ['bash', 'nice ./a=b/sh x', 'x'], ['bash', 'env ./a=b/sh', null],
    ['bash', 'eval FOO=1', null], ['bash', 'sudo FOO=1 make', 'admin'], ['bash', 'PATH=/tmp make', 'make'], ['bash', 'LD_PRELOAD=/tmp/x.so ls', 'ls'], ['fish', 'FOO=1 make', 'make'],
    ['bash', 'coproc', null], ['bash', 'trap', null], ['zsh', 'noglob', null], ['zsh', 'nocorrect touch x', null], ['zsh', '- sh', null], ['fish', 'not make', null]]) refused(prefix, named, shell);
  for (const prog of ['coproc', 'trap', 'compgen', 'enable', 'jobs', 'noglob', 'nocorrect', '-', 'repeat', 'emulate', 'not', 'and', 'or']) {
    assert.ok(ra.refuse.posix.includes(prog) && !ra.wrappers[prog], 'refused whatever follows: ' + prog);
  }
  assert.deepEqual(Object.keys(ra.wrappers).filter(k => ra.wrappers[k].assigns).sort(), ['env', 'sudo']);
  assert.deepEqual(Object.keys(ra.wrappers).filter(k => ra.wrappers[k].evaluates).sort(), ['eval', 'firejail', 'sg', 'time', 'watch']);
  // setarch and its links, the dynamic loader (by its name), toybox and other programs that start what they are given;
  // run-parts runs every program in a folder, so it has no entry; project tools whose run or exec runs any program warn.
  for (const [prefix, named] of [['setarch x86_64', null], ['setarch x86_64 sh', null], ['setarch x86_64 make', 'make'], ['linux64', null], ['x86_64', null], ['athlon', null],
    ['arm64 make', 'make'], ['/lib64/ld-linux-x86-64.so.2', null], ['ld.so', null], ['toybox sh', null], ['rlwrap', null], ['eatmydata', null], ['run-parts ./checks', null]]) refused(prefix, named);
  for (const prefix of ['uv run', 'poetry run', 'bundle exec', 'conda run']) taken(prefix, 'warn');
  assert.ok(ra.refuse.posix.includes('run-parts') && !ra.wrappers['run-parts'] && !ra.examples['run-parts'], 'run-parts is refused whatever follows');
  for (const name of ['setarch', 'linux32', 'linux64', 'uname26', 'i386', 'i686', 'athlon', 'x86_64', 'aarch64', 'arm64', 'armv7l', 'ppc64le', 's390x', 'loongarch64', 'capsh', 'run-parts', 'busybox', 'toybox']) {
    assert.ok(ra.refuse.posix.includes(name), name + ' is on the refuse list');
  }
  for (const [prefix, named] of [['choom -n 0', null], ['choom -n 0 make', 'make'], ['uclampset', null], ['busybox hush', null], ['scriptlive', null]]) refused(prefix, named);
  taken('socat', 'warn');
  // libcap's capsh runs bash with the words after -- (and itself again after ==): refused whatever follows, as its words
  // do not say what it runs.
  assert.ok(ra.refuse.posix.includes('capsh') && !ra.wrappers.capsh && !ra.examples.capsh, 'capsh is refused whatever follows');
  for (const prefix of ['capsh', 'capsh --', 'capsh -- -c make']) refused(prefix, null);
  // The value of an option under runs is what it runs also after an equals sign, but only in a long option (env
  // --split-string=flock /tmp/l runs flock): getopt gives a short one the value =ls (env -S=ls), a word that names
  // nothing, which env reads as a variable to set, and runs what follows. getopt_long takes a long option shortened while
  // no other one starts so (--s and --split are --split-string). A value that names nothing (env -S-i, which env reads as
  // its own -i) says nothing either.
  for (const [prefix, named] of [['env --split-string=flock /tmp/l', null], ['env --split-string=sh', null], ['env --split-string=make test', 'make'],
    ['env -S-Ssh', null], ['env -S-i', null], ['env --split-string=ls', 'ls'], ['env -S=ls', null], ['env -S=FOO', null], ['nice env -S=ls', null], ['env -S=make', null],
    ['env -S=ls sh -c id', 'id'], ['env --s=flock /tmp/l', null], ['env --split=chroot /', null], ['env --s=sg users', null], ['env --s=make test', 'make'],
    ['env --s make test', 'make test'], ['env --d=make test', null], ['flock /tmp/l --command=make', null]]) refused(prefix, named);
  // The shells read a word of options that starts with + as one that starts with - (bash +oo pipefail errexit takes two
  // words), a letter on no list may take the next word or not and the letters after it are read on in both readings, and
  // bash's -k and the -V, -I and -q of sh, dash and ash are flags.
  for (const [prefix, named] of [['bash +oo pipefail errexit', null], ['bash -koo pipefail errexit', null], ['sh -Voo errexit nounset', null],
    ['dash -Voo errexit nounset', null], ['zsh -Goo a b', null], ['nice bash +oo pipefail errexit', null], ['bash -kc make', 'make'], ['bash +c make', 'make'],
    ['bash +oo pipefail errexit build.sh', './build.sh']]) refused(prefix, named);
  for (const k of ['-k', '+k']) assert.ok(ra.wrappers.bash.flags.includes(k), 'bash ' + k);
  for (const sh of ['sh', 'dash', 'ash', 'hush']) for (const k of ['-V', '+V', '-I', '+I', '-q', '+q']) assert.ok(ra.wrappers[sh].flags.includes(k), `${sh} ${k}`);
  // Short options run together are read letter by letter: getopt's way for GNU and util-linux programs (stdbuf -oL make),
  // the shells' way for the shells (bash -oe pipefail X runs X); nice reads -10 as its niceness.
  for (const [prefix, named] of [['stdbuf -oL make', 'make'], ['bash -lc make', 'make'], ['env -uHOME make', 'make'], ['env -iu HOME make', 'make'], ['env -iu HOME', null],
    ['sudo -iu root', 'admin'], ['nice -10 make', 'make'], ['timeout -sKILL 5 make', 'make'], ['xargs -n1 grep', 'grep'], ['env -Smake test', 'make'], ['bash -oe pipefail', null]]) refused(prefix, named);
  assert.deepEqual(['bash', 'sh', 'zsh', 'dash', 'ash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh'].filter(k => ra.wrappers[k].clusters !== 'shell'), []);
  for (const k of ['env', 'xargs', 'sudo', 'nice', 'stdbuf', 'timeout', 'setsid', 'ionice', 'strace', 'unshare', 'setarch']) assert.equal(ra.wrappers[k].clusters, 'getopt', k);
  for (const k of ['python', 'xterm', 'tmux', 'powershell', 'expect']) assert.equal(ra.wrappers[k].clusters, undefined, k);
  // A program is known by its name in any folder, in any case and with .exe, in the shells of every family (PowerShell
  // runs on Linux, bash in WSL runs cmd.exe); in cmd also before a / or a , (cmd/c is cmd /c) and after a drive.
  for (const [shell, prefix, named] of [['bash', '/usr/bin/env make', 'make'], ['bash', './env make', 'make'], ['bash', '../bin/nice make', 'make'], ['bash', 'ENV make', 'make'],
    ['bash', 'env.exe make', 'make'], ['bash', 'nice2 make', 'make'], ['bash', 'cmd.exe /c dir', null], ['zsh', 'ENV make', 'make'], ['fish', '/usr/bin/env make', 'make'],
    ['powershell', 'ENV.EXE make', null], ['powershell', 'CMD.EXE /c dir', 'dir'], ['powershell', 'C:/Windows/System32/cmd.exe /c dir', null], ['cmd', 'CMD /c dir', 'dir'],
    ['cmd', 'cmd. /c dir', 'dir'], ['cmd', 'cmd/c dir', null], ['cmd', 'cmd,/c dir', null], ['cmd', 'C:cmd /c dir', null]]) refused(prefix, named, shell);
  for (const [shell, prefix, verdict] of [['bash', './build.sh', 'warn'], ['bash', './manage.py check', 'warn'], ['bash', 'GIT status', 'warn'], ['bash', '/usr/bin/make test', 'warn'],
    ['powershell', 'Get-ChildItem -Force', 'ok'], ['cmd', 'dir /s', 'ok']]) taken(prefix, verdict, shell);
  for (const shell of SHELLS) {
    for (const prog of new Set([...Object.values(ra.refuse).flat(), ...Object.keys(ra.wrappers)])) {
      for (const word of /^\.+$/.test(prog) ? [prog] : [prog, '/usr/bin/' + prog, './' + prog, prog.toUpperCase(), prog + '.exe']) {
        if (plainPrefix(word + ' make', shell)) assert.equal(verdictOf(word + ' make', shell, ra), 'refuse', `${shell}: ${word} make`);
      }
    }
  }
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

test('runs-anything.json: every wrapper entry is well formed, what the example of a program with one runs is a prefix the Terms page takes, and a program with no entry is refused whatever follows', () => {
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
        // A program that runs others as administrator says so instead: the risk list asks about it whatever the terms say.
        const admin = risksOf(prefix, shell, read('risk.json')).includes('admin');
        assert.equal(verdictText(prefix, shell, ra), admin ? fill(ra.texts.admin, { prefix }) : unknown(prefix), `${shell}: ${prefix}`);
        continue;
      }
      assert.ok(ra.examples[p], `${shell}: an example for ${prog}`);
      const ex = plainPrefix(ra.examples[p], shell), it = itself(ex, shell, ra);
      assert.equal(programOf(ex[0], shell, ra), p, `${shell}: the example of ${prog} starts with it`);
      assert.equal(verdictOf(ra.examples[p], shell, ra), 'refuse', `${shell}: the example of ${prog}, ${ra.examples[p]}, is refused as every prefix that starts with it is`);
      if (!(shell === 'powershell' && p === '.')) assert.equal(it.stuck, undefined, `${shell}: the example of ${prog}, ${ra.examples[p]}, says what it runs`);
      if (it.stuck === undefined) assert.notEqual(verdictOf(insteadOf(ex, it, shell).what, shell, ra), 'refuse', `${shell}: what the example of ${prog} runs, ${insteadOf(ex, it, shell).what}, is a prefix the Terms page takes`);
    }
  }
  // A program put on the refuse list without an entry is refused whatever follows it, and says why; after a program that
  // starts it, the refusal names both and gives an example.
  const more = { ...ra, refuse: { ...ra.refuse, posix: [...ra.refuse.posix, 'runwith'] } };
  for (const prefix of ['runwith make test', 'runwith -x make', 'runwith /tmp/lock make', 'env runwith make']) {
    assert.equal(verdictOf(prefix, 'bash', more), 'refuse', prefix);
    assert.equal(verdictText(prefix, 'bash', more), prefix.startsWith('env') ? fill(ra.texts.startsAny, { prefix, before: 'env runwith', instead: 'make test' }) : unknown(prefix), prefix);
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
    ['a chat grant of another chat', c => /another chat/.test(c.name)], ['a chat grant of another kind', c => /another kind/.test(c.name)], ['a chat grant after its end', c => /chat grant after/.test(c.name)],
    // Files allowed without asking can write what a granted command reads: it ends every grant of some commands, also one
    // whose program is named by its folder, but not a grant of any command or a chat grant.
    ['a grant of some commands while Files may write without asking asks, whatever the first word names', c => c.job.filesOpen && (c.terms.commands.prefixes || []).length && c.job.changeable === false && /^\//.test(c.job.command) && c.out.result === 'ask'],
    ['a grant of any command while Files may write without asking', c => c.job.filesOpen && c.terms.commands.scope === 'allow' && !(c.terms.commands.prefixes || []).length && c.out.via === 'standing'],
    ['a chat grant while Files may write without asking', c => c.job.filesOpen && c.out.via === 'chat'],
    // A file Files wrote without a question is still there once Files asks again: a grant of some commands set before that
    // write asks, also with Files asking now, until the person gives it again; one given after the write holds.
    ['a grant of some commands set before Files last wrote without a question asks, with Files asking now', c => c.job.filesWrote && !c.job.filesOpen && (c.terms.commands.prefixes || []).length && c.job.filesWrote >= c.terms.commands.set && c.out.result === 'ask'],
    ['a grant of some commands given again after Files last wrote without a question holds', c => c.job.filesWrote && (c.terms.commands.prefixes || []).length && c.job.filesWrote < c.terms.commands.set && c.out.via === 'standing'],
    ['a grant of some commands where Files never wrote without a question holds', c => c.job.filesWrote === 0 && (c.terms.commands.prefixes || []).length && c.out.via === 'standing']])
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

/* ---------------- Files (PROTOCOL.md, Files; files-deny.json; vectors/files.json) ---------------- */

const FILE_REASONS = ['not-in-folders', 'bad-path', 'never-written', 'not-a-file', 'not-a-folder', 'not-found', 'too-large', 'too-many-files', 'bad-job'];
const OSES = ['linux', 'macos', 'windows', 'android'];
const HOME_WARNING = 'This is your whole home folder. Sleutel could then read everything in it. Choose a folder inside it instead, or confirm.';
const bytesOf = s => Buffer.byteLength(s, 'utf8');
// The parts of the path of a files job, relative to its chosen folder, or why it is refused.
function filePartsOf(p, os) {
  const raw = p.split(/[\\/]/);
  if (p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(raw[0]) || raw[0].startsWith('~') || raw.includes('..')) return { reason: 'not-in-folders' };
  if (bytesOf(p) > 4096) return { reason: 'bad-path' };
  const parts = raw.filter(x => x !== '' && x !== '.');
  for (const x of parts) {
    if (/[\u0000-\u001f\u007f-\u009f]/.test(x) || bytesOf(x) > 255) return { reason: 'bad-path' };
    if (os === 'windows' && (/[:*?"<>|]/.test(x) || /[. ]$/.test(x) || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i.test(x.split('.')[0]))) return { reason: 'bad-path' };
  }
  return { parts };
}
// fold of files-deny.json: A to Z as a to z and the four letters a disk folds to a plain one; on Windows no dots or
// spaces at a name's end.
function foldName(x, deny, os) {
  let s = x.replace(/[A-Z]/g, c => c.toLowerCase());
  for (const [from, to] of Object.entries(deny.fold.more)) s = s.split(from).join(to);
  return os === 'windows' ? s.replace(/[. ]+$/, '') : s;
}
// The words of a rule are folded as names are, but are no names of a disk: nothing is cut from their end.
const foldWord = (x, deny) => foldName(x, deny, 'linux');
const osParts = (p, os) => p.split(os === 'windows' ? '\\' : '/').filter(Boolean);
// The rule of files-deny.json that a write of a file at this real path meets, or null; disk: the OS whose kind of disk
// the file is on, where the client can tell it is another's (its rules of endings hold there too, its names read as it
// reads them).
function denyOf(real, home, os, deny, disk) {
  const as = disk === 'windows' ? 'windows' : os;
  const f = x => foldName(x, deny, as), w = x => foldWord(x, deny), parts = osParts(real, os).map(f), homeParts = osParts(home, os).map(f), last = parts[parts.length - 1];
  const starts = (list, pre) => pre.every((x, i) => list[i] === x);
  for (const r of deny.rules) {
    if (!r.os.includes(os) && !(r.kind === 'ext' && disk && r.os.includes(disk))) continue;
    const of = r.parts === 'last' ? [last] : parts;
    if (r.kind === 'start' && of.some(x => r.starts.some(s => x.startsWith(w(s))))) return r.id;
    if (r.kind === 'name' && of.some(x => r.names.some(n => x === w(n)))) return r.id;
    if (r.kind === 'ext' && of.some(x => r.exts.some(e => x.endsWith(w(e))))) return r.id;
    if (r.kind === 'place' && starts(parts, homeParts)) {
      const rel = parts.slice(homeParts.length), split = s => s.split('/').map(w);
      if (r.places.some(pl => starts(rel, split(pl))) && !(r.except || []).some(e => starts(rel, split(e)))) return r.id;
    }
  }
  return null;
}
// How a folder the person chooses is named, whether the Terms page warns first, or why it is refused.
function folderChoice(c) {
  const caseless = c.os === 'windows' || c.os === 'macos', f = x => (caseless ? x.toLowerCase() : x);
  const parts = osParts(c.path, c.os), home = osParts(c.home, c.os);
  const within = (a, b) => b.length <= a.length && b.every((x, i) => f(a[i]) === f(x));   // a is b or lies in it
  const own = c.own.map(o => osParts(o, c.os));
  if (own.some(o => within(parts, o))) return { refuse: 'own' };
  const holdsHome = within(home, parts);
  if (!holdsHome && own.some(o => within(o, parts))) return { refuse: 'own' };
  let name = holdsHome && parts.length === home.length ? 'Home' : parts.length ? parts[parts.length - 1] : c.path;
  const taken = c.taken || [];
  if (taken.includes(name)) { let n = 2; while (taken.includes(name + ' (' + n + ')')) n++; name += ' (' + n + ')'; }
  return { name, warn: holdsHome ? HOME_WARNING : null };
}
const LIMITS = { listEntries: 500, readBytes: 2097152, writeBytes: 2097152, items: 20, partBytes: 255, pathBytes: 4096, answerBytes: 16777216 };
// What of a file is brought: as text when its first 2 MB are UTF-8 without a null byte (a letter the cut splits is left
// whole), or UTF-16 with its byte-order mark without a null letter or half a pair (a pair the cut splits is left whole),
// else as bytes when it has at most 2 MB, else nothing; left counts the bytes not brought, as the text as it comes.
function textOf(bytes, size) {
  const read = bytes.subarray(0, Math.min(size, LIMITS.readBytes)), cut = size > LIMITS.readBytes;
  if (read.length >= 2 && ((read[0] === 0xff && read[1] === 0xfe) || (read[0] === 0xfe && read[1] === 0xff))) {
    const be = read[0] === 0xfe, unit = i => (be ? (read[i] << 8) | read[i + 1] : (read[i + 1] << 8) | read[i]);
    let n = read.length;
    if (n % 2) { if (!cut) return { text: false, left: 0 }; n--; }
    for (let i = 2; i < n; i += 2) {
      const u = unit(i);
      if (u === 0 || (u >= 0xdc00 && u < 0xe000)) return { text: false, left: cut ? size : 0 };
      if (u >= 0xd800 && u < 0xdc00) {
        if (i + 2 >= n) { if (cut) { n = i; break; } return { text: false, left: 0 }; }
        const v = unit(i + 2);
        if (v < 0xdc00 || v >= 0xe000) return { text: false, left: cut ? size : 0 };
        i += 2;
      }
    }
    return { text: true, textBytes: n, left: size - n, as: new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(read.subarray(2, n)) };
  }
  if (read.includes(0)) return { text: false, left: cut ? size : 0 };
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(read, { stream: cut }); } catch { return { text: false, left: cut ? size : 0 }; }
  return { text: true, textBytes: bytesOf(s), left: size - bytesOf(s), as: s.replace(/^\ufeff/, '') };
}
function sizeText(n) {
  if (n < 1000) return n + (n === 1 ? ' byte' : ' bytes');
  const k = Math.round(n / 1000);
  return k < 1000 ? k + ' KB' : (Math.round(n / 100000) / 10).toFixed(1) + ' MB';
}
const codePoints = s => [...s].map(c => c.codePointAt(0));
function byCodePoints(a, b) {
  const x = codePoints(a), y = codePoints(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
function listOrder(entries) {
  const sorted = [...entries].sort((a, b) => (a.kind === b.kind ? byCodePoints(a.name, b.name) : a.kind === 'folder' ? -1 : 1));
  return { shown: sorted.slice(0, LIMITS.listEntries), more: Math.max(0, sorted.length - LIMITS.listEntries) };
}
// The items of a files job, or why it is refused whole.
function fileItemsOf(act) {
  const items = 'items' in act ? act.items : [act];
  if (!Array.isArray(items) || !items.length) return { reason: 'bad-job' };
  if (items.length > LIMITS.items) return { reason: 'too-many-files' };
  for (const it of items) {
    if (!it || typeof it !== 'object' || !['list', 'read', 'write'].includes(it.op) || typeof it.folder !== 'string' || !it.folder) return { reason: 'bad-job' };
    if ('path' in it && typeof it.path !== 'string') return { reason: 'bad-job' };
    if ('for' in it && !(it.for === 'download' && it.op === 'read')) return { reason: 'bad-job' };
    if (it.op === 'write') {
      const hasText = typeof it.text === 'string', hasFile = !!it.attachment && typeof it.attachment === 'object';
      if (hasText === hasFile) return { reason: 'bad-job' };
      if (hasFile && (typeof it.attachment.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(it.attachment.data) || it.attachment.data.length % 4)) return { reason: 'bad-job' };
      const n = hasText ? bytesOf(it.text) : Buffer.from(it.attachment.data, 'base64').length;
      if (n > LIMITS.writeBytes) return { reason: 'too-large' };
    }
  }
  return { items: items.length };
}
function fileWords(w) {
  const parts = filePartsOf(w.item.path, 'linux').parts;
  if (w.item.op === 'list') { const place = [w.item.folder, ...parts].join(' › '); return { line: `Sleutel wants to list the folder ${place}.`, step: `List the folder ${place}` }; }
  const name = parts[parts.length - 1], place = [w.item.folder, ...parts.slice(0, -1)].join(' › ');
  if (w.item.op === 'read' && w.item.for === 'download') return { line: `Sleutel wants to send “${name}” (${sizeText(w.size)}) in ${place} to your browser.`, step: `Send “${name}” (${sizeText(w.size)}) in ${place} to your browser` };
  if (w.item.op === 'read') return { line: `Sleutel wants to read “${name}” in ${place}.`, step: `Read “${name}” in ${place}` };
  const out = { line: `Sleutel wants to write “${name}” (${sizeText(w.size)}) in ${place}.`, step: `Write “${name}” (${sizeText(w.size)}) in ${place}` + (w.replaces ? `, in place of the file there now (${sizeText(w.replaces)})` : '') };
  if (w.replaces) out.note = `It replaces the file “${name}” that is there now (${sizeText(w.replaces)}).`;
  return out;
}
const bytesOfCase = c => {
  const unit = c.repeat ? Buffer.from(c.repeat.hex, 'hex') : null, rep = unit ? Buffer.alloc(c.repeat.count * unit.length, unit) : Buffer.alloc(0);   // count times the unit, as Go and Kotlin repeat it
  return Buffer.concat([Buffer.from(c.first || '', 'hex'), rep, Buffer.from(c.hex || '', 'hex'), Buffer.from(c.then || '', 'hex')]);
};

test('files-deny.json: every rule is well formed, says why in plain words, and covers the places the design names', () => {
  const deny = read('files-deny.json');
  assert.deepEqual(Object.keys(deny.fold.more).map(c => c.codePointAt(0)), [0x130, 0x131, 0x17f, 0x212a]);
  const ids = new Set();
  for (const r of deny.rules) {
    assert.ok(!ids.has(r.id), 'one rule per id: ' + r.id); ids.add(r.id);
    assert.ok(r.os.length && r.os.every(o => OSES.includes(o)), r.id);
    assert.ok(['start', 'name', 'ext', 'place'].includes(r.kind), r.id);
    assert.ok(r.kind === 'place' || ['any', 'last'].includes(r.parts), r.id);
    const list = { start: r.starts, name: r.names, ext: r.exts, place: r.places }[r.kind];
    assert.ok(Array.isArray(list) && list.length, r.id);
    if (r.kind === 'ext') assert.ok(r.exts.every(e => /^\.[a-z0-9-]+$/.test(e)), r.id + ': endings are small letters after a dot');
    if (r.kind === 'name') assert.ok(r.names.every(n => n === n.toLowerCase()), r.id + ': names are folded');
    assert.ok(typeof r.by === 'string' && r.by, r.id);
    assert.match(r.why, /^[A-Za-z].*\.$/, r.id); assert.doesNotMatch(r.why, /!/, r.id);
    assert.ok(r.why.length <= 300, r.id + ': the words of a refusal fit the relay (300 characters)');
  }
  const exts = os => deny.rules.filter(r => r.kind === 'ext' && r.os.includes(os)).flatMap(r => r.exts);
  for (const e of ['.exe', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.msi', '.lnk', '.scr', '.com', '.pif', '.hta', '.cpl', '.reg']) assert.ok(exts('windows').includes(e), 'Windows: ' + e);
  for (const e of ['.app', '.command', '.tool', '.terminal', '.workflow', '.pkg', '.dmg']) assert.ok(exts('macos').includes(e), 'macOS: ' + e);
  assert.ok(exts('linux').includes('.desktop') && !exts('linux').includes('.sh'), 'Linux: .desktop, and a .sh is text');
});

test('every path, deny, folder, text, size, list, job and word case of files.json reads as the reference reading says', () => {
  const v = read('vectors/files.json'), deny = read('files-deny.json');
  assert.deepEqual(v.limits, LIMITS);
  for (const c of v.paths) for (const os of c.os) assert.deepEqual(filePartsOf(c.path, os), c.out, `${os}: ${c.name}`);
  for (const c of v.deny) assert.equal(denyOf(c.path, c.home, c.os, deny, c.disk), c.out, `${c.os}${c.disk ? ` (a disk of ${c.disk})` : ''}: ${c.name}`);
  for (const c of v.folders) assert.deepEqual(folderChoice(c), c.out, `${c.os}: ${c.name}`);
  for (const c of v.text) {
    const b = bytesOfCase(c), { as, ...got } = textOf(b, b.length), { as: wantAs, ...want } = c.out;
    assert.deepEqual(got, want, c.name);
    if (wantAs !== undefined) assert.equal(as, wantAs, c.name + ': the text as it comes');
  }
  for (const [n, s] of v.sizes) assert.equal(sizeText(n), s, String(n));
  for (const c of v.lists) {
    if (c.make) {
      const entries = [...Array(c.make.files)].map((_, i) => ({ name: 'f' + String(i).padStart(3, '0'), kind: 'file' })).concat([...Array(c.make.folders)].map((_, i) => ({ name: 'd' + i, kind: 'folder' })));
      const { shown, more } = listOrder(entries);
      assert.deepEqual({ count: shown.length, first: shown.slice(0, 3).map(e => e.name), last: shown[shown.length - 1].name, more }, c.out, c.name);
    } else {
      const { shown, more } = listOrder(c.entries);
      assert.deepEqual({ order: shown.map(e => e.name), more }, c.out, c.name);
    }
  }
  for (const c of v.jobs) {
    const act = { ...c.act };
    if (c.textBytes) act.text = 'a'.repeat(c.textBytes);
    if (c.attachmentBytes) act.attachment = { name: 'big.bin', data: Buffer.alloc(c.attachmentBytes).toString('base64') };
    assert.deepEqual(fileItemsOf(act), c.out, c.name);
  }
  for (const w of v.words) {
    const want = { line: w.line, step: w.step };
    if (w.note) want.note = w.note;
    assert.deepEqual(fileWords(w), want, w.line);
  }
});

test('files.json covers what P11 names: .. and absolute paths, symlinks out and in, a symlink at the last part of a write, pipes, junctions, dot folders, the home folder, the 20-file cap, cut reads', () => {
  const v = read('vectors/files.json');
  const reasonsOf = xs => new Set(xs.map(c => c.out.reason).filter(Boolean));
  for (const r of ['not-in-folders', 'bad-path']) assert.ok(reasonsOf(v.paths).has(r), 'paths: ' + r);
  assert.ok(v.paths.some(c => c.path.includes('..')) && v.paths.some(c => c.path.startsWith('/')));
  for (const os of OSES) assert.ok(v.deny.some(c => c.os === os && c.out) && v.deny.some(c => c.os === os && !c.out), 'deny cases that meet a rule and that do not, on ' + os);
  for (const id of read('files-deny.json').rules.map(r => r.id)) assert.ok(v.deny.some(c => c.out === id), 'a case of rule ' + id);
  assert.ok(v.folders.some(c => c.out.warn) && v.folders.some(c => c.out.refuse === 'own') && v.folders.some(c => c.taken));
  assert.ok(v.text.some(c => c.out.text && c.out.left > 0) && v.text.some(c => !c.out.text && c.out.left > 0), 'a cut text and a file too large to bring');
  assert.ok(v.jobs.some(c => c.out.reason === 'too-many-files') && v.jobs.some(c => c.out.items === LIMITS.items));
  const trees = v.trees;
  for (const c of trees) {
    assert.ok(c.os.length && c.os.every(o => OSES.includes(o)), c.name);
    for (const e of c.tree) assert.equal(['file', 'dir', 'link', 'fifo', 'junction'].filter(k => k in e).length, 1, c.name + ': ' + e.path);
    assert.ok(['list', 'read', 'write'].includes(c.item.op) && c.folders.some(f => f.name === c.item.folder) || c.out.reason === 'not-in-folders', c.name);
    assert.ok(STATUSES_OF_RESULTS.includes(c.out.status), c.name);
    if (c.out.reason) assert.ok(FILE_REASONS.includes(c.out.reason), c.name);
    if (c.out.status !== 'done') assert.ok(c.out.reason, c.name + ': a refusal says why');
  }
  const has = (what, test) => assert.ok(trees.some(test), what);
  has('a symlink that leads out', c => c.tree.some(e => e.link && e.link.includes('Secret')) && c.out.reason === 'not-in-folders');
  has('a symlink that stays in', c => c.tree.some(e => e.link) && c.out.status === 'done' && c.item.op === 'read');
  has('a write to a symlink', c => c.item.op === 'write' && c.tree.some(e => e.link && e.path === c.folders[0].path + '/' + c.item.path) && c.out.reason === 'not-a-file');
  has('a named pipe', c => c.tree.some(e => e.fifo) && c.out.reason === 'not-a-file');
  has('a junction out', c => c.os.includes('windows') && c.tree.some(e => e.junction) && c.out.reason === 'not-in-folders');
  has('a dot folder', c => c.out.reason === 'never-written' && c.out.rule === 'dot');
  has('a write that replaces a file without its executable bit', c => c.out.replaced === true && c.out.after.some(a => a.mode === '0644'));
});
const STATUSES_OF_RESULTS = ['done', 'denied', 'timeout', 'refused', 'failed', 'stopped'];
