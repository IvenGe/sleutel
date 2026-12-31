// The commands that run without asking in an environment (Always allow… under a question, the list in its editor): a
// prefix of plain words, read by the closed rule the device clients read prefixes by (clients/protocol/PROTOCOL.md,
// Prefixes, for bash). Pure: test/unit/allow-prefix.test.js keeps the lists below equal to runs-anything.json.

/* ---- the lists of clients/protocol/runs-anything.json ---- */
// The page cannot fetch that file (the server serves no clients/ folder), so these are copies, as paired/risk.js holds
// one of risk.json. STARTERS: every program of every refuse list and every key of wrappers, in lower case (a program
// that starts what it is given, of any shell: PowerShell runs on Linux too); REFUSE_PATTERNS: the names they match (the
// dynamic loader); WARN: what a program that can run others through its options or files can do, with {prefix};
// ALIASES: other names of those; ALONE: programs that start no other program and write nothing but their output.
export const STARTERS = [
  "&", "-", ".", "aarch64", "abduco", "alacritty", "alpha", "alphaev5", "alphaev56", "alphaev6", "alphaev67",
  "analyze-build", "and", "arm", "arm64", "armh", "armv7b", "armv7l", "armv8b", "armv8l", "ash", "at", "athlon",
  "bash", "batch", "builtin", "bun", "bunx", "busybox", "bwrap", "call", "capsh", "catchsegv", "choom", "chpst",
  "chronic", "chroot", "chrt", "cmd", "command", "compgen", "conhost", "coproc", "coresched", "cpulimit", "cscript",
  "csh", "cttyhack", "daemonize", "dash", "dbus-launch", "dbus-run-session", "debconf", "debconf-apt-progress",
  "deno", "distrobox", "distrobox-enter", "doas", "docker-init", "dpkg-architecture", "dtach", "e2k", "e2kv4",
  "e2kv5", "e2kv6", "e2kv7", "eatmydata", "emacs", "emulate", "enable", "enosys", "env", "envdir", "envuidgid",
  "eval", "exec", "expect", "explorer", "fakechroot", "fakeroot", "fakeroot-sysv", "fakeroot-tcp", "faketime",
  "fghack", "firejail", "fish", "flatpak", "flatpak-spawn", "flock", "foot", "footclient", "forfiles",
  "fstab-decode", "gdb", "gdb-multiarch", "gdbtui", "ghostty", "gio", "gio-launch-desktop", "gnome-terminal",
  "gp-collect-app", "gpg-agent", "gprofng", "gsudo", "gtester", "guake", "hush", "i386", "i486", "i586", "i686",
  "ia64", "icim", "icm", "iex", "ifne", "ii", "intercept-build", "invoke-cimmethod", "invoke-command",
  "invoke-expression", "invoke-item", "invoke-wmimethod", "ionice", "ipython", "irb", "iwmi", "java", "jobs",
  "jruby", "jshell", "julia", "kitty", "konsole", "ksh", "lckdo", "linux32", "linux64", "lksh", "lldb", "logsave",
  "loongarch", "loongarch64", "ltrace", "lua", "luajit", "lxterm", "lxterminal", "mate-terminal", "micropython",
  "minijail0", "mips", "mips32", "mips64", "mispipe", "mksh", "mshta", "msiexec", "nice", "nocache", "nocorrect",
  "node", "nodejs", "nodemon", "noglob", "nohup", "not", "npx", "nq", "nsenter", "nsjail", "numactl", "oksh", "open",
  "or", "osascript", "parallel", "parisc", "parisc32", "parisc64", "pcalua", "pdb", "pee", "perf", "perl",
  "pg_virtualenv", "pgrphack", "php", "php-cgi", "phpdbg", "pipesz", "pkexec", "pnpx", "posh", "powershell", "ppc",
  "ppc32", "ppc32le", "ppc64", "ppc64iseries", "ppc64le", "ppc64pseries", "ppcle", "prlimit", "proot", "proxychains",
  "proxychains4", "pwsh", "py", "pypy", "python", "qterminal", "r", "rbash", "rdbg", "regsvr32", "repeat", "rlwrap",
  "rscript", "ruby", "run-parts", "run0", "runas", "runcon", "rundll32", "runuser", "rxvt", "rxvt-unicode", "s390",
  "s390x", "sajb", "saps", "sash", "scan-build", "scan-build-py", "schroot", "schtasks", "screen", "script",
  "scriptlive", "sem", "sensible-terminal", "setarch", "setlock", "setpriv", "setsid", "setuidgid", "sg", "sh",
  "snap", "softlimit", "source", "sparc", "sparc32", "sparc32bash", "sparc64", "ssh-agent", "st", "start",
  "start-job", "start-process", "start-stop-daemon", "start-threadjob", "stdbuf", "strace", "su", "sudo", "sudo-rs",
  "systemd-cat", "systemd-inhibit", "systemd-run", "systemd-socket-activate", "taskset", "tclsh", "tcsh",
  "terminator", "terminology", "tilix", "time", "timeout", "tini", "tmux", "toolbox", "torsocks", "toybox", "trap",
  "trickle", "tsp", "uclampset", "uname26", "unbuffer", "unshare", "urxvt", "uxterm", "valgrind", "watch", "wezterm",
  "wish", "wmic", "wscript", "wsl", "wt", "x-terminal-emulator", "x86_64", "xargs", "xdg-open", "xfce4-terminal",
  "xterm", "xvfb-run", "yash", "zrun", "zsh",
];
export const REFUSE_PATTERNS = [
  "^ld(64)?([-.][A-Za-z0-9_.+-]*)?\\.so(\\.[0-9]+)*$",
  "^perl5[.0-9]*-.+$",
  "^php(-cgi|dbg)[0-9.]*$",
];
export const WARN = {
  "git": "“{prefix}” can run programs that Git's settings name (aliases, hooks, a pager), and those settings can be changed by other commands.",
  "find": "“{prefix}” can run other programs through its options (-exec).",
  "make": "“{prefix}” runs what the Makefile says, and that file can be changed by other commands. Its words can also name another Makefile or another shell (-f, SHELL=).",
  "npm": "“{prefix}” runs what package.json says, and that file can be changed by other commands. It can also run any program (npm exec).",
  "pnpm": "“{prefix}” runs what package.json says, and that file can be changed by other commands. It can also run any program (pnpm exec, pnpm dlx).",
  "yarn": "“{prefix}” runs what package.json says, and that file can be changed by other commands. It can also run any program (yarn exec, yarn dlx).",
  "cargo": "“{prefix}” runs build scripts of the project, and those can be changed by other commands.",
  "go": "“{prefix}” can run programs named in the project's files (go generate, go run), and those can be changed by other commands.",
  "tar": "“{prefix}” can run other programs through its options (--to-command, --use-compress-program).",
  "rsync": "“{prefix}” can run other programs through its options (-e, --rsh).",
  "scp": "“{prefix}” can run other programs through its options (-o ProxyCommand).",
  "sed": "“{prefix}” can run commands (its e command).",
  "awk": "“{prefix}” can run commands (system()).",
  "gawk": "“{prefix}” can run commands (system()).",
  "vim": "“{prefix}” can run commands (:!).",
  "vi": "“{prefix}” can run commands (:!).",
  "less": "“{prefix}” can run commands (!).",
  "man": "“{prefix}” runs a pager, which can run commands.",
  "pip": "“{prefix}” runs the setup code of what it installs.",
  "pip3": "“{prefix}” runs the setup code of what it installs.",
  "pytest": "“{prefix}” runs what the project's test files and conftest.py say, and those can be changed by other commands.",
  "mvn": "“{prefix}” runs what pom.xml says, and that file can be changed by other commands.",
  "gradle": "“{prefix}” runs what the build files say, and those can be changed by other commands.",
  "terraform": "“{prefix}” runs what the project's files say, and those can be changed by other commands.",
  "ansible": "“{prefix}” runs what its playbooks say, on this computer or others.",
  "ansible-playbook": "“{prefix}” runs what its playbooks say, on this computer or others.",
  "msbuild": "“{prefix}” runs what the project files say, and those can be changed by other commands.",
  "dotnet": "“{prefix}” runs what the project files say, and those can be changed by other commands.",
  "code": "“{prefix}” opens an editor that can run what a folder's settings say.",
  "ssh": "“{prefix}” can run any command on the other computer, and other programs through its options (-o ProxyCommand).",
  "docker": "“{prefix}” can run any program in a container, with what it is given of this computer.",
  "podman": "“{prefix}” can run any program in a container, with what it is given of this computer.",
  "kubectl": "“{prefix}” can run any program in a cluster it reaches.",
  "uv": "“{prefix}” can run any program (uv run) and the build code of what it installs.",
  "uvx": "“{prefix}” runs a package by its name, also one it downloads first.",
  "poetry": "“{prefix}” can run any program (poetry run) and the build code of what it installs.",
  "pipenv": "“{prefix}” can run any program (pipenv run) and the setup code of what it installs.",
  "pipx": "“{prefix}” runs a package by its name (pipx run), also one it downloads first, and the setup code of what it installs.",
  "pdm": "“{prefix}” can run any program (pdm run) and the build code of what it installs.",
  "hatch": "“{prefix}” can run any program (hatch run) and runs what the project's files say, and those can be changed by other commands.",
  "bundle": "“{prefix}” can run any program (bundle exec) and runs what the Gemfile says, and that file can be changed by other commands.",
  "bundler": "“{prefix}” can run any program (bundle exec) and runs what the Gemfile says, and that file can be changed by other commands.",
  "conda": "“{prefix}” can run any program (conda run) and the scripts of the packages it installs.",
  "mamba": "“{prefix}” can run any program (mamba run) and the scripts of the packages it installs.",
  "micromamba": "“{prefix}” can run any program (micromamba run) and the scripts of the packages it installs.",
  "socat": "“{prefix}” can run any program through its addresses (EXEC:, SYSTEM:) and connect it to the network.",
  "gcc": "“{prefix}” can run any program through its options (-wrapper, -B, -fplugin).",
  "clang": "“{prefix}” can run any program through its options (-B, -fplugin, -Xclang -load).",
  "rg": "“{prefix}” can run other programs through its options (--pre).",
  "sort": "“{prefix}” can run other programs through its options (--compress-program).",
  "split": "“{prefix}” can run other programs through its options (--filter).",
  "install": "“{prefix}” can run other programs through its options (--strip-program).",
  "sdiff": "“{prefix}” can run other programs through its options (--diff-program).",
  "wget": "“{prefix}” can run other programs through its options (--use-askpass) and its settings file (.wgetrc).",
  "pandoc": "“{prefix}” can run other programs through its options (--filter, --lua-filter).",
  "cmake": "“{prefix}” can run any program (cmake -E env, cmake -P) and runs what CMakeLists.txt says, and that file can be changed by other commands.",
  "ctest": "“{prefix}” can run any program (ctest -S) and runs the tests the build set up, and those can be changed by other commands.",
  "google-chrome": "“{prefix}” can run other programs through its options (--renderer-cmd-prefix, --utility-cmd-prefix).",
  "composer": "“{prefix}” runs what composer.json says, and that file can be changed by other commands.",
  "rake": "“{prefix}” runs what the Rakefile says, and that file can be changed by other commands. It can also run any Ruby code it is given (-e).",
  "erb": "“{prefix}” runs the Ruby code of the templates it is given, and those can be changed by other commands.",
  "prove": "“{prefix}” runs the test files it is given, and those can be changed by other commands.",
  "pydoc": "“{prefix}” runs the Python files it is given (pydoc ./x.py), and those can be changed by other commands.",
  "uvicorn": "“{prefix}” runs the Python app it is given, and its code can be changed by other commands.",
};
export const ALIASES = {
  "cc": "gcc", "c++": "gcc", "g++": "gcc", "cpp": "gcc", "gfortran": "gcc", "clang++": "clang", "clang-cpp": "clang",
  "diff3": "sdiff", "chromium": "google-chrome", "chromium-browser": "google-chrome",
  "google-chrome-stable": "google-chrome", "mawk": "awk", "nawk": "awk", "original-awk": "awk", "ex": "vim",
  "view": "vim", "rview": "vim", "vimdiff": "vim", "vim.basic": "vim", "vim.tiny": "vim", "vim.nox": "vim",
  "vim.gtk3": "vim", "rvim": "vim", "gvim": "vim", "nvim": "vim", "editor": "vim", "sensible-editor": "vim",
  "gmake": "make", "bmake": "make", "yarnpkg": "yarn", "py.test": "pytest",
};
export const ALONE = [
  "ls", "cat", "head", "tail", "wc", "du", "df", "pwd", "echo", "printf", "date", "uname", "whoami", "id", "groups",
  "hostname", "uptime", "free", "nproc", "stat", "basename", "dirname", "realpath", "readlink", "cut", "tr", "nl",
  "tac", "rev", "fold", "paste", "join", "comm", "od", "base64", "cmp", "md5sum", "sha1sum", "sha224sum",
  "sha256sum", "sha384sum", "sha512sum", "b2sum", "cksum", "grep", "true", "false", "sleep", "ps", "printenv",
  "locale", "tty", "lscpu", "lsblk",
];

/* ---- plain words ---- */
// The words of a command when it is one line of plain words, else null: split at spaces and tabs, each made of letters,
// digits and _ . / : = @ % + , - only, or a single-quoted word without a quote, space, tab or a sign the shell or the
// program that reads it acts on (PROTOCOL.md plain(), for bash). Anything else, a letter outside ASCII or a no-break
// space too, matches no prefix: the command is asked about.
export function plainWords(text) {
  if (typeof text !== 'string' || /[\r\n]/.test(text)) return null;
  const words = text.split(/[ \t]+/).filter(Boolean);
  if (!words.length) return null;
  return words.every(w => /^[A-Za-z0-9_./:=@%+,-]+$/.test(w) || /^'[!"#%*+,\-./0-9:=?@A-Z[\]^_a-z~]*'$/.test(w)) ? words : null;
}
// The words of a prefix as they are kept: plain words without quotes, one space between them. null: no such words.
const prefixWords = p => { const w = typeof p === 'string' ? plainWords(p.trim()) : null; return w && w.every(x => !x.startsWith("'")) ? w : null; };

/* ---- the closed rule ---- */
// A program as the closed rule reads its name: without its folder, in lower case, without dots at its end and without
// .exe .cmd .bat .com .ps1; then also without a version, a build of it or an architecture before or after it
// (python3.12, bash-static, valgrind.bin, x86_64-linux-gnu-gdb), one part after another.
const undotted = p => p.replace(/\.+$/, '') || p;
function nameOf(word) {
  const w = word.replace(/\/+$/, '') || word, p = w.split('/').pop();
  if (/^\.*$/.test(p) && p !== word) return '';
  return undotted(undotted(p.toLowerCase()).replace(/\.(exe|cmd|bat|com|ps1)$/, ''));
}
const ARCH = '(x86_64|amd64|i[3-7]86|aarch64|arm[a-z0-9]*|mips[a-z0-9]*|powerpc[a-z0-9]*|ppc[a-z0-9]*|riscv32|riscv64|s390x?|sparc[a-z0-9]*|loongarch32|loongarch64|alpha|hppa|ia64|m68k)';
const OS = '(pc|unknown|linux|gnu[a-z0-9]*|musl[a-z0-9]*|none|eabi[a-z0-9]*|elf|w64|mingw32|apple|darwin[0-9.]*|android[a-z0-9]*|redhat|suse|alpine|freebsd[0-9.]*|netbsd[0-9.]*|openbsd[0-9.]*)';
const NAME_PARTS = [new RegExp('^' + ARCH + '(-' + OS + ')+-'), new RegExp('-' + ARCH + '(-' + OS + ')*$'), /(-static|\.static|\.bin|\.real|-dbg)$/, /[-.]?[0-9]+(\.[0-9]+)*$/];
function bareNames(name) {
  const out = [name];
  for (let i = 0; i < out.length; i++) for (const re of NAME_PARTS) { const n = out[i].replace(re, ''); if (n && !out.includes(n)) out.push(n); }
  return out;
}
const STARTER = new Set(STARTERS), PATTERNS = REFUSE_PATTERNS.map(s => new RegExp(s));
const startsOthers = word => { const n = nameOf(word), names = n ? bareNames(n) : []; return names.some(x => STARTER.has(x)) || PATTERNS.some(re => names.some(x => re.test(x))); };
// The program under WARN a word names (git, GIT, pip3, cc as gcc), or ''.
function warnOf(word) {
  const n = nameOf(word);
  for (let k of n ? bareNames(n) : []) { if (Object.hasOwn(ALIASES, k)) k = ALIASES[k]; if (Object.hasOwn(WARN, k)) return k; }
  return '';
}
const quote = p => `“${p.length > 80 ? p.slice(0, 80) + '…' : p}”`;
// Why a prefix cannot be listed, or '' when it can. Its first word is read alone, never what a program does with the
// words after it: it has to name the program itself, which a command that starts with the prefix then runs.
export function prefixRefusal(prefix) {
  const p = typeof prefix === 'string' ? prefix.trim() : '';
  if (!p) return 'Write the first words of the commands, such as “npm test”.';
  const words = plainWords(p);
  if (!words || words.some(w => w.startsWith("'"))) return `${quote(p)} is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes.`;
  if (p.length > 200 || words.length > 8) return 'A command prefix can have at most 8 words and 200 characters.';
  const [w] = words;
  if (w.includes('=')) return `${quote(p)} sets a variable for the program after it, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, without what comes before it.`;
  if (startsOthers(w)) return `${quote(p)} starts with ${w}, which can start any program. List the program itself, not what starts it.`;
  // Sleutel's own helper job (sandbox/job) starts the command it is given, in a login shell of the sandbox: kept, it would
  // let any program through, and what an earlier command planted in the profile. Its other words read or end a job.
  if (nameOf(w) === 'job' && !['wait', 'log', 'stop'].includes(words[1])) return `${quote(p)} starts with job, which can start any program in the sandbox. Only job wait, job log and job stop can be listed.`;
  // A file named by its folder is one that other commands can change (the device clients take it for 24 hours after a
  // check of that file, which the page cannot make in a sandbox).
  if (w.includes('/')) return `${quote(p)} runs the file ${w}, which other commands can change, so it cannot be listed. Sleutel asks before each command that starts with it.`;
  return '';
}

/* ---- how long a prefix holds (owner decision a) ---- */
// A program under ALONE, by its name exactly, holds until it is taken out of the list; any other (one under WARN, or
// one Sleutel does not know, which may run other programs through its words or files) for 24 hours, as a device's
// grant does. Such a prefix is kept with its end: { prefix, until }.
export const DAY = 24 * 3600e3;
export const ALLOW_MAX = 50;                // prefixes an environment can keep: a list to read, not a second shell
const SKEW = 10 * 60e3;                     // another device's clock may be a few minutes ahead
export function lastsUntilRemoved(prefix) { const w = prefixWords(prefix); return !!w && ALONE.includes(w[0]) && !warnOf(w[0]); }
// The entry a prefix is kept as when it is allowed at now.
export function keptFor(prefix, now) {
  const p = (prefixWords(prefix) || []).join(' ');
  return lastsUntilRemoved(p) ? p : { prefix: p, until: now + DAY };
}
// The entries of a list that hold at now, as { prefix, until } (until 0: until taken out), each prefix once with its
// longest end. A list is read as data, as another device, an older page or a file may have written it: what is no
// entry, a prefix refused today, one that ended, one whose end is further than a day away and one that needs an end
// and has none hold nothing.
export function heldIn(list, now) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const raw = typeof x === 'string' ? x : x && typeof x === 'object' && typeof x.prefix === 'string' ? x.prefix : null;
    const w = raw === null ? null : prefixWords(raw), p = w ? w.join(' ') : '';
    if (!p || prefixRefusal(p)) continue;
    const until = typeof x === 'string' ? (lastsUntilRemoved(p) ? 0 : -1) : Number.isFinite(x.until) && x.until > now && x.until - now <= DAY + SKEW ? x.until : -1;
    if (until < 0) continue;
    const had = out.find(e => e.prefix === p);
    if (!had) out.push({ prefix: p, until });
    else if (had.until && (!until || until > had.until)) had.until = until;
  }
  return out;
}
// The entries as a list keeps them: a prefix that holds until taken out as its words, any other with its end.
export const keptAs = entries => entries.map(e => (e.until ? { prefix: e.prefix, until: e.until } : e.prefix));

/* ---- a command and the list ---- */
// Whether a command starts with exactly the words of a prefix (its first words are those words), in plain words.
export function startsWithPrefix(prefix, command) {
  const pw = prefixWords(prefix), words = plainWords(command);
  return !!pw && !!words && words.length >= pw.length && pw.every((x, i) => words[i] === x);
}
// The entry of the list that allows a command at now ({ prefix, until }), or null: the first that holds and whose words
// are exactly the first words of the command. allowedBy gives its prefix, or ''.
export const allowing = (list, command, now = Date.now()) => heldIn(list, now).find(e => startsWithPrefix(e.prefix, command)) || null;
export const allowedBy = (list, command, now = Date.now()) => (allowing(list, command, now) || { prefix: '' }).prefix;

/* ---- what the question offers and says ---- */
// The prefix Always allow… offers for a command: its program, and its first word too when that is a word of small
// letters (npm test, go test, git status), so that the person keeps what they read. '' when the command is no plain
// words or its program cannot be listed.
export function proposedPrefix(command) {
  const words = plainWords(command);
  if (!words) return '';
  const two = words.length > 1 && /^[a-z][a-z0-9-]*$/.test(words[1]) ? `${words[0]} ${words[1]}` : '';
  // A program only some of whose second words can be kept (job: wait, log and stop) is offered by those two words.
  if (prefixRefusal(words[0])) return two && !prefixRefusal(two) ? two : '';
  return two || words[0];
}
// What a program can do besides what its words say: the text of WARN for it, one for a program Sleutel does not know,
// and '' for one under ALONE (or a prefix that is no plain words, whose refusal says enough).
export function warnText(prefix) {
  const w = prefixWords(prefix);
  if (!w) return '';
  const p = w.join(' '), k = warnOf(w[0]);
  if (k) return WARN[k].split('{prefix}').join(p);
  return ALONE.includes(w[0]) ? '' : `${quote(p)} starts ${w[0]}, and Sleutel does not know whether ${w[0]} can run other programs through its words or files.`;
}
