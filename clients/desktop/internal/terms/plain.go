package terms

import (
	"regexp"
	"slices"
	"strings"

	"sleutel/client/internal/protocol"
)

// Shells as the shared rules name them: bash, sh, zsh, fish (the posix family), powershell, cmd.
func family(shell string) string {
	switch shell {
	case "powershell", "cmd":
		return shell
	}
	return "posix"
}

func windows(shell string) bool { return shell == "powershell" || shell == "cmd" }

var (
	barePosix   = regexp.MustCompile(`^[A-Za-z0-9_./:=@%+,-]+$`)
	bareWindows = regexp.MustCompile(`^[A-Za-z0-9_./:=+,-]+$`)
	// A quoted word is literal text, never syntax for the program that reads it: no ; | & < > ( ) { } $ \ or backtick.
	quoted     = regexp.MustCompile("^'[!\"#%*+,\\-./0-9:=?@A-Z\\[\\]^_a-z~]*'$")
	version    = regexp.MustCompile(`[0-9]+(?:\.[0-9]+)*$`)
	windowsExt = regexp.MustCompile(`\.(exe|cmd|bat|com|ps1)$`)
	number     = regexp.MustCompile(`^[0-9]+(?:\.[0-9]+)?[smhd]?$`)
	// A word that sets a variable for the command after it, as bash, sh, zsh and fish read the start of a command.
	assignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*\+?=`)
	// The niceness as nice reads it among its options: -10, --10, -+10.
	niceness = regexp.MustCompile(`^-[-+]?[0-9]+$`)
)

// Plain gives the words of a command as its shell's strict reader takes them, or nil when the command is anything but
// plain words (PROTOCOL.md, Prefixes): one line, words apart by spaces or tabs, each word letters, digits and
// _ . / : = @ % + , - (no @ or % in PowerShell and cmd; in zsh no word that starts with =), or in bash, sh, zsh and
// PowerShell a single-quoted string without a quote, space, tab, ; | & < > ( ) { } $ \ or backtick inside.
func Plain(command, shell string) []string {
	if strings.ContainsAny(command, "\r\n") {
		return nil
	}
	words := strings.FieldsFunc(command, func(r rune) bool { return r == ' ' || r == '\t' })
	if len(words) == 0 {
		return nil
	}
	bare := barePosix
	if windows(shell) {
		bare = bareWindows
	}
	for _, w := range words {
		if bare.MatchString(w) {
			if shell == "zsh" && strings.HasPrefix(w, "=") {
				return nil
			}
			continue
		}
		if (shell == "bash" || shell == "sh" || shell == "zsh" || shell == "powershell") && quoted.MatchString(w) {
			continue
		}
		return nil
	}
	return words
}

// PlainPrefix gives the words of a prefix: plain words, and no quotes.
func PlainPrefix(prefix, shell string) []string {
	w := Plain(prefix, shell)
	for _, x := range w {
		if strings.HasPrefix(x, "'") {
			return nil
		}
	}
	return w
}

// Matches says whether a command's first words are exactly the prefix's words, under the strict reader. A command that
// does not match is not refused: it is asked about.
func Matches(prefix, command, shell string) bool {
	p, c := PlainPrefix(prefix, shell), Plain(command, shell)
	return p != nil && c != nil && len(c) >= len(p) && slices.Equal(c[:len(p)], p)
}

// programOf is the program a word names: without its folder (in PowerShell and cmd in lower case and without .exe and
// the like), and without a version at its end, unless the name with its digits is itself on the refuse list (rundll32).
func programOf(word, shell string) string {
	p := word[strings.LastIndexAny(word, `/\`)+1:]
	if windows(shell) {
		p = windowsExt.ReplaceAllString(strings.ToLower(p), "")
	}
	if runsAny(p, shell) {
		return p
	}
	if bare := version.ReplaceAllString(p, ""); bare != "" {
		return bare
	}
	return p
}

// assigns says whether a shell of the posix family reads a word at the start of a command as setting a variable
// (LC_ALL=C make): the program it runs is then the word after it.
func assigns(word, shell string) bool {
	return family(shell) == "posix" && assignment.MatchString(word)
}

// A Verdict is what the Terms page says to a prefix of Run commands: ok, warn (with its text), refuse (with its
// text) or bad (not plain words).
type Verdict struct {
	Verdict string
	Text    string
}

var runsAnything = protocol.RunsAnything()

// refusePatterns are the patterns of runs-anything.json's refusePatterns per shell family, compiled once: a program
// whose name matches one runs whatever it is given (the dynamic loader, ld-linux-x86-64.so.2).
var refusePatterns = func() map[string][]*regexp.Regexp {
	out := map[string][]*regexp.Regexp{}
	for f, list := range runsAnything.RefusePatterns {
		for _, re := range list {
			out[f] = append(out[f], regexp.MustCompile(re))
		}
	}
	return out
}()

// runsAny says whether a program is on the refuse list of runs-anything.json, or its name matches one of the list's
// patterns: it runs whatever it is given.
func runsAny(prog, shell string) bool {
	return slices.ContainsFunc(runsAnything.Refuse[family(shell)], func(p string) bool {
		if windows(shell) {
			p = strings.ToLower(p)
		}
		return p == prog
	}) || slices.ContainsFunc(refusePatterns[family(shell)], func(re *regexp.Regexp) bool { return re.MatchString(prog) })
}

// entryOf is how the words after a program of the refuse list are read (runs-anything.json, wrappers); in PowerShell and
// cmd its name is read in lower case. A program with no entry is refused whatever follows it.
func entryOf(prog, shell string) (protocol.Wrapper, bool) {
	for k, e := range runsAnything.Wrappers {
		if k == prog || (windows(shell) && strings.ToLower(k) == prog) {
			return e, true
		}
	}
	return protocol.Wrapper{}, false
}

// A reading is where the program that a program of the refuse list runs stands: the word at, or, when rest is set,
// the rest of the word at, written together with an option under Runs (env -Smake).
type reading struct {
	at   int
	rest string
}

// ambiguous is what longOption says of a shortened long option that more than one long option starts with.
const ambiguous = "ambiguous"

// longOption is the long option of an entry that a word --name stands for: the option itself, or, under Clusters "getopt",
// the only long option of the entry that starts with it, as getopt_long takes an abbreviation (--s and --split are
// --split-string of env); "" for none, and ambiguous for more than one, which getopt_long refuses.
func longOption(e protocol.Wrapper, name string) string {
	if len(name) <= 2 || !strings.HasPrefix(name, "--") {
		return ""
	}
	var all []string
	for _, x := range slices.Concat(e.Runs, e.Values, e.Flags) {
		if strings.HasPrefix(x, "--") {
			all = append(all, x)
		}
	}
	if slices.Contains(all, name) {
		return name
	}
	if e.Clusters != "getopt" {
		return ""
	}
	found := ""
	for _, x := range all {
		if strings.HasPrefix(x, name) && x != found {
			if found != "" {
				return ambiguous
			}
			found = x
		}
	}
	return found
}

// programsOf gives where the program that words[from] runs can stand, by its entry: the place it has in each reading of
// the words, and missing when in some reading nothing stands there (PROTOCOL.md, Prefixes). It writes only the text of a
// refusal: whether the Terms page takes a prefix never depends on it (closedRule). An option under Runs is followed by
// what it runs, or runs its value when it is written with one (env -Smake, and before the operands a long option, env
// --split-string=make, also shortened as getopt_long takes it, env --s=make; a value that names nothing, as in env
// -S-i, does not say what it runs, and a short option written with = takes =VALUE, which names nothing: env -S=ls); one
// under Values takes the next word (also when it is under Flags too), one under Flags or holding = does not; any other
// may take the next word or not, and both readings count.
// Under Clusters a word of short options run together is read letter by letter (shortOptions), and under Numbers -10
// is an option without a value. -- ends the options (unless the program permutes), then come the operands, and the
// first word after them that names something is the program. A word that holds = is the program too (nice ./a=b/sh
// runs that shell), unless the program sets a variable with it (env, sudo: Assigns) or gives what follows to a shell,
// which does so with NAME=value (eval, watch: Evaluates); in PowerShell and cmd such a word is passed over. A program
// that permutes takes its options anywhere on the line: only a word after an option under Runs is what it runs.
func programsOf(words []string, from int, shell string, e protocol.Wrapper, names func(string) bool) (at []reading, missing bool) {
	low := func(w string) string {
		if windows(shell) {
			return strings.ToLower(w)
		}
		return w
	}
	has := func(list []string, w string) bool {
		return slices.ContainsFunc(list, func(x string) bool { return low(x) == low(w) })
	}
	option := func(w string) bool {
		return strings.HasPrefix(w, "-") || strings.HasPrefix(w, "+") || (windows(shell) && strings.HasPrefix(w, "/"))
	}
	type state struct {
		pos, need int
		ended     bool
	}
	seen, found := map[state]bool{}, map[reading]bool{}
	// runsValue is what an option under Runs runs when its value is written with it (env -Smake, env
	// --split-string=make): the value, when it names something. One that names nothing is read again by the program as
	// words of its own (env -S-i is env -i, env -S-Ssh is env -S sh) or holds no program at all: what it runs is not
	// plain from its words.
	runsValue := func(pos int, value string) {
		if value != "" && names(value) {
			found[reading{pos, value}] = true
		} else {
			missing = true
		}
	}
	var walk func(pos, need int, ended bool)
	// shortOptions reads words[pos], short options run together (-oL, -iu, -lc, and in the shells +oo), letter by letter,
	// each letter as its option with a - in front: a shell reads a letter alike with either sign (bash +c make runs
	// make). A letter under Flags is followed by the next letter; one under Runs by what it runs: the rest of the word
	// (getopt) or the next word. One under Values takes a value: getopt's way the rest of the word or, when it is the last
	// letter, the next word; the shells' way the next word, one for each such letter, and the letters after it are read
	// on (bash -oe pipefail X runs X). A letter the entry does not know may be a flag, and the letters after it are read
	// on, or take a value as one under Values does; every reading counts (bash -Doo pipefail errexit, -D being on no
	// list, runs what follows errexit or the word after it). The words after this one start at lo, or in the shells at
	// any place from lo to hi, one further for each letter the entry does not know.
	shortOptions := func(pos, need int) {
		w, lo, hi := words[pos], pos+1, pos+1
		for k := 1; k < len(w); k++ {
			o, rest := "-"+w[k:k+1], w[k+1:]
			switch {
			case has(e.Runs, o) && rest != "" && e.Clusters == "getopt":
				runsValue(pos, rest)
				return
			case has(e.Runs, o):
				for next := lo; next <= hi; next++ {
					if next < len(words) && names(words[next]) {
						found[reading{at: next}] = true
					} else {
						missing = true
					}
				}
				return
			case has(e.Values, o) && e.Clusters == "getopt":
				if rest == "" {
					lo++
				}
				walk(lo, need, false)
				return
			case has(e.Values, o):
				lo, hi = lo+1, hi+1
			case has(e.Flags, o):
			case e.Clusters == "getopt": // its value is the rest of the word or the next word; as a flag, the next letter is read
				walk(lo, need, false)
				walk(lo+1, need, false)
			default: // the shells': it takes the next word or none, and the next letter is read either way
				hi++
			}
		}
		for next := lo; next <= hi; next++ {
			walk(next, need, false)
		}
	}
	walk = func(pos, need int, ended bool) {
		s := state{pos, need, ended}
		if seen[s] {
			return
		}
		seen[s] = true
		if pos >= len(words) {
			missing = true
			return
		}
		w := words[pos]
		// A long option, before the operands (flock /tmp/l --command=make runs a program of that name): --name or
		// --name=value, also shortened as getopt_long takes it.
		long, eq, value := "", false, ""
		if !ended && family(shell) == "posix" && strings.HasPrefix(w, "--") && need == e.Operands {
			var name string
			name, value, eq = strings.Cut(w, "=")
			long = longOption(e, name)
		}
		switch {
		case !ended && w == "--" && !e.Permutes:
			walk(pos+1, need, true)
		case !ended && option(w):
			switch {
			case has(e.Runs, w):
				if pos+1 < len(words) && names(words[pos+1]) {
					found[reading{at: pos + 1}] = true
				} else {
					missing = true
				}
			case has(e.Values, w):
				walk(pos+2, need, false)
			case long == ambiguous:
				missing = true // getopt_long refuses an abbreviation that is not clear, and the program runs nothing
			case long != "" && has(e.Runs, long) && eq:
				runsValue(pos, value) // env --split-string=make, env --s=make run make
			case long != "" && has(e.Runs, long):
				if pos+1 < len(words) && names(words[pos+1]) {
					found[reading{at: pos + 1}] = true
				} else {
					missing = true
				}
			case long != "" && has(e.Values, long) && !eq:
				walk(pos+2, need, false)
			case long != "" || strings.Contains(w, "=") || has(e.Flags, w) || (e.Numbers && niceness.MatchString(w)):
				walk(pos+1, need, false)
			case e.Clusters != "" && family(shell) == "posix" && len(w) > 1 && w[1] != '-' && (w[0] == '-' || e.Clusters == "shell"):
				shortOptions(pos, need) // -oL, -lc; in the shells also +oo
			default: // an option the entry does not know may take the next word or not
				walk(pos+1, need, false)
				walk(pos+2, need, false)
			}
		case e.Permutes:
			walk(pos+1, need, ended)
		case need > 0:
			walk(pos+1, need-1, ended)
		case strings.Contains(w, "=") && (windows(shell) || e.Assigns || (e.Evaluates && assigns(w, shell))):
			walk(pos+1, need, ended) // a variable it sets
		case strings.Contains(w, "="):
			found[reading{at: pos}] = true // a program whose name holds =
		case !names(w):
			walk(pos+1, need, ended)
		default:
			found[reading{at: pos}] = true
		}
	}
	walk(from+1, e.Operands, false)
	for r := range found {
		at = append(at, r)
	}
	slices.SortFunc(at, func(a, b reading) int {
		if a.at != b.at {
			return a.at - b.at
		}
		return strings.Compare(a.rest, b.rest)
	})
	return at, missing
}

// LongPrefix says whether a standing grant with this prefix may last 30 days: its verdict is ok (a prefix under warn, as
// make or git, can become any command, and one that does not name the program itself is no grant at all).
func LongPrefix(prefix, shell string) bool { return VerdictOf(prefix, shell).Verdict == "ok" }

// undotted is a name without the dots at its end, which Windows passes over (cmd. is cmd); a name of dots only (., the
// shells' source) stays as it is.
func undotted(p string) string {
	if q := strings.TrimRight(p, "."); q != "" {
		return q
	}
	return p
}

// nameCandidates are the names a word gives its program, as the closed rule reads them: without its folder, in lower case
// (Windows and a Mac's disk ignore case), without dots at its end and without an extension Windows runs (.exe, .cmd,
// .bat, .com, .ps1). In PowerShell the name is the last part of the word after / \ and :. In cmd it is what cmd reads as
// the program, the text before the first / or , (cmd/c is cmd /c), after a drive's : (C:cmd is cmd in a folder of C:),
// and the last part of the word as well; a folder between them never names the program (C:/Program-Files/Git/cmd/git.exe
// is git). A part of dots only names nothing, unless it is the whole word (., the shells' source).
func nameCandidates(word, shell string) []string {
	w := strings.TrimRight(word, `/\`)
	if w == "" {
		w = word
	}
	last := func(x, seps string) string { return x[strings.LastIndexAny(x, seps)+1:] }
	var parts []string
	switch shell {
	case "cmd":
		first := w
		if i := strings.IndexAny(first, "/,"); i >= 0 {
			first = first[:i]
		}
		if len(first) >= 2 && first[1] == ':' {
			first = first[2:]
		}
		parts = []string{last(first, `\`), last(w, `/\:`)}
	case "powershell":
		parts = []string{last(w, `/\:`)}
	default:
		parts = []string{last(w, `/\`)}
	}
	var out []string
	for _, p := range parts {
		if strings.Trim(p, ".") == "" && p != word {
			continue
		}
		if p = undotted(windowsExt.ReplaceAllString(undotted(strings.ToLower(p)), "")); p != "" && !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	return out
}

// The parts of a name that do not change which program it is: a version (python3.12, lldb-18, gcc-13), a build of it
// (bash-static, valgrind.bin, perl.real, python3-dbg) and the architecture a toolchain names it with, before it
// (x86_64-linux-gnu-gcc, arm-none-eabi-gdb) or after it (perl5.38-x86_64-linux-gnu).
var (
	archPart  = `(x86_64|amd64|i[3-7]86|aarch64|arm[a-z0-9]*|mips[a-z0-9]*|powerpc[a-z0-9]*|ppc[a-z0-9]*|riscv32|riscv64|s390x?|sparc[a-z0-9]*|loongarch32|loongarch64|alpha|hppa|ia64|m68k)`
	osPart    = `(pc|unknown|linux|gnu[a-z0-9]*|musl[a-z0-9]*|none|eabi[a-z0-9]*|elf|w64|mingw32|apple|darwin[0-9.]*|android[a-z0-9]*|redhat|suse|alpine|freebsd[0-9.]*|netbsd[0-9.]*|openbsd[0-9.]*)`
	nameParts = []*regexp.Regexp{
		regexp.MustCompile(`^` + archPart + `(-` + osPart + `)+-`),
		regexp.MustCompile(`-` + archPart + `(-` + osPart + `)*$`),
		regexp.MustCompile(`(-static|\.static|\.bin|\.real|-dbg)$`),
		regexp.MustCompile(`[-.]?[0-9]+(\.[0-9]+)*$`),
	}
)

// bareNames are a name and the names it gives without the parts of nameParts, one part after another (python3.12-dbg:
// python3.12, python).
func bareNames(name string) []string {
	out := []string{name}
	for i := 0; i < len(out); i++ {
		for _, re := range nameParts {
			if n := re.ReplaceAllString(out[i], ""); n != "" && !slices.Contains(out, n) {
				out = append(out, n)
			}
		}
	}
	return out
}

// isStarter says whether a program starts what it is given: it is on a refuse list of runs-anything.json (of any shell:
// PowerShell runs on Linux, bash in WSL runs cmd.exe), it has an entry under wrappers, or its name matches a pattern of
// refusePatterns (the dynamic loader); by its name or one of its bareNames (python3.12, lldb-18, bash-static).
func isStarter(name string) bool {
	names := bareNames(name)
	on := func(p string) bool { return slices.Contains(names, strings.ToLower(p)) }
	for _, list := range runsAnything.Refuse {
		if slices.ContainsFunc(list, on) {
			return true
		}
	}
	for k := range runsAnything.Wrappers {
		if on(k) {
			return true
		}
	}
	for _, list := range refusePatterns {
		if slices.ContainsFunc(list, func(re *regexp.Regexp) bool { return slices.ContainsFunc(names, re.MatchString) }) {
			return true
		}
	}
	return false
}

// startsOthers says whether a word names a program that starts what it is given, by any name it gives it.
func startsOthers(word, shell string) bool {
	return slices.ContainsFunc(nameCandidates(word, shell), isStarter)
}

// The closed rule (PROTOCOL.md, Prefixes): what the Terms page says to a prefix reads its first word alone. It must name
// the program itself: a word that holds = sets a variable for the program after it (assigns: PATH, LD_PRELOAD or
// BASH_ENV can make any program run anything), and a program that starts what it is given (starts) would allow any
// command. "" when the first word is the program itself.
func closedRule(words []string, shell string) string {
	switch {
	case strings.Contains(words[0], "="):
		return "assigns"
	case startsOthers(words[0], shell):
		return "starts"
	}
	return ""
}

// Grantable says whether the Terms page takes a prefix, and so whether a standing grant with it allows anything: plain
// words whose first one names the program itself. It reads no word past the first.
func Grantable(prefix, shell string) bool {
	words := PlainPrefix(prefix, shell)
	return words != nil && closedRule(words, shell) == ""
}

// warnOf is the program under warn of runs-anything.json that a word names, read as the closed rule reads names (git, GIT,
// /usr/bin/git, pip3, x86_64-linux-gnu-gcc), also by another name of it (aliases: mawk is awk, vimdiff is vim), or "".
func warnOf(word, shell string) string {
	for _, n := range nameCandidates(word, shell) {
		for _, k := range bareNames(n) {
			if a, ok := runsAnything.Aliases[k]; ok {
				k = a
			}
			if _, ok := runsAnything.Warn[k]; ok {
				return k
			}
		}
	}
	return ""
}

// hasFolder says whether a word names its program by a folder (./build.sh, /usr/bin/ls; in PowerShell and cmd also C:x).
func hasFolder(word, shell string) bool {
	if windows(shell) {
		return strings.ContainsAny(word, `/\:`)
	}
	return strings.Contains(word, "/")
}

// alone says whether a word, without a folder, is a program under alone of runs-anything.json for this shell's family: it
// starts no other program and writes nothing but its output, whatever its words and files. The word must be the name
// exactly, in PowerShell and cmd in any case: LS, ls.exe, ls2, cat.ps1 (a script PowerShell finds in the PATH) and dir.
// are other programs, or the same one by a name that the client does not know for certain to be it.
func alone(word, shell string) bool {
	return !hasFolder(word, shell) && slices.ContainsFunc(runsAnything.Alone[family(shell)], func(p string) bool {
		return p == word || (windows(shell) && strings.EqualFold(p, word))
	})
}

// ownName is the name a word gives a program of this shell's refuse list, for its entry and its example: "" when it is on
// none of this shell's lists, or written with a folder in PowerShell or cmd.
func ownName(word, shell string) string {
	if windows(shell) && strings.ContainsAny(word, `/\:,`) {
		return ""
	}
	names := nameCandidates(word, shell)
	if len(names) == 0 {
		return ""
	}
	for _, n := range bareNames(names[0]) {
		if slices.ContainsFunc(runsAnything.Refuse[family(shell)], func(p string) bool { return strings.ToLower(p) == n }) {
			return n
		}
	}
	return ""
}

// keyed is the key of a map of runs-anything.json that a name stands for, in any case ("" for none, and never default).
func keyed[V any](m map[string]V, name string) string {
	for k := range m {
		if k != "default" && name != "" && strings.ToLower(k) == name {
			return k
		}
	}
	return ""
}

func ownEntry(word, shell string) (protocol.Wrapper, bool) {
	k := keyed(runsAnything.Wrappers, ownName(word, shell))
	return runsAnything.Wrappers[k], k != ""
}

// itself reads the program a prefix runs past what starts it (the strict reader, for the text only), when its words say it
// for certain: where it stands, and the rest of that word when it is written together with an option under Runs (env
// -Smake). The words at the start that hold = are passed over; a program that starts others is read by its entry, and the
// reading is certain when it is the only one and something stands there. When the words do not say it for certain, ok is
// false and stuck is where the last program that starts others stands that was read for certain (-1 for none). A program
// with no entry in this shell, one with subcommands where no program of the lists stands, and a program whose name holds
// = (nice FOO=1 runs a program of that name, which could not be listed) do not say it for certain.
func itself(words []string, shell string) (at int, rest string, stuck int, ok bool) {
	names := func(w string) bool {
		return !(strings.HasPrefix(w, "-") || (windows(shell) && strings.HasPrefix(w, "/")) || strings.Contains(w, "=") || number.MatchString(w))
	}
	stuck = -1
	for at < len(words) && strings.Contains(words[at], "=") {
		at++
	}
	for at < len(words) {
		if !startsOthers(words[at], shell) {
			return at, "", stuck, !strings.Contains(words[at], "=")
		}
		stuck = at
		e, has := ownEntry(words[at], shell)
		if !has {
			break
		}
		readings, missing := programsOf(words, at, shell, e, names)
		if missing || len(readings) != 1 {
			break
		}
		r := readings[0]
		if r.rest != "" {
			if startsOthers(r.rest, shell) {
				break
			}
			return r.at, r.rest, stuck, true
		}
		if e.Subcommands && !startsOthers(words[r.at], shell) && warnOf(words[r.at], shell) == "" {
			break
		}
		at = r.at
	}
	return 0, "", stuck, false
}

// script is a file name that shells and interpreters run as a script (build.sh, manage.py, server.js).
var script = regexp.MustCompile(`(?i)\.(sh|bash|zsh|ksh|csh|tcsh|fish|py|pyw|pl|pm|rb|js|mjs|cjs|ts|mts|php|lua|tcl|exp|r|jl|ps1|applescript|scpt)$`)

// instead is what to list: the program with the words after it, or a value written with an option under Runs alone (env
// -Smake: make). A script without a folder (python manage.py check) is named as a file of the working folder
// (./manage.py check), as a program it runs only when it is written so; in cmd, which runs a file of the working folder
// by its name, it stays as it is. asScript says whether that was done.
func instead(words []string, at int, rest, shell string) (what string, asScript bool) {
	if rest != "" {
		return rest, false
	}
	what = strings.Join(words[at:], " ")
	if shell != "cmd" && !hasFolder(words[at], shell) && script.MatchString(words[at]) {
		return "./" + what, true
	}
	return what, false
}

// exampleInstead is what to list when a prefix's words do not say it: the program that the example of the program it
// stuck at runs (nice make test: make test), or that of the default example.
func exampleInstead(word, shell string) string {
	for _, ex := range []string{runsAnything.Examples[keyed(runsAnything.Examples, ownName(word, shell))], runsAnything.Examples["default"]} {
		if w := PlainPrefix(ex, shell); w != nil {
			if at, rest, _, ok := itself(w, shell); ok {
				what, _ := instead(w, at, rest, shell)
				return what
			}
		}
	}
	return runsAnything.Examples["default"]
}

// runsAsAdministrator says whether the risk list flags a prefix as running a program as administrator (sudo, doas,
// pkexec …): whatever the terms say, such a command is asked about, so there is nothing to list instead.
func runsAsAdministrator(prefix, shell string) bool {
	return slices.ContainsFunc(RisksOf(prefix, shell), func(r Risk) bool { return r.ID == "admin" })
}

// VerdictOf says what the Terms page says to a prefix (PROTOCOL.md, Prefixes; runs-anything.json): bad when it is not
// plain words; refuse when its first word does not name the program itself (closedRule), with a text that says what to
// list instead (texts.starts, texts.startsScript and texts.assigns with the program the prefix runs, texts.startsAny and
// texts.assignsAny with an example when its words do not say it, texts.unknown for a program with no entry, texts.admin
// for one that runs as administrator, which the risk list asks about whatever the terms say); ok when its program, named
// without a folder, is under alone (a grant with it may last 30 days); warn otherwise, as its program can run other
// programs or the client does not know whether it can (a grant with it lasts 24 hours at most): the text of its program
// under warn, texts.file or texts.folder for a program named by its folder, texts.other for one the client does not know.
func VerdictOf(prefix, shell string) Verdict {
	words := PlainPrefix(prefix, shell)
	if words == nil {
		return Verdict{Verdict: "bad", Text: "“" + prefix + "” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes."}
	}
	rule := closedRule(words, shell)
	if rule == "" {
		first := words[0]
		program := func(text string, r ...string) Verdict {
			return Verdict{Verdict: "warn", Text: strings.NewReplacer(append([]string{"{prefix}", prefix}, r...)...).Replace(text)}
		}
		switch k := warnOf(first, shell); {
		case k != "":
			return program(runsAnything.Warn[k])
		case alone(first, shell):
			return Verdict{Verdict: "ok"}
		case hasFolder(first, shell):
			if names := nameCandidates(first, shell); len(names) > 0 && alone(names[len(names)-1], shell) {
				name := names[len(names)-1]
				return program(runsAnything.Texts["folder"], "{program}", name, "{instead}", strings.Join(append([]string{name}, words[1:]...), " "))
			}
			return program(runsAnything.Texts["file"], "{word}", first)
		default:
			return program(runsAnything.Texts["other"], "{program}", first)
		}
	}
	if runsAsAdministrator(prefix, shell) {
		return Verdict{Verdict: "refuse", Text: strings.ReplaceAll(runsAnything.Texts["admin"], "{prefix}", prefix)}
	}
	if _, has := ownEntry(words[0], shell); rule == "starts" && !has {
		return Verdict{Verdict: "refuse", Text: strings.ReplaceAll(runsAnything.Texts["unknown"], "{prefix}", prefix)}
	}
	at, rest, stuck, ok := itself(words, shell)
	if ok {
		what, asScript := instead(words, at, rest, shell)
		program := words[at]
		if rest != "" {
			program, _, _ = strings.Cut(rest, " ")
		}
		text := runsAnything.Texts[rule]
		if asScript && rule == "starts" {
			text = runsAnything.Texts["startsScript"]
		}
		r := strings.NewReplacer("{prefix}", prefix, "{instead}", what, "{program}", program, "{before}", strings.Join(words[:at], " "))
		return Verdict{Verdict: "refuse", Text: r.Replace(text)}
	}
	before, word := "", ""
	if stuck >= 0 {
		first := slices.IndexFunc(words, func(w string) bool { return !strings.Contains(w, "=") })
		before, word = strings.Join(words[first:stuck+1], " "), words[stuck]
	}
	r := strings.NewReplacer("{prefix}", prefix, "{instead}", exampleInstead(word, shell), "{before}", before)
	return Verdict{Verdict: "refuse", Text: r.Replace(runsAnything.Texts[rule+"Any"])}
}
