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

// A readCase is a prefix that does not name the program itself, which the Terms page refuses whatever follows its first
// word, and what its refusal names to list instead: the program the client reads it to run past what starts it (the
// strict reader, which only writes this text), or "" when its words do not say that for certain and the refusal gives an
// example.
type readCase struct{ shell, prefix, named string }

func checkRead(t *testing.T, cases []readCase) {
	t.Helper()
	var refused []verdictCase
	for _, c := range cases {
		refused = append(refused, verdictCase{c.shell, c.prefix, "refuse", false})
		v := VerdictOf(c.prefix, c.shell)
		m := listInstead.FindStringSubmatch(v.Text)
		switch {
		case c.named == "" && (m == nil || m[1] == "for example"):
		case c.named != "" && m != nil && m[1] == "as" && m[2] == c.named:
		default:
			t.Errorf("%s: %q: %q, want it to name %q", c.shell, c.prefix, v.Text, c.named)
		}
	}
	checkVerdicts(t, refused)
}

// A shell reads the words of a command that set a variable first (LC_ALL=C make) and runs the word after them, but such
// a variable can make that program run anything (PATH, LD_PRELOAD, BASH_ENV), so the Terms page refuses a prefix whose
// first word holds = and names the program after it to list instead. Before, "LANG=C make" was taken for 24 hours and
// "LC_ALL=C ls" for 30 days; words that only set variables were refused already.
func TestWordsThatSetAVariableFirstAreRefusedAndThePageNamesTheProgramAfterThem(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "LC_ALL=C", ""}, {"bash", "FOO=1", ""}, {"bash", "FOO=1 BAR=2", ""}, {"bash", "FOO=1 env", ""}, {"bash", "FOO=1 sh", ""},
		{"bash", "FOO+=1 sh", ""}, {"bash", "FOO=1 nice", ""}, {"zsh", "FOO=1", ""}, {"fish", "FOO=1 sh", ""},
		{"bash", "LANG=C make", "make"}, {"bash", "FOO=1 nice ls", "ls"}, {"bash", "LC_ALL=C ls", "ls"}, {"bash", "LC_ALL=C LANG=C du -sh", "du -sh"},
	})
	if v := VerdictOf("LC_ALL=C", "bash"); v.Text != "“LC_ALL=C” sets a variable for the program after it, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, for example “make test”, without what comes before it." {
		t.Errorf("the refusal of LC_ALL=C: %q", v.Text)
	}
	if v := VerdictOf("LANG=C make", "bash"); v.Text != "“LANG=C make” sets a variable for make, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, as “make”, without what comes before it." {
		t.Errorf("the refusal of LANG=C make: %q", v.Text)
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
		want := "cannot tell"
		if strings.HasPrefix(c[1], "env ") {
			want = "starts with env coproc, which can start any program, and its words do not say which."
		}
		if v := VerdictOf(c[1], c[0]); !strings.Contains(v.Text, want) {
			t.Errorf("%s: %q: %q", c[0], c[1], v.Text)
		}
	}
	checkVerdicts(t, cases)
}

// After nice, timeout, doas and the other programs that start what they are given, a word that holds = is the program
// they start: "nice ./a=b/sh x" runs the shell ./a=b/sh, which runs the script x, and "nice ./a=b/xterm ls" runs a
// terminal. Only env and sudo set the variables such words name, and eval, watch, time, sg and firejail, which give what
// follows to a shell, read the words that set a variable first as it does. All of these are refused, as every prefix
// that starts with a program that starts others is; the refusal names what they run when the words say it ("nice
// FOO=1" runs a program named FOO=1, which could not be listed). Before, "nice ./a=b/sh x", "nice FOO=1", "env FOO=1
// make" and the like were taken for 24 hours.
func TestAWordWithAnEqualsSignAfterAWrapperIsWhatItRunsUnlessItSetsVariables(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "nice ./a=b/xterm ls", ""}, {"bash", "nice ./a=b/tmux ls", ""}, {"bash", "nice ./a=b/sh", ""}, {"bash", "nice ./a=b/sh x", "x"},
		{"bash", "nice FOO=1", ""}, {"bash", "timeout 5 FOO=1 ls", ""}, {"bash", "doas FOO=1 sh", ""},
		{"bash", "env FOO=1", ""}, {"bash", "env ./a=b/sh", ""}, {"bash", "env FOO=1 make", "make"}, {"bash", "sudo FOO=1 make", ""}, {"bash", "sudo FOO=1", ""},
		{"bash", "eval FOO=1", ""}, {"bash", "eval FOO=1 make", "make"}, {"bash", "eval ./a=b/sh", ""}, {"bash", "watch FOO=1 make", "make"},
		{"bash", "time FOO=1", ""}, {"bash", "sg users FOO=1", ""}, {"bash", "sg users FOO=1 make", "make"}, {"bash", "firejail FOO=1", ""},
	})
	for prefix, text := range map[string]string{
		"nice ./a=b/xterm ls": "“nice ./a=b/xterm ls” starts with nice ./a=b/xterm, which can start any program, and its words do not say which. List the program itself, for example “make test”, not what starts it.",
		"nice ./a=b/sh x":     "“nice ./a=b/sh x” starts x through nice ./a=b/sh, which can start any program. List the program itself, as “x”, not what starts it.",
	} {
		if v := VerdictOf(prefix, "bash"); v.Text != text {
			t.Errorf("the refusal of %s: %q", prefix, v.Text)
		}
	}
}

// util-linux's setarch and its links named for an architecture (linux64, x86_64, i386, athlon, arm64 …), the dynamic
// loader, toybox and other programs found on many Linux systems start the program they are given: refused whatever
// follows them, the refusal naming what they run. run-parts, which runs every program in a folder other commands can
// change, has no entry. Before this run, "setarch x86_64 make" and the like were taken for 24 hours, and before run 1b
// "linux64" was taken for 30 days.
func TestProgramsFoundOnLinuxThatStartWhatTheyAreGivenAreRefused(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "setarch x86_64", ""}, {"bash", "setarch x86_64 sh", ""}, {"bash", "setarch x86_64 make", "make"}, {"bash", "setarch x86_64 -R make", "make"},
		{"bash", "linux64", ""}, {"bash", "linux64 sh", ""}, {"bash", "linux32 -R make", "make"}, {"bash", "x86_64", ""}, {"bash", "i386", ""},
		{"bash", "athlon", ""}, {"bash", "arm64 make", "make"}, {"bash", "ppc64le sh", ""}, {"bash", "uname26 sh", ""}, {"bash", "sparc32bash", ""},
		{"bash", "/lib64/ld-linux-x86-64.so.2", ""}, {"bash", "ld.so", ""}, {"bash", "/lib/ld-linux-aarch64.so.1 ./a.out", ""}, {"bash", "ld-musl-x86_64.so.1 ls", ""},
		{"bash", "env /lib64/ld-linux-x86-64.so.2 ls", ""}, {"bash", "toybox", ""}, {"bash", "toybox sh", ""}, {"bash", "toybox ls", "ls"},
		{"bash", "rlwrap", ""}, {"bash", "eatmydata", ""}, {"bash", "eatmydata make", "make"}, {"bash", "proxychains -q sh", ""}, {"bash", "torsocks", ""},
		{"bash", "lckdo /tmp/lock", ""}, {"bash", "lckdo /tmp/lock make", "make"}, {"bash", "pee", ""}, {"bash", "run-parts", ""}, {"bash", "run-parts ./checks", ""},
	})
	checkVerdicts(t, []verdictCase{{"bash", "ldd ./a.out", "warn", false}, {"bash", "ld -o a a.o", "warn", false}})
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
// nice reads -10 as its niceness. A letter the entry does not know still counts both ways, and then the words do not say
// for certain what runs. Every such prefix is refused; the refusal names the program they run.
func TestShortOptionsRunTogetherAreReadAsTheProgramReadsThem(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "stdbuf -oL make", "make"}, {"bash", "stdbuf -oL -eL make", "make"}, {"bash", "stdbuf -oL", ""},
		{"bash", "nice -n10 make", "make"}, {"bash", "nice -10 make", "make"}, {"bash", "nice --10 make", "make"},
		{"bash", "nice -10", ""}, {"bash", "nice -xn10 make", ""}, {"bash", "ionice -c3 make", "make"},
		{"bash", "env -uHOME make", "make"}, {"bash", "env -iu HOME make", "make"}, {"bash", "env -iu HOME", ""},
		{"bash", "env -Smake test", "make"}, {"bash", "env -S sh", ""}, {"bash", "sudo -iu root", ""},
		{"bash", "sudo -uroot make", ""}, {"bash", "xargs -n1 grep", "grep"}, {"bash", "xargs -n1", ""},
		{"bash", "timeout -sKILL 5 make", "make"}, {"bash", "timeout -sKILL 5", ""}, {"bash", "setsid -fw make", "make"},
		{"bash", "strace -fqq make", "make"}, {"bash", "unshare -rn make", "make"}, {"bash", "setarch x86_64 -vR make", "make"},
		{"bash", "bash -lc make", "make"}, {"bash", "bash -ec make", "make"}, {"bash", "bash -lc", ""},
		{"bash", "bash -oe pipefail", ""}, {"bash", "bash -oe pipefail build.sh", "./build.sh"}, {"bash", "bash -eopipefail build.sh", ""},
		{"bash", "sh -ec make", "make"}, {"bash", "python -Bc make", ""},
	})
	for prefix, text := range map[string]string{
		"stdbuf -oL make": "“stdbuf -oL make” starts make through stdbuf -oL, which can start any program. List the program itself, as “make”, not what starts it.",
		"stdbuf -oL sh":   "“stdbuf -oL sh” starts with stdbuf -oL sh, which can start any program, and its words do not say which. List the program itself, for example “./build.sh”, not what starts it.",
		"env -uHOME sh":   "“env -uHOME sh” starts with env -uHOME sh, which can start any program, and its words do not say which. List the program itself, for example “./build.sh”, not what starts it.",
	} {
		if v := VerdictOf(prefix, "bash"); v.Text != text {
			t.Errorf("%s: %q", prefix, v.Text)
		}
	}
}

// More programs found on most Linux systems that start the command after their options: util-linux's choom and
// uclampset, coreutils' runcon, busybox's hush (a shell) and its applets from daemontools, which the client does not
// read. All are refused. socat runs any program through its addresses: warned of.
func TestMoreProgramsThatStartWhatTheyAreGivenAreRefused(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "choom -n 0", ""}, {"bash", "choom -n0 sh", ""}, {"bash", "choom -n 0 make", "make"},
		{"bash", "uclampset", ""}, {"bash", "uclampset -m 0 make", "make"},
		{"bash", "runcon system_u:system_r:unconfined_t:s0", ""}, {"bash", "runcon system_u:system_r:unconfined_t:s0 make", "make"},
		{"bash", "hush", ""}, {"bash", "busybox hush", ""}, {"bash", "busybox setuidgid nobody", ""},
		{"bash", "envdir ./env make", ""}, {"bash", "scriptlive", ""},
	})
	checkVerdicts(t, []verdictCase{{"bash", "socat", "warn", false}})
}

// libcap's capsh, in the PATH of Ubuntu, Fedora and Arch, runs bash with the words after "--", runs itself again with
// those after "==" and takes another shell with --shell=. Its words do not say what it runs: refused whatever follows,
// with the text that says so; after env, the refusal names both. Before run 1b, "capsh --" was taken for 30 days.
func TestCapshIsRefusedWhateverFollowsIt(t *testing.T) {
	var cases []verdictCase
	for _, p := range []string{"capsh", "capsh --", "capsh -- -c make", "capsh --shell=/bin/sh --", "capsh ==", "env capsh --", "/usr/sbin/capsh --"} {
		cases = append(cases, verdictCase{"bash", p, "refuse", false})
		want := "cannot tell"
		if strings.HasPrefix(p, "env ") {
			want = "starts with env capsh, which can start any program"
		}
		if v := VerdictOf(p, "bash"); !strings.Contains(v.Text, want) {
			t.Errorf("the refusal of %s: %q", p, v.Text)
		}
	}
	checkVerdicts(t, cases)
}

// env reads the value of -S and --split-string as words of its own, and runs the program they name: "env
// --split-string=flock /tmp/l" runs flock, which runs whatever follows it. A value that names nothing, as an option of
// env ("env -S-i", "env -S-Ssh", which env reads as -S sh) or a word with =, does not say what env runs. These are
// refused as every prefix that starts with env is, and the refusal names what env runs when the value says it.
func TestTheValueOfAnOptionThatRunsItIsWhatItRunsAlsoAfterAnEqualsSign(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "env --split-string=flock /tmp/l", ""}, {"bash", "env --split-string=chroot /", ""},
		{"bash", "env --split-string=sg users", ""}, {"bash", "env --split-string=sh", ""},
		{"bash", "env -S=sh", ""}, {"bash", "env -S-Ssh", ""}, {"bash", "env -S-i", ""},
		{"bash", "env --split-string=-i", ""}, {"bash", "env -S-uHOME", ""}, {"bash", "env -iS-i", ""},
		{"bash", "env --split-string=", ""}, {"bash", "env --split-string=FOO=1", ""},
		{"bash", "flock --command=sh /tmp/l", ""},
		{"bash", "env --split-string=make test", "make"}, {"bash", "flock /tmp/l --command=make", ""},
		{"bash", "env --split-string=ls", "ls"}, {"bash", "env -Sls", "ls"},
	})
	if v := VerdictOf("env --split-string=make test", "bash"); v.Text != "“env --split-string=make test” starts make through env, which can start any program. List the program itself, as “make”, not what starts it." {
		t.Errorf("the refusal of env --split-string=make test: %q", v.Text)
	}
	if v := VerdictOf("env --split-string=flock /tmp/l", "bash"); v.Text != "“env --split-string=flock /tmp/l” starts with env, which can start any program, and its words do not say which. List the program itself, for example “make test”, not what starts it." {
		t.Errorf("the refusal of env --split-string=flock /tmp/l: %q", v.Text)
	}
}

// bash, sh, dash and zsh read every letter of a word of options, whether it starts with - or with +, and take one word
// for each o or O among its letters: "bash +oo pipefail errexit" unsets two options and then runs whatever follows them.
// A word that starts with + is read as one that starts with - (a shell reads a letter alike with either sign: "bash +c
// make" runs make), a letter on no list may take the next word or not and the letters after it are read on in both
// readings, and bash's -k and the -V, -I and -q of sh, dash and ash are flags. Every such prefix is refused; the refusal
// names the script or command they run when the words say it.
func TestShellOptionsAreReadLetterByLetterWithEitherSign(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "bash +oo pipefail errexit", ""}, {"bash", "bash +ooo pipefail errexit nounset", ""},
		{"bash", "bash +Oo extglob pipefail", ""}, {"bash", "sh +oo errexit nounset", ""},
		{"bash", "bash -koo pipefail errexit", ""}, {"bash", "sh -Voo errexit nounset", ""},
		{"bash", "sh -Ioo errexit nounset", ""}, {"bash", "dash -Voo errexit nounset", ""},
		{"bash", "ash -qoo errexit nounset", ""}, {"bash", "zsh -Goo a b", ""},
		{"bash", "bash -Doo pipefail errexit", ""}, {"bash", "nice bash +oo pipefail errexit", ""},
		{"bash", "env bash -koo pipefail errexit", ""}, {"bash", "bash +o pipefail", ""},
		{"bash", "bash -oo pipefail errexit", ""}, {"bash", "bash +ko pipefail", ""},
		{"bash", "bash +oo pipefail errexit build.sh", "./build.sh"}, {"bash", "bash -koo pipefail errexit build.sh", "./build.sh"},
		{"bash", "bash -kc make", "make"}, {"bash", "bash +c make", "make"}, {"bash", "bash +ex build.sh", "./build.sh"},
		{"bash", "sh -Vc make", "make"}, {"bash", "dash -Ie build.sh", "./build.sh"}, {"bash", "bash +oo pipefail errexit sh", ""},
	})
	if v := VerdictOf("bash +oo pipefail errexit", "bash"); v.Text != "“bash +oo pipefail errexit” starts with bash, which can start any program, and its words do not say which. List the program itself, for example “./build.sh”, not what starts it." {
		t.Errorf("the refusal of bash +oo pipefail errexit: %q", v.Text)
	}
}
