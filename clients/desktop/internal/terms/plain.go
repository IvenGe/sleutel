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

// VerdictOf says what the Terms page says to a prefix (PROTOCOL.md, Prefixes; runs-anything.json).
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

func VerdictOf(prefix, shell string) Verdict {
	words := PlainPrefix(prefix, shell)
	if words == nil {
		return Verdict{Verdict: "bad", Text: "“" + prefix + "” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes."}
	}
	prog := programOf(words[0], shell)
	names := func(w string) bool {
		return !(strings.HasPrefix(w, "-") || (windows(shell) && strings.HasPrefix(w, "/")) || strings.Contains(w, "=") || number.MatchString(w))
	}
	if runsAny(prog, shell) && !slices.ContainsFunc(words[1:], names) {
		example := runsAnything.Examples[prog]
		if example == "" {
			example = runsAnything.Examples["default"]
		}
		return Verdict{Verdict: "refuse", Text: strings.NewReplacer("{prefix}", prefix, "{example}", example).Replace(runsAnything.Texts["refuse"])}
	}
	if text, ok := runsAnything.Warn[prog]; ok {
		return Verdict{Verdict: "warn", Text: strings.ReplaceAll(text, "{prefix}", prefix)}
	}
	return Verdict{Verdict: "ok"}
}
