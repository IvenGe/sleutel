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

// programAt is where the program of a prefix stands: after the words that set a variable, or len(words) when the prefix
// is only such words.
func programAt(words []string, shell string) int {
	k := 0
	for k < len(words) && assigns(words[k], shell) {
		k++
	}
	return k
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

// programsOf gives where the program that words[from] runs can stand, by its entry: the place it has in each reading of
// the words, and missing when in some reading nothing stands there (PROTOCOL.md, Prefixes). An option under Runs is
// followed by what it runs, or runs its value when it is written with one (env --split-string=make; a value that names
// nothing, as in env -S-i, does not say what it runs); one under Values takes the next word (also when it is under
// Flags too), one under Flags or holding = does not; any other may take the next word or not, and both readings count.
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
			case strings.Contains(w, "=") && has(e.Runs, w[:strings.Index(w, "=")]):
				runsValue(pos, w[strings.Index(w, "=")+1:]) // env --split-string=make runs make
			case strings.Contains(w, "=") || has(e.Flags, w) || (e.Numbers && niceness.MatchString(w)):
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

// LongPrefix says whether a standing grant with this prefix may last 30 days: its verdict is ok, and its program (after
// the words that set a variable) is not one that runs what it is given (xterm -e make runs make, which can run anything).
func LongPrefix(prefix, shell string) bool {
	if VerdictOf(prefix, shell).Verdict != "ok" {
		return false
	}
	words := PlainPrefix(prefix, shell)
	return !runsAny(programOf(words[programAt(words, shell)], shell), shell)
}

// VerdictOf says what the Terms page says to a prefix (PROTOCOL.md, Prefixes; runs-anything.json). Its program is the
// first word after those that set a variable (LANG=C make is warned of as make is); a prefix of only such words runs
// whatever follows it. A program that runs what it is given takes the verdict of what it runs: the program read where
// its entry puts it (after "flock /tmp/lock" or "sudo -u root" nothing is named yet, so they run whatever they are
// given; a program with no entry always does), and every later word that names something, read as a prefix of its own
// from there ("env sh" is as wide as "sh", "nice make" warns as "make" does); the worst of these counts.
func VerdictOf(prefix, shell string) Verdict {
	words := PlainPrefix(prefix, shell)
	if words == nil {
		return Verdict{Verdict: "bad", Text: "“" + prefix + "” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes."}
	}
	names := func(w string) bool {
		return !(strings.HasPrefix(w, "-") || (windows(shell) && strings.HasPrefix(w, "/")) || strings.Contains(w, "=") || number.MatchString(w))
	}
	// The verdict of words[i:] for each i, from the last word back: what it says, and the program it says it of and
	// where that stands (a refusal names the words before that program in its example).
	type said struct {
		verdict string
		at      int
		prog    string
	}
	plainly := func(prog string, at int) said { // a program of no refuse list
		if _, ok := runsAnything.Warn[prog]; ok {
			return said{"warn", at, prog}
		}
		return said{"ok", at, prog}
	}
	of := make([]said, len(words))
	// A program with subcommands counts only a program of the lists where what it runs would stand: a word there may be
	// a name or a subcommand's own word.
	known := func(p int) bool {
		prog := programOf(words[p], shell)
		_, warn := runsAnything.Warn[prog]
		return warn || runsAny(prog, shell)
	}
	for i := len(words) - 1; i >= 0; i-- {
		prog := programOf(words[i], shell)
		if !runsAny(prog, shell) {
			of[i] = plainly(prog, i)
			continue
		}
		here := said{"refuse", i, prog}
		var runs []said
		if e, ok := entryOf(prog, shell); !ok {
			runs = append(runs, here)
		} else {
			at, missing := programsOf(words, i, shell, e, names)
			for _, r := range at {
				switch p := programOf(r.rest, shell); {
				case r.rest != "" && runsAny(p, shell): // what it runs, written together with the option (env -Ssh)
					runs = append(runs, here)
				case r.rest != "":
					runs = append(runs, plainly(p, r.at))
				case e.Subcommands && !known(r.at):
					runs = append(runs, here)
				default:
					runs = append(runs, of[r.at])
				}
			}
			if missing {
				runs = append(runs, here)
			}
		}
		for j := i + 1; j < len(words); j++ {
			if names(words[j]) {
				runs = append(runs, of[j])
			}
		}
		of[i] = runs[0] // the first that refuses, else the first that warns, else the first
		for _, want := range []string{"warn", "refuse"} {
			if k := slices.IndexFunc(runs, func(r said) bool { return r.verdict == want }); k >= 0 {
				of[i] = runs[k]
			}
		}
	}
	top := said{"refuse", len(words), ""} // only words that set a variable: whatever follows them runs
	if k := programAt(words, shell); k < len(words) {
		top = of[k]
	}
	at, prog := top.at, top.prog
	switch top.verdict {
	case "refuse":
		if _, ok := entryOf(prog, shell); prog != "" && !ok {
			return Verdict{Verdict: "refuse", Text: strings.ReplaceAll(runsAnything.Texts["unknown"], "{prefix}", prefix)}
		}
		example := runsAnything.Examples[prog]
		if example == "" {
			example = runsAnything.Examples["default"]
		}
		example = strings.Join(append(slices.Clone(words[:at]), example), " ")
		return Verdict{Verdict: "refuse", Text: strings.NewReplacer("{prefix}", prefix, "{example}", example).Replace(runsAnything.Texts["refuse"])}
	case "warn":
		return Verdict{Verdict: "warn", Text: strings.ReplaceAll(runsAnything.Warn[prog], "{prefix}", prefix)}
	}
	return Verdict{Verdict: "ok"}
}
