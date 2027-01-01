package terms

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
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
// grant is refused too since run 1c (before, "nice make" and the like were taken for 24 hours): the Terms page takes only
// the program itself, and its refusal names that program.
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
	for prefix, named := range map[string]string{"flock /tmp/lock make": "make", "timeout inf make": "make", "env -u HOME make": "make",
		"xargs -a list grep TODO": "grep TODO", "tmux new-session make": "make", "nice make": "make"} {
		if err := grant(prefix); err == nil || !strings.Contains(err.Error(), "List the program itself, as “"+named+"”, not what starts it.") {
			t.Errorf("a 20-hour grant of %q: %v", prefix, err)
		}
		if err := grant(named); err != nil {
			t.Errorf("a 20-hour grant of %q, which the refusal of %q names: %v", named, prefix, err)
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
		want := "cannot tell"
		if strings.HasPrefix(prefix, "env ") {
			want = "starts with env runwith, which can start any program, and its words do not say which."
		}
		if v := VerdictOf(prefix, "bash"); v.Verdict != "refuse" || !strings.Contains(v.Text, want) {
			t.Errorf("%q: %+v", prefix, v)
		}
	}
}

// Every program that runs what it is given and has an entry has an example, which starts with it, and what the example
// runs, read past it for certain, is a prefix the Terms page takes: a refusal whose words do not say what runs gives it
// as what to list instead. Before run 1c the example itself was taken (“nice make test”); now no prefix that starts
// with such a program is.
func TestWhatEveryExampleOfARefusalRunsIsTaken(t *testing.T) {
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
			words := PlainPrefix(ex, shell)
			if v := VerdictOf(ex, shell); v.Verdict != "refuse" || words == nil || programOf(words[0], shell) != p {
				t.Errorf("%s: the example of %s, %q: %+v", shell, prog, ex, v)
				continue
			}
			at, rest, _, ok := itself(words, shell)
			if !ok {
				if shell != "powershell" || p != "." { // . ./env.sh: PowerShell reads env.sh as env
					t.Errorf("%s: the example of %s, %q, does not say what it runs", shell, prog, ex)
				}
				continue
			}
			if what, _ := instead(words, at, rest, shell); VerdictOf(what, shell).Verdict == "refuse" || VerdictOf(what, shell).Verdict == "bad" {
				t.Errorf("%s: what the example of %s runs, %q: %+v", shell, prog, what, VerdictOf(what, shell))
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

// Every key of a job and a step in decide.json is one this client reads: a key it passed over (filesOpen, before the
// client read it) left the row deciding as if the key were not there, and the vectors then asked nothing of it.
func TestEveryKeyOfAJobOrStepOfTheVectorsIsRead(t *testing.T) {
	var v struct {
		Decide []struct {
			Name string
			Job  json.RawMessage
			Step json.RawMessage
		}
	}
	vectors(t, "decide.json", &v)
	for _, c := range v.Decide {
		for _, part := range []struct {
			raw  json.RawMessage
			into any
		}{{c.Job, &Job{}}, {c.Step, &Step{}}} {
			if len(part.raw) == 0 {
				continue
			}
			dec := json.NewDecoder(strings.NewReader(string(part.raw)))
			dec.DisallowUnknownFields()
			if err := dec.Decode(part.into); err != nil {
				t.Errorf("%s: %v", c.Name, err)
			}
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
	// A prefix whose program can run other programs (git, make, find) can become any command: 24 hours, as any command,
	// and the Terms page says why with the program's own text.
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+24*hour, "ls", "git status") }); err != nil {
		t.Errorf("git status for 24 hours: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+25*hour, "ls", "git status") }); err == nil || err.Error() != "“git status” can run programs that Git's settings name (aliases, hooks, a pager), and those settings can be changed by other commands. At most 24 hours." {
		t.Errorf("git status for more than 24 hours: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Screen = standing(now, now+25*hour) }); err == nil {
		t.Error("the screen for more than 24 hours")
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+hour, "python") }); err == nil || !strings.Contains(err.Error(), "which can start any program") {
		t.Errorf("a prefix that runs anything: %v", err)
	}
	// A prefix that does not name the program itself is refused with its own text at any length, also past 24 hours.
	if err := ok(func(f *File) { f.Terms.Commands = standing(now, now+30*24*hour, "ls", "nice make") }); err == nil || !strings.Contains(err.Error(), "as “make”, not what starts it") {
		t.Errorf("nice make for 30 days: %v", err)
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
	// The Terms page stamps a grant with the time it is given: a grant of commands set more than a minute after now was
	// not given now (a request made by hand, or a clock set back since), and Files' writes would never reach it.
	if err := ok(func(f *File) { f.Terms.Commands = standing(now+60e3, now+hour, "ls") }); err != nil {
		t.Errorf("a grant of commands set a minute ahead: %v", err)
	}
	if err := ok(func(f *File) { f.Terms.Commands = standing(now+60e3+1, now+hour, "ls") }); err == nil || err.Error() != "“Allow without asking” for Run commands was given at a time that has not come yet on this computer's clock. Give it a new end time." {
		t.Errorf("a grant of commands set more than a minute ahead: %v", err)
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
// is refused whatever it names after it: the Terms page takes only the program itself. The refusal names what it runs
// when its words say it ("nice make" names make, "python manage.py check" names ./manage.py check, the script as a file
// of the working folder), else an example; "sudo apt update" names nothing, as every command that runs as administrator
// is asked about. Before run 1c it took the verdict of what it runs, so "nice make" was taken for 24 hours and "env sh
// build.sh" or "python manage.py check" too.
func TestAProgramThatRunsWhatItIsGivenIsRefusedAndNamesWhatItRuns(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "env sh", ""}, {"bash", "nice bash", ""}, {"bash", "setpriv bash", ""}, {"bash", "xterm -e sh", ""}, {"bash", "timeout 5 sh", ""},
		{"bash", "xargs sh", ""}, {"bash", "env python3", ""}, {"bash", "nohup sh", ""}, {"bash", "env FOO=1 bash", ""}, {"bash", "nice -n 10 env sh", ""},
		{"bash", "sudo -u alice bash", ""}, {"bash", "flock /tmp/lock sh", ""}, {"bash", "chroot / sh", ""}, {"bash", "xvfb-run tmux", ""}, {"bash", "bash -c sh", ""},
		{"bash", "nice make", "make"}, {"bash", "xterm -e make", "make"}, {"bash", "env make test", "make test"}, {"bash", "timeout 10 npm test", "npm test"},
		{"bash", "python -m pip install", "pip install"}, {"bash", "env sh build.sh", "./build.sh"}, {"bash", "sudo apt update", ""},
		{"bash", "python manage.py check", "./manage.py check"}, {"bash", "xargs grep TODO", "grep TODO"}, {"bash", "bash build.sh", "./build.sh"},
	})
	if v := VerdictOf("env sh", "bash"); v.Text != "“env sh” starts with env sh, which can start any program, and its words do not say which. List the program itself, for example “./build.sh”, not what starts it." {
		t.Errorf("the refusal of env sh: %q", v.Text)
	}
	if v := VerdictOf("env python3", "bash"); v.Text != "“env python3” starts with env python3, which can start any program, and its words do not say which. List the program itself, for example “./manage.py check”, not what starts it." {
		t.Errorf("the refusal of env python3: %q", v.Text)
	}
}

// The text of a widening refused while Sleutel is busy here names the stop key of this computer: Control+Option+
// Shift+Esc on a Mac, Ctrl+Alt+Shift+Esc on Linux and Windows (§1.8).
func TestTheBusyTextNamesTheStopKeyOfThisComputer(t *testing.T) {
	if got := BusyText("Control+Option+Shift+Esc"); got != "Wait until Sleutel is done here (or stop it with Control+Option+Shift+Esc), then change this." {
		t.Errorf("a Mac: %q", got)
	}
	if ErrBusy.Error() != BusyText(stopKey) {
		t.Errorf("this computer's: %q", ErrBusy)
	}
}

// A folder of Files added widens the terms, whatever Files allows now, and only the client's own window may add it; a
// folder removed narrows them, from anywhere (P11). The window names the folder and its path, as only it shows paths.
func TestAFolderOfFilesAddedWidensAndOneRemovedNarrows(t *testing.T) {
	Zone = time.UTC
	now := time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC).UnixMilli()
	a := Defaults()
	docs := Folder{Name: "Documents", Path: "/home/ann/Documents"}
	b := a.Clone()
	b.Settings.Folders = []Folder{docs}
	if !Widens(a, b, now) || Widens(b, a, now) {
		t.Errorf("added %v, removed %v", Widens(a, b, now), Widens(b, a, now))
	}
	if ch := Changes(a, b, now); len(ch) != 1 || ch[0].Line(Window) != "Folders of Files: none → Documents (in this window)" {
		t.Errorf("%v", ch)
	}
	if got := Confirmation(a, b, now); got != "Let Sleutel read and write files in the folder “Documents” (/home/ann/Documents) when Files allows it?" {
		t.Errorf("%q", got)
	}
	// Two folders swapped for one other is still a widening: the new one was never chosen.
	c := a.Clone()
	c.Settings.Folders = []Folder{{Name: "Projects", Path: "/home/ann/Projects"}}
	if !Widens(b, c, now) {
		t.Error("another folder in place of one")
	}
	// Under a standing grant the window says who can then use the folder while the person is away.
	d := b.Clone()
	d.Terms.Files = Grant{Scope: Allow, Set: now, Until: now + 24*hour}
	e := d.Clone()
	e.Settings.Folders = append(e.Settings.Folders, Folder{Name: "Projects", Path: "/home/ann/Projects"})
	if got := Confirmation(d, e, now); !strings.Contains(got, "“Projects” (/home/ann/Projects)") ||
		!strings.Contains(got, "Anyone who can use your Sleutel account can then read and write files there while you are away.") || strings.Contains(got, "“Documents”") {
		t.Errorf("%q", got)
	}
	if err := MayWiden(CommandLine, Activity{}, now); err == nil {
		t.Error("the command line adds a folder")
	}
	// What the terms file may hold: a name and a whole path each, no name twice, at most 20 folders.
	for name, fs := range map[string][]Folder{
		"no name":       {{Name: "", Path: "/home/ann/Documents"}},
		"no whole path": {{Name: "Documents", Path: "Documents"}},
		"a name twice":  {docs, {Name: "Documents", Path: "/home/ann/Other/Documents"}},
		"too many":      slices.Repeat([]Folder{docs}, 21),
	} {
		s := a.Settings
		s.Folders = fs
		if ValidateSettings(s) == nil {
			t.Errorf("%s is taken", name)
		}
	}
	s := a.Settings
	s.Folders = []Folder{docs, {Name: "C:", Path: `C:\`}}
	if err := ValidateSettings(s); err != nil {
		t.Errorf("%v", err)
	}
}
