package terms

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func vectors(t *testing.T, name string, into any) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", name))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, into); err != nil {
		t.Fatal(err)
	}
}

func TestEveryPlainCaseOfTheVectors(t *testing.T) {
	var v struct {
		Plain []struct {
			Shell, Prefix, Command, Why string
			Match                       bool
		}
	}
	vectors(t, "decide.json", &v)
	if len(v.Plain) < 40 {
		t.Fatal("too few cases")
	}
	for _, c := range v.Plain {
		if PlainPrefix(c.Prefix, c.Shell) == nil {
			t.Errorf("%s: the prefix %q is not plain words", c.Shell, c.Prefix)
		}
		if got := Matches(c.Prefix, c.Command, c.Shell); got != c.Match {
			t.Errorf("%s: %q / %q: got %v, want %v (%s)", c.Shell, c.Prefix, c.Command, got, c.Match, c.Why)
		}
	}
}

func TestEveryPrefixVerdictOfTheVectors(t *testing.T) {
	var v struct {
		Prefixes []struct{ Shell, Prefix, Verdict, Text string }
	}
	vectors(t, "decide.json", &v)
	for _, c := range v.Prefixes {
		got := VerdictOf(c.Prefix, c.Shell)
		if got.Verdict != c.Verdict || (c.Text != "" && got.Text != c.Text) {
			t.Errorf("%s: %q: got %+v, want %s %q", c.Shell, c.Prefix, got, c.Verdict, c.Text)
		}
	}
}

// A program that runs what it is given, followed only by its operand or an option's value, names nothing that it runs:
// a standing grant with such a prefix ran any command placed after it without a question. With what it runs named, the
// grant is taken as before.
func TestAGrantOfAWrapperFollowedOnlyByItsOperandOrAnOptionsValueIsRefused(t *testing.T) {
	now := int64(1_800_000_000_000)
	grant := func(prefix string) error {
		f := Defaults()
		f.Settings.Shell = "/bin/bash"
		f.Terms.Commands = Grant{Scope: Allow, Prefixes: []string{prefix}, Set: now, Until: now + 20*3600e3}
		return Validate(f, now)
	}
	for _, c := range [][2]string{
		{"flock /tmp/lock", "flock /tmp/lock bash /tmp/x.sh"}, {"timeout inf", "timeout inf python3 /tmp/x.py"},
		{"timeout 1e3", "timeout 1e3 sh /tmp/x.sh"}, {"taskset 0x1", "taskset 0x1 bash /tmp/x.sh"}, {"chroot /", "chroot / sh /tmp/x.sh"},
		{"env -u HOME", "env -u HOME sh /tmp/x.sh"}, {"xargs -a list", "xargs -a list sh /tmp/x.sh"}, {"sg users", "sg users /tmp/x.sh"},
		{"screen -S work", "screen -S work bash /tmp/x.sh"}, {"tmux new-session", "tmux new-session bash /tmp/x.sh"},
		{"sudo -u root", "sudo -u root sh /tmp/x.sh"}, {"bash +o posix", "bash +o posix -c /tmp/x.sh"},
	} {
		if v := VerdictOf(c[0], "bash"); v.Verdict != "refuse" {
			t.Errorf("%q: %s, want refuse", c[0], v.Verdict)
		}
		if grant(c[0]) == nil {
			t.Errorf("a 20-hour grant of %q was taken: it runs %q without a question", c[0], c[1])
		}
	}
	for _, prefix := range []string{"flock /tmp/lock make", "timeout inf make", "env -u HOME make", "xargs -a list grep TODO", "tmux new-session make", "nice make"} {
		if err := grant(prefix); err != nil {
			t.Errorf("a 20-hour grant of %q: %v", prefix, err)
		}
	}
}

// A program put on the refuse list with no entry under wrappers is refused whatever follows it, and the Terms page says
// that it cannot tell what it runs.
func TestAProgramOfTheRefuseListWithNoEntryIsRefusedWhateverFollows(t *testing.T) {
	saved := runsAnything
	t.Cleanup(func() { runsAnything = saved })
	more := saved
	more.Refuse = map[string][]string{}
	for k, v := range saved.Refuse {
		more.Refuse[k] = append([]string(nil), v...)
	}
	more.Refuse["posix"] = append(more.Refuse["posix"], "runwith")
	runsAnything = more
	for _, prefix := range []string{"runwith make test", "runwith -x make", "runwith /tmp/lock make", "env runwith make"} {
		if v := VerdictOf(prefix, "bash"); v.Verdict != "refuse" || !strings.Contains(v.Text, "cannot tell") {
			t.Errorf("%q: %+v", prefix, v)
		}
	}
}

// The example a refusal gives is a prefix the Terms page takes, for every program that runs what it is given and has
// an entry.
func TestEveryExampleOfARefusalIsTaken(t *testing.T) {
	for _, shell := range []string{"bash", "powershell", "cmd"} {
		for _, prog := range runsAnything.Refuse[family(shell)] {
			p := programOf(prog, shell)
			if _, ok := entryOf(p, shell); !ok {
				continue
			}
			ex := runsAnything.Examples[p]
			if ex == "" {
				t.Errorf("%s: no example for %s", shell, prog)
				continue
			}
			if v := VerdictOf(ex, shell); v.Verdict == "refuse" || v.Verdict == "bad" {
				t.Errorf("%s: the example of %s, %q: %+v", shell, prog, ex, v)
			}
		}
	}
}

type decideCase struct {
	Name   string
	Terms  Terms
	Grants []ChatGrant
	Job    Job
	Step   Step
	Now    int64
	Out    Decision
}

func TestEveryDecideRowOfTheVectors(t *testing.T) {
	var v struct{ Decide []decideCase }
	vectors(t, "decide.json", &v)
	if len(v.Decide) < 40 {
		t.Fatal("too few rows")
	}
	seen := map[string]bool{}
	for _, c := range v.Decide {
		got := Decide(c.Terms, c.Grants, c.Job, c.Step, c.Now)
		if got != c.Out {
			t.Errorf("%s: got %+v, want %+v", c.Name, got, c.Out)
		}
		seen[got.Result+":"+got.Reason+got.Via] = true
	}
	for _, want := range []string{"refuse:paused", "refuse:cloned", "refuse:off", "refuse:terminal", "refuse:locked", "refuse:secure-desktop", "refuse:elevated", "refuse:blanked",
		"refuse:own", "refuse:not-in-apps", "refuse:changed", "allow:standing", "allow:chat", "ask:"} {
		if !seen[want] {
			t.Errorf("no row gives %s", want)
		}
	}
}

func TestEveryBatchCaseOfTheVectors(t *testing.T) {
	var v struct {
		Cases []struct {
			Name      string
			Decisions []Decision
			Answer    string
			Out       BatchPlan
		}
	}
	vectors(t, "batch.json", &v)
	if len(v.Cases) < 6 {
		t.Fatal("too few cases")
	}
	for _, c := range v.Cases {
		got := Batch(c.Decisions, Answer(c.Answer))
		if got.Question == nil {
			got.Question = []int{}
		}
		if !reflect.DeepEqual(got, c.Out) {
			t.Errorf("%s: got %+v, want %+v", c.Name, got, c.Out)
		}
	}
}

func TestEveryRiskCaseOfTheVectors(t *testing.T) {
	var v struct {
		Cases []struct {
			Shell, Command string
			Reasons        []string
		}
	}
	vectors(t, "risk.json", &v)
	for _, c := range v.Cases {
		got := RisksOf(c.Command, c.Shell)
		ids := []string{}
		for _, r := range got {
			ids = append(ids, r.ID)
		}
		if !reflect.DeepEqual(ids, c.Reasons) {
			t.Errorf("%s: %q: got %v, want %v", c.Shell, c.Command, ids, c.Reasons)
		}
	}
	if q := RiskLine(RisksOf("crontab -e", "bash")); q != "Sleutel asks although you allowed commands, because this command changes what starts on its own." {
		t.Errorf("the question's line: %q", q)
	}
}

// A chat grant is kept in memory for one chat and one kind, until its end; Stop and Pause end every one.
func TestChatGrantsPerChatAndKindAndTheirEnd(t *testing.T) {
	g := &Grants{}
	g.Add("c1", Commands, 1000, 15*time.Minute)
	if got := g.List(2000); len(got) != 1 || got[0] != (ChatGrant{Chat: "c1", Kind: "commands", Until: 1000 + 15*60e3}) {
		t.Errorf("as decide reads them: %+v", got)
	}
	if g.Holds("c2", Commands, 2000) || g.Holds("c1", Screen, 2000) {
		t.Error("only for its chat and its kind")
	}
	if !g.Holds("c1", Commands, 1000+14*60e3) || g.Holds("c1", Commands, 1000+15*60e3) {
		t.Error("a 15 minute grant holds for 15 minutes")
	}
	if len(g.List(1000)) != 0 {
		t.Error("a grant that ended is gone")
	}
	g.Add("c1", Commands, 1000, 15*time.Minute)
	g.EndAll()
	if g.Holds("c1", Commands, 2000) {
		t.Error("Stop ends every chat grant")
	}
	g.Add("", Commands, 1000, time.Minute)
	if g.Holds("", Commands, 2000) {
		t.Error("a job with no chat id gets no chat grant")
	}
}

func TestNewTermsStartWithEverythingOff(t *testing.T) {
	f := Defaults()
	for _, k := range Kinds {
		if f.Terms.Of(k).Scope != Off {
			t.Errorf("%s is %s", k, f.Terms.Of(k).Scope)
		}
	}
	if f.Settings.QuestionSeconds != 60 || f.Settings.ChatMinutes != 15 || !f.Settings.HideSecrets || !f.Settings.StartAtSignIn || f.Settings.LogDays != 30 {
		t.Errorf("the defaults of §1.9: %+v", f.Settings)
	}
}

const hour = int64(3600e3)

func standing(set, until int64, prefixes ...string) Grant {
	return Grant{Scope: Allow, Set: set, Until: until, Prefixes: prefixes}
}

// What only the client's own window may do, and what the command line, the Terms page and a file can do at once.
func TestWhatWidensAndWhatNarrows(t *testing.T) {
	now := int64(1766650000000)
	base := Defaults()
	base.Terms.Commands = standing(now, now+20*hour, "git status", "git log")
	cases := []struct {
		name   string
		change func(f *File)
		widens bool
	}{
		{"Off to Ask", func(f *File) { f.Terms.Screen.Scope = Ask }, true},
		{"Allow to Ask", func(f *File) { f.Terms.Commands = Grant{Scope: Ask} }, false},
		{"Allow to Off", func(f *File) { f.Terms.Commands = Grant{Scope: Off} }, false},
		{"an earlier end", func(f *File) { f.Terms.Commands.Until = now + hour }, false},
		{"a later end", func(f *File) { f.Terms.Commands.Until = now + 23*hour }, true},
		{"a prefix removed", func(f *File) { f.Terms.Commands.Prefixes = []string{"git status"} }, false},
		{"a new prefix", func(f *File) { f.Terms.Commands.Prefixes = []string{"git status", "git push"} }, true},
		{"every prefix removed, which means any command", func(f *File) { f.Terms.Commands.Prefixes = nil }, true},
		{"Pause", func(f *File) { f.Terms.Paused = true }, false},
		{"a shorter question time", func(f *File) { f.Settings.QuestionSeconds = 30 }, false},
		{"a longer question time", func(f *File) { f.Settings.QuestionSeconds = 120 }, true},
		{"a longer chat grant", func(f *File) { f.Settings.ChatMinutes = 60 }, true},
		{"a shorter chat grant", func(f *File) { f.Settings.ChatMinutes = 5 }, false},
		{"a blanked app added", func(f *File) { f.Settings.Blanked = []string{"1Password"} }, false},
		{"hiding keys turned off", func(f *File) { f.Settings.HideSecrets = false }, true},
		{"typed text left out of the log", func(f *File) { f.Settings.LeaveTypedOut = true }, true},
		{"another working folder", func(f *File) { f.Settings.Workdir = "~/elsewhere" }, true},
		{"not staying connected", func(f *File) { f.Settings.StayConnected = false }, false},
	}
	for _, c := range cases {
		next := base.Clone()
		c.change(&next)
		if got := Widens(base, next, now); got != c.widens {
			t.Errorf("%s: widens %v, want %v (%v)", c.name, got, c.widens, Changes(base, next, now))
		}
	}
	paused := base.Clone()
	paused.Terms.Paused = true
	if !Widens(paused, base, now) {
		t.Error("Resume widens")
	}
	if Widens(base, base.Clone(), now) || len(Changes(base, base.Clone(), now)) != 0 {
		t.Error("nothing changed")
	}
	removed := base.Clone()
	removed.Settings.Blanked = []string{"1Password"}
	if !Widens(removed, base, now) {
		t.Error("removing a blanked app widens")
	}
}

func TestWideningIsRefusedFromTheCommandLineWhileAJobRunsWithin30SecondsAfterAndWhileProgramsAreLeftRunning(t *testing.T) {
	now := int64(1766650000000)
	if err := MayWiden(CommandLine, Activity{}, now); err == nil || err.Error() != "Widen the terms in the client's window." {
		t.Errorf("from the command line: %v", err)
	}
	if err := MayWiden(TermsFile, Activity{}, now); err == nil {
		t.Error("a file never widens")
	}
	busy := "Wait until Sleutel is done here (or stop it with Ctrl+Alt+Shift+Esc), then change this."
	for name, a := range map[string]Activity{
		"while a job runs":                {Running: true},
		"within 30 seconds after one":     {LastEnd: now - 29e3},
		"while programs are left running": {Left: 1},
	} {
		if err := MayWiden(Window, a, now); err == nil || err.Error() != busy {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := MayWiden(Window, Activity{LastEnd: now - 30e3}, now); err != nil {
		t.Errorf("30 seconds after the last job, the window may widen: %v", err)
	}
	if err := MayWiden(TermsPage, Activity{}, now); err != nil {
		t.Errorf("the Terms page may ask the window to widen: %v", err)
	}
}

func TestTheLongestEndOfAStandingGrantPerKindAndTheTermsPageRefusals(t *testing.T) {
	now := int64(1766650000000)
	ok := func(f func(*File)) error { x := Defaults(); f(&x); return Validate(x, now) }
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+24*hour) }); err != nil {
		t.Errorf("any command for 24 hours: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+25*hour) }); err == nil {
		t.Error("any command for more than 24 hours")
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+30*24*hour, "ls", "du -sh") }); err != nil {
		t.Errorf("listed prefixes for 30 days: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+31*24*hour, "ls") }); err == nil {
		t.Error("listed prefixes for more than 30 days")
	}
	// A prefix whose program can run other programs (git, make, find) can become any command: 24 hours, as any command.
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+24*hour, "ls", "git status") }); err != nil {
		t.Errorf("git status for 24 hours: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+25*hour, "ls", "git status") }); err == nil || !strings.Contains(err.Error(), "can become any command. At most 24 hours.") {
		t.Errorf("git status for more than 24 hours: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Screen = standing(now, now+25*hour) }); err == nil {
		t.Error("the screen for more than 24 hours")
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+hour, "python") }); err == nil || !strings.Contains(err.Error(), "runs whatever it is given") {
		t.Errorf("a prefix that runs anything: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+hour, "git status; rm") }); err == nil {
		t.Error("a prefix that is not plain words")
	}
	if err := ok(func(f *File) { f.Terms.Input = standing(now, now+hour) }); err == nil || err.Error() != "Allow See the screen as well, or the AI cannot see where to click." {
		t.Errorf("input without the screen: %v", err)
	}
	if err := ok(func(f *File) { f.Settings.QuestionSeconds = 10 }); err == nil {
		t.Error("a question time under 30 seconds")
	}
	if err := ok(func(f *File) { f.Settings.ChatMinutes = 20 }); err == nil {
		t.Error("a chat grant of other than 5, 15 or 60 minutes")
	}
}

func TestAChangeIsWrittenAsTheLogSaysIt(t *testing.T) {
	Zone = time.UTC
	now := time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC).UnixMilli()
	until := time.Date(2026, 12, 25, 18, 0, 0, 0, time.UTC).UnixMilli()
	a := Defaults()
	a.Terms.Commands = Grant{Scope: Ask}
	b := a.Clone()
	b.Terms.Commands = standing(now, until)
	ch := Changes(a, b, now)
	if len(ch) != 1 || ch[0].Line(Window) != "Run commands: Ask every time → Allow without asking until Fri 18:00 (in this window)" {
		t.Errorf("%v", ch)
	}
	c := b.Clone()
	c.Terms.Commands.Prefixes = []string{"git status"}
	if got := Confirmation(b, c, now); got != "" {
		t.Errorf("fewer commands is no widening, and the window asks nothing: %q", got)
	}
	if got := Confirmation(a, c, now); !strings.Contains(got, "Allow Sleutel to run commands that start with “git status” without asking, until Fri 18:00?") ||
		!strings.Contains(got, "Anyone who can use your Sleutel account can then run them here while you are away.") {
		t.Errorf("the confirmation of §1.9: %q", got)
	}
	d := a.Clone()
	d.Terms.Commands = Grant{Scope: Off}
	if ch := Changes(a, d, now); len(ch) != 1 || ch[0].Line(CommandLine) != "Run commands: Ask every time → Off (from the command line)" {
		t.Errorf("%v", ch)
	}
}

// A program that runs what it is given (env, nice, setpriv, xterm -e, timeout, sudo -u alice, flock FILE, chroot DIR …)
// takes the verdict of what it runs: "env sh" is as wide as "sh", and "nice make" warns as "make" does. Every named word
// after it counts as what it may run, since an option can take a word of its own (sudo -u alice bash).
func TestAProgramThatRunsWhatItIsGivenTakesTheVerdictOfWhatItRuns(t *testing.T) {
	for _, c := range []struct{ prefix, verdict, text string }{
		{"env sh", "refuse", "“env sh” runs whatever it is given. Name what it runs too, as “env sh build.sh”."},
		{"nice bash", "refuse", ""}, {"setpriv bash", "refuse", ""}, {"xterm -e sh", "refuse", ""}, {"timeout 5 sh", "refuse", ""},
		{"xargs sh", "refuse", ""}, {"env python3", "refuse", "“env python3” runs whatever it is given. Name what it runs too, as “env python manage.py check”."},
		{"nohup sh", "refuse", ""}, {"env FOO=1 bash", "refuse", ""}, {"nice -n 10 env sh", "refuse", ""}, {"sudo -u alice bash", "refuse", ""},
		{"flock /tmp/lock sh", "refuse", ""}, {"chroot / sh", "refuse", ""}, {"xvfb-run tmux", "refuse", ""}, {"bash -c sh", "refuse", ""},
		{"nice make", "warn", "“nice make” runs what the Makefile says, and that file can be changed by other commands."},
		{"xterm -e make", "warn", ""}, {"env make test", "warn", ""}, {"timeout 10 npm test", "warn", ""}, {"python -m pip install", "warn", ""},
		{"env sh build.sh", "ok", ""}, {"sudo apt update", "ok", ""}, {"python manage.py check", "ok", ""}, {"xargs grep TODO", "ok", ""}, {"bash build.sh", "ok", ""},
	} {
		got := VerdictOf(c.prefix, "bash")
		if got.Verdict != c.verdict || (c.text != "" && got.Text != c.text) {
			t.Errorf("%q: got %+v, want %s %q", c.prefix, got, c.verdict, c.text)
		}
	}
	// The Terms page refuses such a prefix, and none of them lasts 30 days.
	now := int64(1766650000000)
	for _, p := range []string{"env sh", "nice bash", "setpriv bash", "xterm -e sh", "env python3"} {
		f := Defaults()
		f.Terms.Commands = standing(now, now+20*hour, p)
		if err := Validate(f, now); err == nil || !strings.Contains(err.Error(), "runs whatever it is given") {
			t.Errorf("a standing grant for %q: %v", p, err)
		}
		if LongPrefix(p, "bash") {
			t.Errorf("%q may last 30 days", p)
		}
	}
	for _, p := range []string{"nice make", "env make test", "xterm -e make"} {
		if LongPrefix(p, "bash") {
			t.Errorf("%q may last 30 days", p)
		}
	}
}
