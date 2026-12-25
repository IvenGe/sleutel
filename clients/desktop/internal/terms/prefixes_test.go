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

// util-linux's setarch and its links named for an architecture (linux64, x86_64, i386 …), the dynamic loader, toybox
// and other programs found on many Linux systems start the program they are given. Before, none of them was on a list,
// so "linux64" or "setarch x86_64" was taken for 30 days and every command after it ran without a question. Now they
// take the verdict of what they run, and run-parts, which runs every program in a folder other commands can change,
// is refused whatever follows it.
func TestProgramsFoundOnLinuxThatStartWhatTheyAreGivenAreRead(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "setarch x86_64", "refuse", false}, {"bash", "setarch x86_64 sh", "refuse", false}, {"bash", "setarch x86_64 make", "warn", false},
		{"bash", "setarch x86_64 -R make", "warn", false}, {"bash", "linux64", "refuse", false}, {"bash", "linux64 sh", "refuse", false},
		{"bash", "linux32 -R make", "warn", false}, {"bash", "x86_64", "refuse", false}, {"bash", "i386", "refuse", false}, {"bash", "uname26 sh", "refuse", false},
		{"bash", "sparc32bash", "refuse", false}, {"bash", "/lib64/ld-linux-x86-64.so.2", "refuse", false}, {"bash", "ld.so", "refuse", false},
		{"bash", "/lib/ld-linux-aarch64.so.1 ./a.out", "refuse", false}, {"bash", "ld-musl-x86_64.so.1 ls", "refuse", false},
		{"bash", "env /lib64/ld-linux-x86-64.so.2 ls", "refuse", false}, {"bash", "toybox", "refuse", false}, {"bash", "toybox sh", "refuse", false},
		{"bash", "toybox ls", "ok", false}, {"bash", "rlwrap", "refuse", false}, {"bash", "eatmydata", "refuse", false}, {"bash", "eatmydata make", "warn", false},
		{"bash", "proxychains -q sh", "refuse", false}, {"bash", "torsocks", "refuse", false}, {"bash", "lckdo /tmp/lock", "refuse", false},
		{"bash", "lckdo /tmp/lock make", "warn", false}, {"bash", "pee", "refuse", false},
		{"bash", "run-parts", "refuse", false}, {"bash", "run-parts ./checks", "refuse", false},
		{"bash", "ldd ./a.out", "ok", true}, {"bash", "ld -o a a.o", "ok", true},
	})
	if v := VerdictOf("/lib64/ld-linux-x86-64.so.2", "bash"); !strings.Contains(v.Text, "cannot tell") {
		t.Errorf("the refusal of the dynamic loader: %q", v.Text)
	}
	if v := VerdictOf("run-parts ./checks", "bash"); !strings.Contains(v.Text, "cannot tell") {
		t.Errorf("the refusal of run-parts ./checks: %q", v.Text)
	}
}

// uv, poetry, pipenv, bundle, conda and the like run any program through their run or exec subcommand: such a prefix
// is warned of and lasts 24 hours at most, as one with make or npm does. Before, "uv run" was taken for 30 days.
func TestProjectToolsThatRunAnyProgramAreWarnedOf(t *testing.T) {
	var cases []verdictCase
	for _, p := range []string{"uv run", "uvx", "poetry run", "pipenv run", "pipx run", "pdm run", "hatch run", "bundle exec", "bundler exec",
		"conda run", "mamba run", "micromamba run"} {
		cases = append(cases, verdictCase{"bash", p, "warn", false})
	}
	checkVerdicts(t, cases)
}

// A word of short options run together (stdbuf -oL, nice -n10, env -iu HOME, bash -lc) is read letter by letter, as
// the program reads it: a letter that takes a value takes the rest of the word, or the next word when it is the last
// one (getopt), or in the shells always the next word, the letters after it being read on (bash -oe pipefail X runs X).
// Before, such a word was taken as one option the client did not know, so "stdbuf -oL make" was refused with a text that
// asked to name what it runs, which it does. nice reads -10 as its niceness. A letter the entry does not know still
// counts both ways, and a program whose options are no such letters (python) is read as before.
func TestShortOptionsRunTogetherAreReadAsTheProgramReadsThem(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "stdbuf -oL make", "warn", false}, {"bash", "stdbuf -oL -eL make", "warn", false}, {"bash", "stdbuf -oL", "refuse", false},
		{"bash", "nice -n10 make", "warn", false}, {"bash", "nice -10 make", "warn", false}, {"bash", "nice --10 make", "warn", false},
		{"bash", "nice -10", "refuse", false}, {"bash", "nice -xn10 make", "refuse", false}, {"bash", "ionice -c3 make", "warn", false},
		{"bash", "env -uHOME make", "warn", false}, {"bash", "env -iu HOME make", "warn", false}, {"bash", "env -iu HOME", "refuse", false},
		{"bash", "env -Smake test", "warn", false}, {"bash", "env -S sh", "refuse", false}, {"bash", "sudo -iu root", "refuse", false},
		{"bash", "sudo -uroot make", "warn", false}, {"bash", "xargs -n1 grep", "ok", false}, {"bash", "xargs -n1", "refuse", false},
		{"bash", "timeout -sKILL 5 make", "warn", false}, {"bash", "timeout -sKILL 5", "refuse", false}, {"bash", "setsid -fw make", "warn", false},
		{"bash", "strace -fqq make", "warn", false}, {"bash", "unshare -rn make", "warn", false}, {"bash", "setarch x86_64 -vR make", "warn", false},
		{"bash", "bash -lc make", "warn", false}, {"bash", "bash -ec make", "warn", false}, {"bash", "bash -lc", "refuse", false},
		{"bash", "bash -oe pipefail", "refuse", false}, {"bash", "bash -oe pipefail build.sh", "ok", false}, {"bash", "bash -eopipefail build.sh", "refuse", false},
		{"bash", "sh -ec make", "warn", false}, {"bash", "python -Bc make", "refuse", false},
	})
	for prefix, text := range map[string]string{
		"stdbuf -oL make": "“stdbuf -oL make” runs what the Makefile says, and that file can be changed by other commands.",
		"stdbuf -oL sh":   "“stdbuf -oL sh” runs whatever it is given. Name what it runs too, as “stdbuf -oL sh build.sh”.",
		"env -uHOME sh":   "“env -uHOME sh” runs whatever it is given. Name what it runs too, as “env -uHOME sh build.sh”.",
	} {
		if v := VerdictOf(prefix, "bash"); v.Text != text {
			t.Errorf("%s: %q", prefix, v.Text)
		}
	}
}

// More programs found on most Linux systems that start the command after their options: util-linux's choom and
// uclampset, coreutils' runcon, busybox's hush (a shell) and its applets from daemontools, which the client does not
// read and so refuses. Before, "choom -n 0" was taken for 30 days although it runs whatever follows it. socat runs any
// program through its addresses: warned of.
func TestMoreProgramsThatStartWhatTheyAreGivenAreRead(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "choom -n 0", "refuse", false}, {"bash", "choom -n0 sh", "refuse", false}, {"bash", "choom -n 0 make", "warn", false},
		{"bash", "uclampset", "refuse", false}, {"bash", "uclampset -m 0 make", "warn", false},
		{"bash", "runcon system_u:system_r:unconfined_t:s0", "refuse", false}, {"bash", "runcon system_u:system_r:unconfined_t:s0 make", "warn", false},
		{"bash", "hush", "refuse", false}, {"bash", "busybox hush", "refuse", false}, {"bash", "busybox setuidgid nobody", "refuse", false},
		{"bash", "envdir ./env make", "refuse", false}, {"bash", "scriptlive", "refuse", false}, {"bash", "socat", "warn", false},
	})
}

// libcap's capsh, in the PATH of Ubuntu, Fedora and Arch, runs bash with the words after "--", runs itself again with
// those after "==" and takes another shell with --shell=. Its words do not say what it runs: refused whatever follows,
// with the text that says so. Before, it was on no list, so "capsh --" was taken for 30 days.
func TestCapshIsRefusedWhateverFollowsIt(t *testing.T) {
	var cases []verdictCase
	for _, p := range []string{"capsh", "capsh --", "capsh -- -c make", "capsh --shell=/bin/sh --", "capsh ==", "env capsh --", "/usr/sbin/capsh --"} {
		cases = append(cases, verdictCase{"bash", p, "refuse", false})
		if v := VerdictOf(p, "bash"); !strings.Contains(v.Text, "cannot tell") {
			t.Errorf("the refusal of %s: %q", p, v.Text)
		}
	}
	checkVerdicts(t, cases)
}

// env reads the value of -S and --split-string as words of its own, and runs the program they name: "env
// --split-string=flock /tmp/l" runs flock, which runs whatever follows it. Before, a word with = was passed over as an
// option that takes nothing, so that prefix was taken for 24 hours while "env -Sflock /tmp/l" was refused. Such a value
// that names nothing, as an option of env ("env -S-i", "env -S-Ssh", which env reads as -S sh) or a word with =, does not
// say what env runs: refused.
func TestTheValueOfAnOptionThatRunsItIsWhatItRunsAlsoAfterAnEqualsSign(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "env --split-string=flock /tmp/l", "refuse", false}, {"bash", "env --split-string=chroot /", "refuse", false},
		{"bash", "env --split-string=sg users", "refuse", false}, {"bash", "env --split-string=sh", "refuse", false},
		{"bash", "env -S=sh", "refuse", false}, {"bash", "env -S-Ssh", "refuse", false}, {"bash", "env -S-i", "refuse", false},
		{"bash", "env --split-string=-i", "refuse", false}, {"bash", "env -S-uHOME", "refuse", false}, {"bash", "env -iS-i", "refuse", false},
		{"bash", "env --split-string=", "refuse", false}, {"bash", "env --split-string=FOO=1", "refuse", false},
		{"bash", "flock --command=sh /tmp/l", "refuse", false},
		{"bash", "env --split-string=make test", "warn", false}, {"bash", "flock /tmp/l --command=make", "warn", false},
		{"bash", "env --split-string=ls", "ok", false}, {"bash", "env -Sls", "ok", false},
	})
	if v := VerdictOf("env --split-string=make test", "bash"); v.Text != "“env --split-string=make test” runs what the Makefile says, and that file can be changed by other commands." {
		t.Errorf("the warning of env --split-string=make test: %q", v.Text)
	}
	if v := VerdictOf("env --split-string=flock /tmp/l", "bash"); v.Text != "“env --split-string=flock /tmp/l” runs whatever it is given. Name what it runs too, as “env make test”." {
		t.Errorf("the refusal of env --split-string=flock /tmp/l: %q", v.Text)
	}
}

// bash, sh, dash and zsh read every letter of a word of options, whether it starts with - or with +, and take one word
// for each o or O among its letters: "bash +oo pipefail errexit" unsets two options and then runs whatever follows them.
// Before, a word that starts with + was taken for one option the client did not know, and a letter on no list (bash's
// -k, dash's -V and -I, zsh's -G) ended the reading of its word, so these prefixes were taken for 24 hours. Now a word
// that starts with + is read as one that starts with - (a shell reads a letter alike with either sign: "bash +c make"
// runs make), a letter on no list may take the next word or not and the letters after it are read on in both readings,
// and bash's -k and the -V, -I and -q of sh, dash and ash are flags.
func TestShellOptionsAreReadLetterByLetterWithEitherSign(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "bash +oo pipefail errexit", "refuse", false}, {"bash", "bash +ooo pipefail errexit nounset", "refuse", false},
		{"bash", "bash +Oo extglob pipefail", "refuse", false}, {"bash", "sh +oo errexit nounset", "refuse", false},
		{"bash", "bash -koo pipefail errexit", "refuse", false}, {"bash", "sh -Voo errexit nounset", "refuse", false},
		{"bash", "sh -Ioo errexit nounset", "refuse", false}, {"bash", "dash -Voo errexit nounset", "refuse", false},
		{"bash", "ash -qoo errexit nounset", "refuse", false}, {"bash", "zsh -Goo a b", "refuse", false},
		{"bash", "bash -Doo pipefail errexit", "refuse", false}, {"bash", "nice bash +oo pipefail errexit", "refuse", false},
		{"bash", "env bash -koo pipefail errexit", "refuse", false}, {"bash", "bash +o pipefail", "refuse", false},
		{"bash", "bash -oo pipefail errexit", "refuse", false}, {"bash", "bash +ko pipefail", "refuse", false},
		// With what they run named they are taken, and read as the shell reads them.
		{"bash", "bash +oo pipefail errexit build.sh", "ok", false}, {"bash", "bash -koo pipefail errexit build.sh", "ok", false},
		{"bash", "bash -kc make", "warn", false}, {"bash", "bash +c make", "warn", false}, {"bash", "bash +ex build.sh", "ok", false},
		{"bash", "sh -Vc make", "warn", false}, {"bash", "dash -Ie build.sh", "ok", false}, {"bash", "bash +oo pipefail errexit sh", "refuse", false},
	})
	if v := VerdictOf("bash +oo pipefail errexit", "bash"); v.Text != "“bash +oo pipefail errexit” runs whatever it is given. Name what it runs too, as “bash build.sh”." {
		t.Errorf("the refusal of bash +oo pipefail errexit: %q", v.Text)
	}
}
