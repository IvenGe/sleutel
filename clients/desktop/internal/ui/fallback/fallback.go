//go:build linux || darwin

// Package fallback asks where the client cannot draw a window of its own (DESIGN device-control §6.1): with zenity,
// without markup and with Don't allow as the default, on a desktop with no X server at all (a Wayland session
// without XWayland); else in the terminal the client runs in. A dialog program and a terminal cannot tell the
// person's input from a program's the way the client's own window does; on Wayland no other program can send input
// to another window without the desktop's own dialog, and a terminal answers only to a typed word. The Mac client asks
// in its terminal too until its own windows come (term_darwin.go).
package fallback

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// LongLines is how long a question may be before zenity shows the whole command in a window of its own first.
const LongLines = 15

// Zenity asks through zenity.
type Zenity struct{}

// zenityOpen counts the zenity dialogs open now: one process of the client's at a time asks, but a confirmation of the
// Terms page can come while a question is open.
var zenityOpen atomic.Int32

// Showing says whether a zenity dialog of the client's is open now (§2.8).
func (Zenity) Showing() bool { return zenityOpen.Load() > 0 }

// HasZenity says whether zenity is there.
func HasZenity() bool {
	_, err := exec.LookPath("zenity")
	return err == nil
}

func zenity(ctx context.Context, args ...string) (int, string) {
	zenityOpen.Add(1)
	defer zenityOpen.Add(-1)
	cmd := exec.CommandContext(ctx, "zenity", args...)
	cmd.WaitDelay = time.Second
	out, err := cmd.Output()
	var ee *exec.ExitError
	switch {
	case err == nil:
		return 0, strings.TrimSpace(string(out))
	case errors.As(err, &ee) && ctx.Err() == nil:
		return ee.ExitCode(), strings.TrimSpace(string(out))
	}
	return -1, ""
}

func (Zenity) Ask(ctx context.Context, q ui.Question) terms.Answer {
	text := q.Text()
	if q.Box.Lines > LongLines || len(text) > 3000 {
		// The whole command first, in a box that scrolls; its only button closes it.
		f, err := os.CreateTemp("", "sleutel-question-")
		if err != nil {
			return terms.No
		}
		defer os.Remove(f.Name())
		f.WriteString(text)
		f.Close()
		if code, _ := zenity(ctx, "--text-info", "--title=Sleutel client: the whole command", "--filename="+f.Name(), "--width=820", "--height=560", "--ok-label=Close", "--cancel-label=Close"); code < 0 {
			return terms.No
		}
		text = ui.Plain(q.Title) + "\n" + strings.Join(plainAll(q.Lines), "\n") + "\nThe whole command was shown in the window before this one: " + q.Box.Size() + ".\n"
		for _, n := range q.Notes {
			text += "! " + ui.Plain(n) + "\n"
		}
	}
	args := []string{"--question", "--no-markup", "--default-cancel", "--title=Sleutel client: question", "--width=720", "--text=" + text + "\n" + q.Footer}
	if len(q.Buttons) == 3 {
		args = append(args, "--ok-label="+q.Buttons[0], "--cancel-label="+q.Buttons[2], "--extra-button="+q.Buttons[1])
	}
	code, said := zenity(ctx, args...)
	switch {
	case code == 0:
		return terms.Once
	case code == 1 && len(q.Buttons) == 3 && said == q.Buttons[1]:
		return terms.Chat
	}
	return terms.No
}

func plainAll(xs []string) []string {
	out := make([]string, len(xs))
	for i, x := range xs {
		out[i] = ui.Plain(x)
	}
	return out
}

func (Zenity) Confirm(ctx context.Context, c ui.Confirmation) bool {
	text := ui.Plain(c.Title) + "\n\n" + strings.Join(plainAll(c.Lines), "\n")
	code, _ := zenity(ctx, "--question", "--no-markup", "--default-cancel", "--title=Sleutel client", "--width=640", "--text="+text, "--ok-label="+c.Yes, "--cancel-label="+c.No)
	return code == 0
}

// A Terminal asks in the terminal the client was started in: it shows the question as plain text (every character
// that is hard to see as a mark, so that no escape sequence of a job reaches the terminal) and takes only a typed
// word as an answer. What was typed before the question, or within its first second, is thrown away; Enter alone is
// Don't allow.
type Terminal struct {
	in    *os.File
	out   io.Writer
	lines chan string
	once  sync.Once
	mu    sync.Mutex // one question at a time
	// asking: a question or a confirmation is open in the terminal now.
	asking atomic.Bool
}

func NewTerminal(in *os.File, out io.Writer) *Terminal {
	return &Terminal{in: in, out: out, lines: make(chan string, 16)}
}

// IsTerminal says whether f is a terminal.
func IsTerminal(f *os.File) bool {
	return isTerm(int(f.Fd()))
}

func (t *Terminal) read() {
	r := bufio.NewReader(t.in)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			close(t.lines)
			return
		}
		select {
		case t.lines <- strings.TrimSpace(line):
		default:
		}
	}
}

// forget throws away what was typed so far: what the terminal holds, and lines read already.
func (t *Terminal) forget() {
	flushInput(int(t.in.Fd()))
	for {
		select {
		case <-t.lines:
		default:
			return
		}
	}
}

// word waits for a typed line after the first second.
func (t *Terminal) word(ctx context.Context) (string, bool) {
	t.once.Do(func() { go t.read() })
	t.forget()
	select {
	case <-ctx.Done():
		return "", false
	case <-time.After(time.Second):
	}
	t.forget()
	select {
	case <-ctx.Done():
		return "", false
	case l, ok := <-t.lines:
		return strings.ToLower(l), ok
	}
}

// Showing says whether a question of the client's is open in the terminal now (§2.8).
func (t *Terminal) Showing() bool { return t.asking.Load() }

func (t *Terminal) Ask(ctx context.Context, q ui.Question) terms.Answer {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.asking.Store(true)
	defer t.asking.Store(false)
	fmt.Fprint(t.out, "\n"+q.Text())
	if len(q.Buttons) == 3 {
		fmt.Fprintf(t.out, "Type allow to allow once, or chat to %s. Anything else, or Enter alone, is %s.\n", strings.ToLower(q.Buttons[1][:1])+q.Buttons[1][1:], q.Buttons[2])
	}
	fmt.Fprintf(t.out, "%s\n> ", q.Footer)
	w, ok := t.word(ctx)
	if !ok {
		fmt.Fprintln(t.out, "\n(no answer)")
		return terms.No
	}
	switch w {
	case "allow":
		return terms.Once
	case "chat":
		if len(q.Buttons) == 3 {
			return terms.Chat
		}
	}
	return terms.No
}

func (t *Terminal) Confirm(ctx context.Context, c ui.Confirmation) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.asking.Store(true)
	defer t.asking.Store(false)
	yes := strings.ToLower(strings.Fields(c.Yes)[0])
	fmt.Fprintf(t.out, "\n%s\n", ui.Plain(c.Title))
	for _, l := range c.Lines {
		fmt.Fprintln(t.out, ui.Plain(l))
	}
	fmt.Fprintf(t.out, "Type %s to %s. Anything else, or Enter alone, is %s.\n> ", yes, strings.ToLower(c.Yes), c.No)
	w, ok := t.word(ctx)
	return ok && w == yes
}
