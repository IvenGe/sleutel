package terms

import (
	"strings"
	"testing"
)

// grantFor is what the Terms page says to a standing grant of Run commands with this one prefix, for hours from now.
func grantFor(prefix, shell string, hours int64) error {
	now := int64(1_800_000_000_000)
	f := Defaults()
	f.Settings.Shell = shell
	f.Terms.Commands = Grant{Scope: Allow, Prefixes: []string{prefix}, Set: now, Until: now + hours*hour}
	return Validate(f, now)
}

type verdictCase struct {
	shell, prefix, verdict string
	long                   bool // a grant with it may last 30 days
}

// checkVerdicts checks what the Terms page says to each prefix, and that a grant of 20 hours is taken exactly when
// the verdict is ok or warn and one of 30 days exactly when the prefix may last that long.
func checkVerdicts(t *testing.T, cases []verdictCase) {
	t.Helper()
	for _, c := range cases {
		if v := VerdictOf(c.prefix, c.shell); v.Verdict != c.verdict {
			t.Errorf("%s: %q: %+v, want %s", c.shell, c.prefix, v, c.verdict)
		}
		if got := LongPrefix(c.prefix, c.shell); got != c.long {
			t.Errorf("%s: %q: LongPrefix %v, want %v", c.shell, c.prefix, got, c.long)
		}
		if taken := grantFor(c.prefix, c.shell, 20) == nil; taken != (c.verdict == "ok" || c.verdict == "warn") {
			t.Errorf("%s: %q: a grant of 20 hours taken %v, with the verdict %s", c.shell, c.prefix, taken, c.verdict)
		}
		if taken := grantFor(c.prefix, c.shell, 720) == nil; taken != c.long {
			t.Errorf("%s: %q: a grant of 30 days taken %v, want %v", c.shell, c.prefix, taken, c.long)
		}
	}
}

// A shell reads the words of a command that set a variable first (LC_ALL=C make) and runs the word after them: that
// program counts, so "LANG=C make" is warned of as "make" is and lasts 24 hours at most. Before, the word that sets the
// variable was taken for the program, and "LC_ALL=C" or "FOO=1 sh" were taken for 30 days although the shell runs
// whatever follows them. Words that only set variables run whatever follows them: refused, with an example.
func TestWordsThatSetAVariableFirstCountAsTheProgramAfterThem(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "LC_ALL=C", "refuse", false}, {"bash", "FOO=1", "refuse", false}, {"bash", "FOO=1 BAR=2", "refuse", false},
		{"bash", "FOO=1 env", "refuse", false}, {"bash", "FOO=1 sh", "refuse", false}, {"bash", "FOO+=1 sh", "refuse", false},
		{"bash", "FOO=1 nice", "refuse", false}, {"zsh", "FOO=1", "refuse", false}, {"fish", "FOO=1 sh", "refuse", false},
		{"bash", "LANG=C make", "warn", false}, {"bash", "FOO=1 nice ls", "ok", false}, {"bash", "LC_ALL=C ls", "ok", true},
		{"bash", "LC_ALL=C LANG=C du -sh", "ok", true},
	})
	if v := VerdictOf("LC_ALL=C", "bash"); v.Text != "“LC_ALL=C” runs whatever it is given. Name what it runs too, as “LC_ALL=C python manage.py check”." {
		t.Errorf("the refusal of LC_ALL=C: %q", v.Text)
	}
	if v := VerdictOf("LANG=C make", "bash"); v.Text != "“LANG=C make” runs what the Makefile says, and that file can be changed by other commands." {
		t.Errorf("the warning of LANG=C make: %q", v.Text)
	}
}

// Words of the shells that run the words after them as a command (bash's coproc, trap, compgen, enable and jobs, zsh's
// noglob, nocorrect, -, repeat and emulate, fish's not, and and or) are refused as a program with no entry is: what
// they run cannot be read from their words. Before, "coproc" was taken for 30 days.
func TestShellWordsThatRunWhatFollowsAreRefused(t *testing.T) {
	var cases []verdictCase
	for _, c := range [][2]string{
		{"bash", "coproc"}, {"bash", "coproc make"}, {"bash", "env coproc make"}, {"bash", "trap"}, {"bash", "compgen"}, {"bash", "enable"},
		{"bash", "jobs"}, {"zsh", "noglob"}, {"zsh", "nocorrect touch x"}, {"zsh", "- sh"}, {"zsh", "repeat 3 make"}, {"zsh", "emulate sh"},
		{"fish", "not make"}, {"fish", "and"}, {"fish", "or ls"},
	} {
		cases = append(cases, verdictCase{c[0], c[1], "refuse", false})
		if v := VerdictOf(c[1], c[0]); !strings.Contains(v.Text, "cannot tell") {
			t.Errorf("%s: %q: %q", c[0], c[1], v.Text)
		}
	}
	checkVerdicts(t, cases)
}

// After nice, timeout, doas and the other programs that start what they are given, a word that holds = is the program
// they start: "nice ./a=b/sh x" runs the shell ./a=b/sh, which runs the script x (taken, as "nice sh x" is), and
// "nice ./a=b/xterm ls" runs a terminal. Before, such a word was passed over as if it set a variable, so these prefixes
// were read as x and ls. Only env and sudo set the variables such words name, and eval, watch, time, sg and firejail,
// which give what follows to a shell, read the words that set a variable first as it does.
func TestAWordWithAnEqualsSignAfterAWrapperIsWhatItRunsUnlessItSetsVariables(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "nice ./a=b/xterm ls", "refuse", false}, {"bash", "nice ./a=b/tmux ls", "refuse", false}, {"bash", "nice ./a=b/sh", "refuse", false},
		{"bash", "nice ./a=b/sh x", "ok", false}, {"bash", "nice FOO=1", "ok", false},
		{"bash", "timeout 5 FOO=1 ls", "ok", false}, {"bash", "doas FOO=1 sh", "refuse", false},
		{"bash", "env FOO=1", "refuse", false}, {"bash", "env ./a=b/sh", "refuse", false}, {"bash", "env FOO=1 make", "warn", false},
		{"bash", "sudo FOO=1 make", "warn", false}, {"bash", "sudo FOO=1", "refuse", false},
		{"bash", "eval FOO=1", "refuse", false}, {"bash", "eval FOO=1 make", "warn", false}, {"bash", "eval ./a=b/sh", "refuse", false},
		{"bash", "watch FOO=1 make", "warn", false}, {"bash", "time FOO=1", "refuse", false}, {"bash", "sg users FOO=1", "refuse", false},
		{"bash", "sg users FOO=1 make", "warn", false}, {"bash", "firejail FOO=1", "refuse", false},
	})
	for prefix, text := range map[string]string{
		"nice ./a=b/xterm ls": "“nice ./a=b/xterm ls” runs whatever it is given. Name what it runs too, as “nice xterm -e make test”.",
		"nice ./a=b/sh":       "“nice ./a=b/sh” runs whatever it is given. Name what it runs too, as “nice sh build.sh”.",
	} {
		if v := VerdictOf(prefix, "bash"); v.Text != text {
			t.Errorf("the refusal of %s: %q", prefix, v.Text)
		}
	}
}
