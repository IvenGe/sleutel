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

func programOf(word, shell string) string {
	p := word[strings.LastIndexAny(word, `/\`)+1:]
	if windows(shell) {
		p = windowsExt.ReplaceAllString(strings.ToLower(p), "")
	}
	if bare := version.ReplaceAllString(p, ""); bare != "" {
		return bare
	}
	return p
}

// A Verdict is what the Terms page says to a prefix of Run commands: ok, warn (with its text), refuse (with its
// text) or bad (not plain words).
type Verdict struct {
	Verdict string
	Text    string
}

var runsAnything = protocol.RunsAnything()

// runsAny says whether a program is on the refuse list of runs-anything.json: it runs whatever it is given.
func runsAny(prog, shell string) bool {
	return slices.ContainsFunc(runsAnything.Refuse[family(shell)], func(p string) bool {
		if windows(shell) {
			p = strings.ToLower(p)
		}
		return p == prog
	})
}

// LongPrefix says whether a standing grant with this prefix may last 30 days: its verdict is ok, and its program is
// not one that runs what it is given (xterm -e make runs make, which can run anything).
func LongPrefix(prefix, shell string) bool {
	if VerdictOf(prefix, shell).Verdict != "ok" {
		return false
	}
	words := PlainPrefix(prefix, shell)
	return !runsAny(programOf(words[0], shell), shell)
}

// VerdictOf says what the Terms page says to a prefix (PROTOCOL.md, Prefixes; runs-anything.json). A program that runs
// what it is given takes the verdict of what it runs: every later word that names something is read as a prefix of
// its own from there ("env sh" is as wide as "sh", "nice make" warns as "make" does), every such word, since an option
// can take a word of its own (sudo -u alice bash), and with no such word the program runs whatever it is given.
func VerdictOf(prefix, shell string) Verdict {
	words := PlainPrefix(prefix, shell)
	if words == nil {
		return Verdict{Verdict: "bad", Text: "“" + prefix + "” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes."}
	}
	names := func(w string) bool {
		return !(strings.HasPrefix(w, "-") || (windows(shell) && strings.HasPrefix(w, "/")) || strings.Contains(w, "=") || number.MatchString(w))
	}
	// The verdict of words[i:] for each i, from the last word back: what it says, and at which word the program it
	// says it of stands (a refusal names the words before that program in its example).
	type said struct {
		verdict string
		at      int
	}
	of := make([]said, len(words))
	for i := len(words) - 1; i >= 0; i-- {
		prog := programOf(words[i], shell)
		if !runsAny(prog, shell) {
			if _, ok := runsAnything.Warn[prog]; ok {
				of[i] = said{"warn", i}
			} else {
				of[i] = said{"ok", i}
			}
			continue
		}
		of[i] = said{"refuse", i}
		named := false
		for j := i + 1; j < len(words); j++ {
			if !names(words[j]) {
				continue
			}
			if !named || of[j].verdict == "refuse" || (of[j].verdict == "warn" && of[i].verdict == "ok") {
				of[i] = of[j]
			}
			named = true
			if of[i].verdict == "refuse" {
				break
			}
		}
	}
	at := of[0].at
	prog := programOf(words[at], shell)
	switch of[0].verdict {
	case "refuse":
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
