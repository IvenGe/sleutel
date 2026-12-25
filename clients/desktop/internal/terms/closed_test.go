package terms

import (
	"regexp"
	"strings"
	"testing"
)

// closedCases are the prefixes the Terms page must refuse whatever they name after their first word: every prefix of the
// shared vectors it refuses, every example of runs-anything.json (each starts with a program that starts others), every
// program of its lists in every shell, by its name, its folder, in capitals and with .exe, and words that set a variable
// before the program.
func closedCases(t *testing.T) [][2]string {
	t.Helper()
	var v struct {
		Prefixes []struct{ Shell, Prefix, Verdict string }
	}
	vectors(t, "decide.json", &v)
	var out [][2]string
	for _, c := range v.Prefixes {
		if c.Verdict == "refuse" {
			out = append(out, [2]string{c.Shell, c.Prefix})
		}
	}
	shells := map[string]string{"posix": "bash", "powershell": "powershell", "cmd": "cmd"}
	for fam, shell := range shells {
		for _, prog := range runsAnything.Refuse[fam] {
			if ex := runsAnything.Examples[programOf(prog, shell)]; ex != "" && PlainPrefix(ex, shell) != nil {
				out = append(out, [2]string{shell, ex})
			}
		}
	}
	var progs []string
	for _, list := range runsAnything.Refuse {
		progs = append(progs, list...)
	}
	for k := range runsAnything.Wrappers {
		progs = append(progs, k)
	}
	for _, shell := range []string{"bash", "zsh", "fish", "powershell", "cmd"} {
		for _, p := range progs {
			forms := []string{p, "/usr/bin/" + p, "./" + p, "../bin/" + p, strings.ToUpper(p), p + ".exe", strings.ToUpper(p) + ".EXE"}
			if strings.Trim(p, ".") == "" {
				forms = []string{p}
			}
			for _, w := range forms {
				for _, prefix := range []string{w, w + " make test"} {
					if PlainPrefix(prefix, shell) != nil {
						out = append(out, [2]string{shell, prefix})
					}
				}
			}
		}
		for _, prefix := range []string{"LD_PRELOAD=/tmp/x.so ls", "PATH=/tmp make", "BASH_ENV=/tmp/x bash build.sh", "LANG=C make", "LC_ALL=C ls", "FOO=1",
			"FOO=1 BAR=2 du -sh", "FOO+=1 ls", "./a=b/make"} {
			if PlainPrefix(prefix, shell) != nil {
				out = append(out, [2]string{shell, prefix})
			}
		}
	}
	return out
}

// Whether a listed command may be granted is decided by its first word alone: it names the program itself. A word that
// holds = before the program (LD_PRELOAD, PATH or BASH_ENV can make any program run anything) or a program that starts
// others (a wrapper, a shell, an interpreter, a terminal, setarch and its links, the dynamic loader, capsh, run-parts,
// busybox, toybox …), by its name in any folder, in any case and with .exe, is refused for 1 hour, 24 hours and 30 days
// alike, and a grant saved with one allows nothing without asking. Before, such a prefix was taken when the client read
// past what starts its program to a program it takes ("nice make", "env -S=ls", "LC_ALL=C ls" were taken for 24 hours,
// "LC_ALL=C ls" for 30 days), and each repair of that reading opened another way past it.
func TestAListedCommandMustNameTheProgramItself(t *testing.T) {
	now := int64(1_800_000_000_000)
	cases := closedCases(t)
	if len(cases) < 2000 {
		t.Fatalf("only %d prefixes", len(cases))
	}
	failed := 0
	for _, c := range cases {
		shell, prefix := c[0], c[1]
		for _, hours := range []int64{1, 24, 720} {
			f := Defaults()
			f.Settings.Shell = shell
			f.Terms.Commands = Grant{Scope: Allow, Prefixes: []string{prefix}, Set: now, Until: now + hours*hour}
			if Validate(f, now) == nil {
				if failed++; failed <= 40 {
					t.Errorf("%s: a grant of %d hours of %q was taken", shell, hours, prefix)
				}
			}
		}
		terms := Defaults().Terms
		terms.Commands = Grant{Scope: Allow, Prefixes: []string{"ls", prefix}, Set: now, Until: now + hour}
		if d := Decide(terms, nil, Job{Kind: Commands, Command: prefix + " x", Shell: shell, Chat: "c1"}, Step{}, now+60e3); d.Result == Allowed {
			if failed++; failed <= 40 {
				t.Errorf("%s: a saved grant of %q allowed %q: %+v", shell, prefix, prefix+" x", d)
			}
		}
		if v := VerdictOf(prefix, shell); v.Verdict != "refuse" || LongPrefix(prefix, shell) {
			if failed++; failed <= 40 {
				t.Errorf("%s: %q: %+v, LongPrefix %v", shell, prefix, v, LongPrefix(prefix, shell))
			}
		}
	}
	if failed > 0 {
		t.Errorf("%d of %d checks failed", failed, 4*len(cases))
	}
	// The program itself stays taken: a grant of it holds.
	for _, c := range [][3]string{{"bash", "ls", "ls -l"}, {"bash", "make", "make test"}, {"bash", "./build.sh", "./build.sh --fast"}, {"bash", "du -sh", "du -sh ."},
		{"powershell", "Get-ChildItem", "Get-ChildItem -Force"}, {"cmd", "dir", "dir /s"}} {
		terms := Defaults().Terms
		terms.Commands = Grant{Scope: Allow, Prefixes: []string{c[1]}, Set: now, Until: now + hour}
		if d := Decide(terms, nil, Job{Kind: Commands, Command: c[2], Shell: c[0], Chat: "c1"}, Step{}, now+60e3); d.Result != Allowed {
			t.Errorf("%s: a grant of %q: %q %+v", c[0], c[1], c[2], d)
		}
	}
}

var listInstead = regexp.MustCompile(`List the program itself, (as|for example) “([^”]*)”`)

// The refusal says what to list instead: the program the prefix runs, as the client reads it past what starts it, when
// the words say it for certain ("as “make”"), else an example ("for example “make test”"). That reading is only for this
// text. env gives -S=ls the value =ls, which names nothing (env sets it as a variable and runs what follows), so "env
// -S=ls" names no program and "env -S=ls sh -c id" names id; a long option shortened as getopt_long takes it is that
// option ("env --s=make test" runs make, "env --split=chroot /" runs chroot). Before, "env -S=ls" was read as running ls
// and "env --s=make test" as running test.
func TestTheRefusalSaysWhatToListInstead(t *testing.T) {
	for _, c := range []struct{ shell, prefix, text string }{
		{"bash", "nice make", "“nice make” starts make through nice, which can start any program. List the program itself, as “make”, not what starts it."},
		{"bash", "nice", "“nice” starts with nice, which can start any program, and its words do not say which. List the program itself, for example “make test”, not what starts it."},
		{"bash", "env sh", "“env sh” starts with env sh, which can start any program, and its words do not say which. List the program itself, for example “./build.sh”, not what starts it."},
		{"bash", "flock /tmp/lock make test", "“flock /tmp/lock make test” starts make through flock /tmp/lock, which can start any program. List the program itself, as “make test”, not what starts it."},
		{"bash", "LANG=C make", "“LANG=C make” sets a variable for make, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, as “make”, without what comes before it."},
		{"bash", "LC_ALL=C", "“LC_ALL=C” sets a variable for the program after it, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, for example “make test”, without what comes before it."},
		{"bash", "env -S=ls", "“env -S=ls” starts with env, which can start any program, and its words do not say which. List the program itself, for example “make test”, not what starts it."},
		{"bash", "env -S=ls sh -c id", "“env -S=ls sh -c id” starts id through env -S=ls sh -c, which can start any program. List the program itself, as “id”, not what starts it."},
		{"bash", "env --s=make test", "“env --s=make test” starts make through env, which can start any program. List the program itself, as “make”, not what starts it."},
		{"bash", "env --s make test", "“env --s make test” starts make through env --s, which can start any program. List the program itself, as “make test”, not what starts it."},
		{"bash", "env --split=chroot /", "“env --split=chroot /” starts with env, which can start any program, and its words do not say which. List the program itself, for example “make test”, not what starts it."},
		{"bash", "/usr/bin/env make", "“/usr/bin/env make” starts make through /usr/bin/env, which can start any program. List the program itself, as “make”, not what starts it."},
		{"bash", "capsh --", "“capsh --” runs whatever it is given, and the client cannot tell from its words what that is: commands that start with it are asked about each time."},
	} {
		if v := VerdictOf(c.prefix, c.shell); v.Verdict != "refuse" || v.Text != c.text {
			t.Errorf("%s: %q: %+v\nwant %q", c.shell, c.prefix, v, c.text)
		}
	}
	// What a refusal names to list is a prefix the Terms page takes.
	failed := 0
	for _, c := range closedCases(t) {
		v := VerdictOf(c[1], c[0])
		m := listInstead.FindStringSubmatch(v.Text)
		switch {
		case m == nil && !strings.Contains(v.Text, "cannot tell") && !strings.Contains(v.Text, "so it cannot be listed"):
			if failed++; failed <= 20 {
				t.Errorf("%s: %q names nothing to list: %q", c[0], c[1], v.Text)
			}
		case m != nil:
			if w := VerdictOf(m[2], c[0]); w.Verdict == "refuse" || w.Verdict == "bad" {
				if failed++; failed <= 20 {
					t.Errorf("%s: %q names %q to list, which is %s", c[0], c[1], m[2], w.Verdict)
				}
			}
		}
	}
}

// The two ways past the reading of env that run 1b left open, for the text of the refusal. getopt gives a short option
// written with = the value =VALUE: "env -S=ls" splits =ls, which env takes for a variable to set, and runs what follows
// it, so it names no program ("env -S=ls sh -c id" runs id), where the reading of 3f1935c took it for ls. getopt_long
// takes a long option shortened while no other long option starts so: "env --s=make test" and "env --split=flock /tmp/l"
// are --split-string, which 3f1935c passed over as an option it did not know ("env --s=make test" was read as running
// test). An abbreviation more than one long option starts with is refused by env, which then runs nothing. All of these
// are refused; at 3f1935c "env -S=ls", "env --s=flock /tmp/l" and their kin were taken for 24 hours.
func TestEnvReadsAShortOptionWithAnEqualsSignAndAShortenedLongOptionAsGetoptDoes(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "env -S=ls", ""}, {"bash", "env -S=FOO", ""}, {"bash", "nice env -S=ls", ""}, {"bash", "env -S=make", ""}, {"bash", "env -iS=ls", ""},
		{"bash", "env -S=ls sh -c id", "id"}, {"bash", "env -S=FOO rm -rf build", "rm -rf build"},
		{"bash", "env --s=flock /tmp/l", ""}, {"bash", "env --split=flock /tmp/l", ""}, {"bash", "env --spl=flock /tmp/l", ""},
		{"bash", "env --s=chroot /", ""}, {"bash", "env --split=chroot /", ""}, {"bash", "env --s=sg users", ""}, {"bash", "env --s=-i", ""},
		{"bash", "env --s=make test", "make"}, {"bash", "env --split-str=make test", "make"}, {"bash", "env --s=ls", "ls"},
		{"bash", "env --s make test", "make test"}, {"bash", "env --un HOME make", "make"}, {"bash", "env --d=make test", ""},
	})
}
