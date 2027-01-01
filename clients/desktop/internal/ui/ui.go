// Package ui is the seam between the client and what the person at the device sees: the client's own windows that
// ask (questions, the confirmation of a wider term, pairing, Resume), notifications and the tray's line, and bringing
// the window to the front. The windows themselves are drawn per platform elsewhere; an answer counts only from real
// input at the device (DESIGN device-control §2.8). None is what a build without windows has: it asks nothing, so
// every answer is No.
package ui

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
)

// A Question about a job, as the client's own window shows it (§1.6).
type Question struct {
	Title   string     // Sleutel asks to run a command
	Lines   []string   // the lines above the box: the chat, where it runs
	Box     show.Shown // the command, as show() writes it
	Notes   []string   // in amber: what show() warns of, the risk list, what the chat has read
	Buttons []string   // Allow once, Allow this chat for 15 minutes, Don't allow (the default)
	Footer  string     // If you don't answer within 60 seconds, the answer is No.
	Timeout time.Duration
}

// A Confirmation is a yes-or-no question of the client's own window: pairing, a wider term, Resume.
type Confirmation struct {
	Title string
	Lines []string
	Yes   string
	No    string
}

// An Asker shows the client's own windows. Ask ends when ctx ends (Stop in the page: the window closes) and gives
// once, chat, no or timeout; Confirm gives true only when the person chose Yes there.
type Asker interface {
	Ask(ctx context.Context, q Question) terms.Answer
	Confirm(ctx context.Context, c Confirmation) bool
}

// A Shower says whether a window of its own is open now: a question, a confirmation, the pairing, Resume, the first-run
// screen, a zenity dialog or a question in the terminal. On a Wayland desktop the desktop's own input reaches the
// client's windows as the person's would, so nothing of Sleutel's is sent while one is open (§2.8, rule 1 on Wayland).
type Shower interface {
	Showing() bool
}

// Showing says whether an asker has a window of its own open now; one that cannot say is taken as having none.
func Showing(a Asker) bool {
	s, ok := a.(Shower)
	return ok && s.Showing()
}

// A Notifier shows notifications and keeps the tray's line.
type Notifier interface {
	Notify(text string)
	Status(text string)
}

// A Window is the client's window, brought to the front when the client is started a second time.
type Window interface{ Show() }

// None asks nothing (a No) and writes notifications to the terminal the client was started from.
type None struct{}

func (None) Ask(context.Context, Question) terms.Answer { return terms.No }
func (None) Confirm(context.Context, Confirmation) bool { return false }
func (None) Notify(text string)                         { fmt.Fprintln(os.Stderr, text) }
func (None) Status(string)                              {}
func (None) Show()                                      { fmt.Fprintln(os.Stderr, "Sleutel client was started again; this is its window.") }

// Showing: None has no windows.
func (None) Showing() bool { return false }

// Plain writes a line from outside the client (a chat's title, a server's name) with every character that is hard to
// see as a mark, so that a terminal or a dialog program shows it as it is and runs no escape sequence of it.
func Plain(s string) string { return show.Show(s).Text }

// HasBox says whether the question shows a text of the AI's (a command, typed text); a screenshot's shows none.
func (q Question) HasBox() bool { return q.Box.Text != "" || q.Box.Lines > 0 }

// Text is the question as plain text, for a dialog program or a terminal: every line as the window shows it, the
// command in a box with its line numbers, its size and the notes.
func (q Question) Text() string {
	var b strings.Builder
	b.WriteString(Plain(q.Title) + "\n")
	for _, l := range q.Lines {
		b.WriteString(Plain(l) + "\n")
	}
	if !q.HasBox() {
		for _, n := range q.Notes {
			b.WriteString("! " + Plain(n) + "\n")
		}
		return b.String()
	}
	lines := strings.Split(q.Box.Text, "\n")
	b.WriteString("┌──\n")
	for i, l := range lines {
		if len(lines) > 1 {
			fmt.Fprintf(&b, "│ %*d  %s\n", len(fmt.Sprint(len(lines))), i+1, l)
		} else {
			b.WriteString("│ " + l + "\n")
		}
	}
	b.WriteString("└──\n" + q.Box.Size() + "\n")
	for _, n := range q.Notes {
		b.WriteString("! " + Plain(n) + "\n")
	}
	return b.String()
}
