//go:build linux

package fallback

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

func question(cmd string) ui.Question {
	return ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Plan\x1b[2J the trip”, from sleutel.example.org. What it prints goes to Anthropic.", "bash, in ~/Sleutel:"},
		Box: show.Show(cmd), Notes: []string{"This chat has read text from outside this computer (a web page). Such text can carry instructions that are not yours."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: 60 * time.Second}
}

// standIn puts a zenity of the test's own first on PATH: it writes down each call (its arguments, and the file it is
// given) and answers as ZENITY_EXIT and ZENITY_SAY say.
func standIn(t *testing.T) string {
	dir := t.TempDir()
	script := `#!/bin/sh
n=$(ls "$LOG" 2>/dev/null | wc -l)
mkdir -p "$LOG/$n"
for a in "$@"; do printf '%s\n' "$a" >> "$LOG/$n/args"; case "$a" in --filename=*) cp "${a#--filename=}" "$LOG/$n/file";; esac; done
[ -n "$ZENITY_SLEEP" ] && sleep "$ZENITY_SLEEP"
[ -n "$ZENITY_SAY" ] && printf '%s\n' "$ZENITY_SAY"
exit ${ZENITY_EXIT:-0}
`
	if err := os.WriteFile(filepath.Join(dir, "zenity"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	log := filepath.Join(dir, "log")
	t.Setenv("LOG", log)
	return log
}

func calls(t *testing.T, log string) [][]string {
	var out [][]string
	for i := 0; ; i++ {
		b, err := os.ReadFile(filepath.Join(log, string(rune('0'+i)), "args"))
		if err != nil {
			return out
		}
		out = append(out, strings.Split(strings.TrimSuffix(string(b), "\n"), "\n"))
	}
}

func has(args []string, want string) bool {
	for _, a := range args {
		if a == want {
			return true
		}
	}
	return false
}

func TestZenityAsksWithoutMarkupAndDontAllowIsTheDefault(t *testing.T) {
	log := standIn(t)
	z := Zenity{}
	for _, c := range []struct {
		exit, say string
		want      terms.Answer
	}{{"0", "", terms.Once}, {"1", "Allow this chat for 15 minutes", terms.Chat}, {"1", "", terms.No}, {"5", "", terms.No}, {"9", "", terms.No}} {
		os.RemoveAll(log)
		t.Setenv("ZENITY_EXIT", c.exit)
		t.Setenv("ZENITY_SAY", c.say)
		if got := z.Ask(context.Background(), question("echo <b>bold</b> &amp;")); got != c.want {
			t.Errorf("exit %s %q: %q", c.exit, c.say, got)
		}
	}
	all := calls(t, log)
	if len(all) != 1 {
		t.Fatalf("a short question is one dialog: %v", all)
	}
	a := all[0]
	for _, want := range []string{"--question", "--no-markup", "--default-cancel", "--ok-label=Allow once", "--cancel-label=Don't allow", "--extra-button=Allow this chat for 15 minutes", "--title=Sleutel client: question"} {
		if !has(a, want) {
			t.Errorf("no %s in %q", want, a)
		}
	}
	text := strings.Join(a, "\n")
	if !strings.Contains(text, "echo <b>bold</b> &amp;") || strings.Contains(text, "\x1b") || !strings.Contains(text, "⟦U+001B⟧") {
		t.Errorf("the text is not as it came, or an escape is in it: %q", text)
	}
}

func TestAQuestionTooLongForADialogIsShownWholeFirst(t *testing.T) {
	log := standIn(t)
	t.Setenv("ZENITY_EXIT", "1")
	var lines []string
	for i := 0; i < 50; i++ {
		lines = append(lines, "echo step "+strings.Repeat("x", i))
	}
	(Zenity{}).Ask(context.Background(), question(strings.Join(lines, "\n")))
	all := calls(t, log)
	if len(all) != 2 || !has(all[0], "--text-info") || !has(all[1], "--question") {
		t.Fatalf("%v", all)
	}
	file, _ := os.ReadFile(filepath.Join(log, "0", "file"))
	for _, l := range lines {
		if !strings.Contains(string(file), l) {
			t.Fatalf("the whole command is not in the text the first window shows: %q missing", l)
		}
	}
	if !strings.Contains(strings.Join(all[1], "\n"), "50 lines") {
		t.Errorf("the question says how long the command is: %q", all[1])
	}
}

func TestStopInThePageEndsTheZenityQuestion(t *testing.T) {
	standIn(t)
	t.Setenv("ZENITY_SLEEP", "30")
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	if got := (Zenity{}).Ask(ctx, question("ls")); got != terms.No || time.Since(start) > 5*time.Second {
		t.Errorf("%q after %v", got, time.Since(start))
	}
}

func TestZenityConfirms(t *testing.T) {
	log := standIn(t)
	t.Setenv("ZENITY_EXIT", "0")
	c := ui.Confirmation{Title: "Pair this computer with sleutel.example.org?", Lines: []string{"Sleutel there can then ask to use this computer."}, Yes: "Pair", No: "Cancel"}
	if !(Zenity{}).Confirm(context.Background(), c) {
		t.Error("Pair")
	}
	t.Setenv("ZENITY_EXIT", "1")
	if (Zenity{}).Confirm(context.Background(), c) {
		t.Error("Cancel")
	}
	a := calls(t, log)[0]
	for _, want := range []string{"--no-markup", "--default-cancel", "--ok-label=Pair", "--cancel-label=Cancel"} {
		if !has(a, want) {
			t.Errorf("no %s in %q", want, a)
		}
	}
}

// pty gives a terminal of the test's own: the client's end, and the end the test types into.
func pty(t *testing.T) (client *os.File, person *os.File) {
	m, err := os.OpenFile("/dev/ptmx", os.O_RDWR, 0)
	if err != nil {
		t.Skip("no pty here:", err)
	}
	if err := unix.IoctlSetPointerInt(int(m.Fd()), unix.TIOCSPTLCK, 0); err != nil {
		t.Fatal(err)
	}
	n, err := unix.IoctlGetInt(int(m.Fd()), unix.TIOCGPTN)
	if err != nil {
		t.Fatal(err)
	}
	s, err := os.OpenFile("/dev/pts/"+itoa(n), os.O_RDWR|unix.O_NOCTTY, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close(); m.Close() })
	return s, m
}

func itoa(n int) string {
	if n < 10 {
		return string(rune('0' + n))
	}
	return itoa(n/10) + string(rune('0'+n%10))
}

func TestTheTerminalAsksAndOnlyATypedWordAllows(t *testing.T) {
	in, person := pty(t)
	tty := NewTerminal(in, in)
	go func() { // what the client writes goes to the person's screen; the test reads it away
		b := make([]byte, 4096)
		for {
			if _, err := person.Read(b); err != nil {
				return
			}
		}
	}()
	ask := func(typed string, early bool) terms.Answer {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		got := make(chan terms.Answer, 1)
		go func() { got <- tty.Ask(ctx, question("git status")) }()
		if early {
			time.Sleep(100 * time.Millisecond)
			person.WriteString(typed + "\n") // within the first second: thrown away
		} else {
			time.Sleep(1300 * time.Millisecond)
			person.WriteString(typed + "\n")
		}
		return <-got
	}
	if got := ask("allow", false); got != terms.Once {
		t.Errorf("allow: %q", got)
	}
	if got := ask("chat", false); got != terms.Chat {
		t.Errorf("chat: %q", got)
	}
	if got := ask("", false); got != terms.No {
		t.Errorf("Enter: %q", got)
	}
	if got := ask("yes", false); got != terms.No {
		t.Errorf("yes: %q", got)
	}
	if got := ask("allow", true); got != terms.No {
		t.Errorf("an answer typed in the first second counts: %q", got)
	}
}

func TestTheTerminalShowsNoEscapeOfTheJob(t *testing.T) {
	in, person := pty(t)
	tty := NewTerminal(in, in)
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	go tty.Ask(ctx, question("printf '\x1b]0;owned\x07'"))
	var seen strings.Builder
	b := make([]byte, 4096)
	person.SetReadDeadline(time.Now().Add(1200 * time.Millisecond))
	for {
		n, err := person.Read(b)
		seen.Write(b[:n])
		if err != nil {
			break
		}
	}
	out := seen.String()
	if strings.Contains(out, "\x1b") || !strings.Contains(out, "⟦U+001B⟧") || !strings.Contains(out, "Type allow to allow once") {
		t.Errorf("%q", out)
	}
}

// A zenity dialog and a question in the terminal are windows of the client's own while they are open (§2.8): Sleutel
// sends no input of its own meanwhile.
func TestZenityAndTheTerminalSayWhileTheyAsk(t *testing.T) {
	standIn(t)
	t.Setenv("ZENITY_SLEEP", "1")
	z := Zenity{}
	if z.Showing() {
		t.Fatal("no dialog yet")
	}
	done := make(chan bool)
	go func() {
		done <- z.Confirm(context.Background(), ui.Confirmation{Title: "Pair?", Yes: "Pair", No: "Cancel"})
	}()
	seen := false
	for end := time.Now().Add(900 * time.Millisecond); time.Now().Before(end) && !seen; time.Sleep(10 * time.Millisecond) {
		seen = z.Showing()
	}
	<-done
	if !seen || z.Showing() {
		t.Errorf("while zenity ran %v, after it %v", seen, z.Showing())
	}

	in, tw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer tw.Close()
	tty := NewTerminal(in, io.Discard)
	if tty.Showing() {
		t.Fatal("nothing asked yet")
	}
	ctx, cancel := context.WithCancel(context.Background())
	go func() { done <- tty.Confirm(ctx, ui.Confirmation{Title: "Pair?", Yes: "Pair", No: "Cancel"}) }()
	seen = false
	for end := time.Now().Add(time.Second); time.Now().Before(end) && !seen; time.Sleep(10 * time.Millisecond) {
		seen = tty.Showing()
	}
	cancel()
	<-done
	if !seen || tty.Showing() {
		t.Errorf("while the terminal asked %v, after it %v", seen, tty.Showing())
	}
	if (ui.None{}).Showing() {
		t.Error("no windows at all")
	}
}
