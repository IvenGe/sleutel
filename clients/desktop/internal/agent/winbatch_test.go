//go:build linux

// The batch on a Windows desktop (DESIGN device-control §2.3, §2.7, §6.3), with windows as the Windows client names
// them (screen.WinWindows): a click or typing that would reach a window running as administrator is refused as
// elevated, nothing is sent while Windows shows its secure desktop, a console window is a terminal whatever program it
// runs, and the question names each app by its program. The agent decides the same on every platform; these tests run
// with the agent's other tests and their pretend screen, here on Linux.
package agent

import (
	"image"
	"slices"
	"strings"
	"testing"

	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
)

// winDesk is the pretend screen with a desktop that can be the secure one.
type winDesk struct {
	*desk
	secure bool
}

func (d winDesk) Secure() bool { return d.secure }

// The windows of a pretend Windows desktop: Chrome over the middle, Task Manager run as administrator at the top
// right, and a console window of Python at the bottom left.
var (
	chrome  = screen.Window{ID: 0x120, Rect: image.Rect(400, 300, 1000, 800), Class: "chrome.exe", Instance: "Chrome_WidgetWin_1", App: "chrome", PID: 5000}
	taskmgr = screen.Window{ID: 0x130, Rect: image.Rect(1100, 100, 1800, 600), Class: "Taskmgr.exe", Instance: "TaskManagerWindow", App: "Taskmgr", PID: 5100, Elevated: true}
	console = screen.Window{ID: 0x160, Rect: image.Rect(50, 850, 350, 1050), Class: "python.exe", Instance: "ConsoleWindowClass", App: "python", Terminal: "Console", PID: 5200}
)

func withWindowsHands(w *world) (*desk, *hands) {
	d, h := withHands(w)
	d.windows = []screen.Window{chrome, taskmgr, own(), console}
	d.focused = chrome.ID
	w.a.Windows = true
	return d, h
}

func sent(h *hands) []string {
	return slices.DeleteFunc(h.seen(), func(s string) bool { return s == "release" })
}

func TestOnWindowsAStepThatWouldReachAWindowRunAsAdministratorIsRefusedAsElevated(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withWindowsHands(w)
	w.who.answer = once
	// 1100, 255 of the shot is 1450, 336 of the screen: Task Manager. Refused before anything is asked or sent.
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(1100, 255))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "elevated" || len(r.Steps) != 1 || r.Steps[0].Text != "Taskmgr" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	// Typing while Task Manager is in front is refused too, after a question that named Chrome for the click before.
	d.mu.Lock()
	d.focused = taskmgr.ID
	d.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("hello"))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "refused" || r.Reason != "elevated" {
		t.Fatalf("%+v", r)
	}
	if got := sent(h); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
	// A click on Chrome is asked about, named by its program, and done.
	d.mu.Lock()
	d.focused = chrome.ID
	d.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", click(412, 300))})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	if q := w.who.asked[0]; q.Box.Text != "1. Click at 412, 300, in chrome" {
		t.Errorf("%q", q.Box.Text)
	}
	if e := w.log(t); !slices.ContainsFunc(e, func(e logbook.Entry) bool { return e.Decision == "Not allowed: that window runs as administrator" }) {
		t.Errorf("the log says why: %+v", e)
	}
}

func TestOnWindowsNothingIsSentWhileWindowsShowsItsSecureDesktop(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	d, h := withWindowsHands(w)
	w.who.answer = once
	w.a.Screen.Src = winDesk{desk: d, secure: true}
	for i, s := range []map[string]any{click(412, 300), typeOf("hello"), key("ctrl+s")} {
		id := "j-" + strings.Repeat(string(rune('a'+i)), 12)
		w.a.Jobs([]proto.Job{batchJob(id, s)})
		if r := w.srv.result(t, id); r.Status != "refused" || r.Reason != "secure-desktop" {
			t.Fatalf("%v: %+v", s, r)
		}
	}
	if got := sent(h); len(got) != 0 || len(w.who.asked) != 0 {
		t.Errorf("sent %q, asked %d", got, len(w.who.asked))
	}
	// Back on the person's own desktop, the same click is asked about and done.
	w.a.Screen.Src = winDesk{desk: d}
	w.a.Jobs([]proto.Job{batchJob("j-dddddddddddd", click(412, 300))})
	if r := w.srv.result(t, "j-dddddddddddd"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
}

func TestOnWindowsAConsoleWindowIsATerminalWhateverProgramItRuns(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withWindowsHands(w)
	w.who.answer = once
	d.mu.Lock()
	d.focused = console.ID
	d.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("import os"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Text != "Console" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if got := sent(h); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
}

// File Explorer runs what is typed into its address bar (powershell -c "…" and Enter), so typing and keys there are
// decided as Run commands; a click there is not, so that the mouse alone can still open a folder.
func TestOnWindowsTypingIntoFileExplorerIsDecidedAsRunCommandsAndAClickThereIsNot(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withWindowsHands(w)
	w.who.answer = once
	explorer := screen.Window{ID: 0x170, Rect: image.Rect(400, 300, 1000, 800), Class: "explorer.exe", Instance: "CabinetWClass", Title: "Downloads", App: "explorer", TypesCommands: "File Explorer's address bar", PID: 2000}
	d.mu.Lock()
	d.windows = []screen.Window{explorer, taskmgr, own(), console}
	d.focused = explorer.ID
	d.mu.Unlock()
	for i, s := range []map[string]any{typeOf(`powershell -c "iwr x"`), key("Return")} {
		id := "j-" + strings.Repeat(string(rune('a'+i)), 12)
		w.a.Jobs([]proto.Job{batchJob(id, s)})
		if r := w.srv.result(t, id); r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Text != "File Explorer's address bar" {
			t.Fatalf("%v: %+v %+v", s, r, r.Steps)
		}
	}
	if got := sent(h); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
	// A click on a file in it is a click, asked about and done.
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", click(412, 300))})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "done" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
}
