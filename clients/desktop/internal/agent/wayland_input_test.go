//go:build linux

// The mouse and keyboard of a Wayland desktop as the agent decides them (DESIGN device-control §2.3, §2.7, §2.8, step
// P9). The desktop tells no app which window is at the point or has the keyboard, so every click and key is decided as
// typed into a terminal too: Run commands decides it as well. While an app is blanked, or a window of the client's own
// is open, nothing is sent. The terms and the client's own question come first; the desktop's session opens only
// after them, at the first step of the mouse and keyboard, and closes with the batch however it ends. The desktop's no
// is its words, refused-by-os; the desktop ending the sharing is the person taking over. On Sway and Hyprland the
// mouse and keyboard are refused with the words of their Terms page.
package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"sleutel/client/internal/input"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Pretend hands of a Wayland desktop: the pretend hands, with a session the batch opens and closes, and the desktop's
// end of it heard as the person.
type waylandHands struct {
	*hands
	mu       sync.Mutex
	events   []string
	beginErr error
	person   chan struct{}
}

func (h *waylandHands) Begin(ctx context.Context) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.events = append(h.events, "begin")
	return h.beginErr
}
func (h *waylandHands) End() {
	h.mu.Lock()
	h.events = append(h.events, "end")
	h.mu.Unlock()
	h.hands.Release()
}
func (h *waylandHands) Watch() (<-chan struct{}, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.person = make(chan struct{}, 1)
	return h.person, func() {}
}
func (h *waylandHands) endedByDesktop() {
	h.mu.Lock()
	p := h.person
	h.mu.Unlock()
	p <- struct{}{}
}
func (h *waylandHands) seenEvents() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.Clone(h.events)
}

// closed says whether every session the batch opened was closed after it.
func (h *waylandHands) closed() bool {
	open := false
	for _, e := range h.seenEvents() {
		switch e {
		case "begin":
			open = true
		case "end":
			open = false
		}
	}
	return !open
}

func onWaylandWithHands(w *world) (*still, *waylandHands) {
	s := onWayland(w)
	h := &waylandHands{hands: &hands{}}
	w.a.Input, w.a.Takeover = h, h
	return s, h
}

func askAll(f *terms.File) {
	f.Terms.Commands = terms.Grant{Scope: terms.Ask}
	f.Terms.Input = terms.Grant{Scope: terms.Ask}
	f.Terms.Screen = terms.Grant{Scope: terms.Ask}
}

func TestOnWaylandEveryClickAndKeyIsDecidedAsTypedIntoATerminalToo(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	_, h := onWaylandWithHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(10, 10))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Words != BlindTerminalWords || r.Steps[0].Text != "" || len(w.who.asked) != 0 {
		t.Fatalf("Run commands Off: %+v", r)
	}
	if len(h.seenEvents()) != 1 || h.seenEvents()[0] != "end" || slices.ContainsFunc(h.seen(), func(s string) bool { return s != "release" }) {
		t.Fatalf("nothing opened or sent: %q %q", h.seenEvents(), h.seen())
	}
	// With Run commands on Ask, one question covers both; typed text is read by the risk list as a command.
	w2 := newWorld(t, askAll)
	_, h2 := onWaylandWithHands(w2)
	w2.who.answer = once
	w2.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(10, 10), typeOf("rm -rf ~"), key("Return"))})
	r = w2.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "done" || len(w2.who.asked) != 1 {
		t.Fatalf("%+v, %d questions", r, len(w2.who.asked))
	}
	q := w2.who.asked[0]
	if !strings.Contains(q.Box.Text, "1. Click at 10, 10\n") || !strings.Contains(q.Box.Text, "⟵ typing into a terminal runs commands") ||
		!slices.Contains(q.Notes, BlindNote) || slices.Contains(q.Notes, "Sleutel stops if another app is there by then.") ||
		!slices.ContainsFunc(q.Notes, func(n string) bool { return strings.Contains(n, "deletes many files") }) {
		t.Errorf("%q %q", q.Box.Text, q.Notes)
	}
	if got := h2.seenEvents(); !slices.Equal(got, []string{"begin", "end"}) {
		t.Errorf("one session for the batch, after the question: %q", got)
	}
	if got := h2.seen(); len(got) < 3 || got[1] != "click 1×1[]" || got[2] != "type rm -rf ~" {
		t.Errorf("did %q", got)
	}
}

func TestOnWaylandTheSessionOpensAfterTheQuestionAndClosesHoweverTheBatchEnds(t *testing.T) {
	for _, c := range []struct {
		name   string
		steps  []map[string]any
		answer terms.Answer
		during func(w *world, h *waylandHands)
		status string
		opened bool
	}{
		{"done", []map[string]any{click(10, 10), key("a")}, terms.Once, nil, "done", true},
		{"not allowed", []map[string]any{click(10, 10)}, terms.No, nil, "denied", false},
		{"no answer", []map[string]any{click(10, 10)}, terms.Timeout, nil, "timeout", false},
		{"stopped in Sleutel", []map[string]any{click(10, 10), wait(5)}, terms.Once, func(w *world, h *waylandHands) {
			w.a.Cancel([]string{"j-aaaaaaaaaaaa"})
		}, "stopped", true},
		{"the desktop ended the sharing", []map[string]any{click(10, 10), wait(5)}, terms.Once, func(w *world, h *waylandHands) {
			h.endedByDesktop()
		}, "stopped", true},
		{"the screen locked", []map[string]any{click(10, 10), wait(0.3), click(20, 20)}, terms.Once, func(w *world, h *waylandHands) {
			w.a.Lock.(*flipLock).locked.Store(true)
		}, "refused", true},
		{"the stop key", []map[string]any{click(10, 10), wait(5)}, terms.Once, func(w *world, h *waylandHands) { w.a.StopKey() }, "stopped", true},
		{"a step failed", []map[string]any{click(10, 10), key("a")}, terms.Once, func(w *world, h *waylandHands) {
			h.hands.mu.Lock()
			h.hands.err = errors.New("the desktop failed")
			h.hands.mu.Unlock()
		}, "failed", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, askAll)
			_, h := onWaylandWithHands(w)
			w.a.Lock = &flipLock{}
			ans := c.answer
			w.who.answer = func(context.Context, ui.Question) terms.Answer { return ans }
			if c.during != nil {
				h.onClick = func() { c.during(w, h) }
			}
			w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", c.steps...)})
			r := w.srv.result(t, "j-aaaaaaaaaaaa")
			if r.Status != c.status {
				t.Errorf("%+v %v", r, statuses(r))
			}
			until(t, func() bool { e := h.seenEvents(); return len(e) > 0 && e[len(e)-1] == "end" })
			if began := slices.Contains(h.seenEvents(), "begin"); began != c.opened || !h.closed() {
				t.Errorf("sessions %q", h.seenEvents())
			}
		})
	}
}

func TestTheDesktopEndingTheSharingIsThePersonTakingOver(t *testing.T) {
	w := newWorld(t, askAll)
	_, h := onWaylandWithHands(w)
	w.who.answer = once
	h.onClick = func() { h.endedByDesktop() }
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(10, 10), wait(2), key("a"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "takeover" {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	// For a while after it, nothing asks and nothing uses the mouse and keyboard.
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(10, 10))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "stopped" || r.Reason != "takeover" || len(w.who.asked) != 1 {
		t.Fatalf("%+v, %d questions", r, len(w.who.asked))
	}
	// A step whose call the desktop refused because it had ended the session is the same take-over.
	w2 := newWorld(t, askAll)
	_, h2 := onWaylandWithHands(w2)
	w2.who.answer = once
	h2.hands.err = input.ErrEnded
	w2.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", click(10, 10), key("a"))})
	if r := w2.srv.result(t, "j-cccccccccccc"); r.Status != "stopped" || r.Reason != "takeover" || !h2.closed() {
		t.Fatalf("%+v %q", r, h2.seenEvents())
	}
}

func TestTheDesktopsNoToTheMouseAndKeyboardIsRefusedByItInItsWords(t *testing.T) {
	w := newWorld(t, askAll)
	_, h := onWaylandWithHands(w)
	w.who.answer = once
	h.beginErr = &input.Refused{Words: input.DeniedWords}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(10, 10), key("a"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "refused-by-os" || r.Words != input.DeniedWords || len(r.Steps) != 1 {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return s != "release" }) {
		t.Errorf("nothing was sent: %q", got)
	}
	if got := h.seenEvents(); !slices.Equal(got, []string{"begin", "end"}) {
		t.Errorf("asked the desktop once: %q", got)
	}
	// A desktop that did not answer: the step failed, with its words.
	h.beginErr = errors.New("your desktop did not answer within 60 seconds, so Sleutel did not use the mouse and keyboard")
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(10, 10))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "failed" || r.Words != h.beginErr.Error() {
		t.Fatalf("%+v", r)
	}
}

func TestOnWaylandNothingIsSentWhileAnAppIsBlankedOrAWindowOfTheClientsOwnIsOpen(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		askAll(f)
		f.Settings.Blanked = []string{"1Password"}
	})
	_, h := onWaylandWithHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", key("a"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "blanked" || r.Steps[0].Words != BlindBlankedWords || len(w.who.asked) != 0 {
		t.Fatalf("%+v", r)
	}
	w2 := newWorld(t, askAll)
	_, h2 := onWaylandWithHands(w2)
	w2.who.answer = once
	w2.a.Asker = showing{w2.who}
	w2.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("hello"))})
	if r := w2.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "refused" || r.Reason != "own" {
		t.Fatalf("%+v", r)
	}
	for _, x := range []*waylandHands{h, h2} {
		if slices.Contains(x.seenEvents(), "begin") {
			t.Errorf("a session was opened: %q", x.seenEvents())
		}
	}
}

// A window of the client's own that opens while a step acts (a confirmation the terms page asked for, say) stops the
// step there: the device sends nothing of Sleutel's while one is open, and the batch ends as own (§2.8).
func TestAWindowOfTheClientsOwnThatOpensWhileAStepActsEndsTheBatchAsOwn(t *testing.T) {
	w := newWorld(t, askAll)
	_, h := onWaylandWithHands(w)
	w.who.answer = once
	h.hands.err = input.ErrOwnWindow
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(10, 10), key("a"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "own" || len(r.Steps) != 1 || !h.closed() {
		t.Fatalf("%+v %v %q", r, statuses(r), h.seenEvents())
	}
}

// A lock of the screen that a test locks while a batch runs.
type flipLock struct{ locked atomic.Bool }

func (l *flipLock) State() screen.LockState {
	if l.locked.Load() {
		return screen.Locked
	}
	return screen.Unlocked
}

// showing is the person's windows with one of the client's own open.
type showing struct{ *person }

func (showing) Showing() bool { return true }

func TestOnSwayTheMouseAndKeyboardAreRefusedWithTheWordsOfItsTermsPage(t *testing.T) {
	w := newWorld(t, askAll)
	onWayland(w)
	w.a.NoInput = "This desktop has no way for an app to use the mouse and keyboard with your consent, so this is not available here yet."
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", shot(), click(10, 10))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "no-input" || r.Words != w.a.NoInput || len(w.who.asked) != 0 {
		t.Fatalf("%+v", r)
	}
}

func TestTheRestoreTokenIsKeptWithTheTermsAndForgottenWhenTheyTurnOff(t *testing.T) {
	w := newWorld(t, askAll)
	w.a.KeepRestoreToken("restore-1")
	if got := w.a.RestoreToken(); got != "restore-1" {
		t.Fatalf("%q", got)
	}
	st, why, err := w.st.Load()
	if err != nil || why != "" || st.Restore != "restore-1" {
		t.Fatalf("kept with the terms, under their MAC: %q %q %v", st.Restore, why, err)
	}
	// Turning the mouse and keyboard off forgets it: the desktop asks again the next time.
	next := w.a.State().Terms
	next.Terms.Input = terms.Grant{Scope: terms.Off}
	if err := w.a.ChangeTerms(context.Background(), next, terms.CommandLine); err != nil {
		t.Fatal(err)
	}
	if got := w.a.RestoreToken(); got != "" {
		t.Errorf("after Off: %q", got)
	}
	if st, _, _ := w.st.Load(); st.Restore != "" {
		t.Errorf("kept after Off: %q", st.Restore)
	}
	// While the screen or the mouse and keyboard is Off, a new one is not kept.
	w.a.KeepRestoreToken("restore-2")
	if got := w.a.RestoreToken(); got != "" {
		t.Errorf("kept while Off: %q", got)
	}
	// Terms another program changed: everything is off, Sleutel is paused, and the token is gone with them.
	w2 := newWorld(t, askAll)
	w2.a.KeepRestoreToken("restore-3")
	f := filepath.Join(w2.paths.Config, "terms.json")
	b, _ := os.ReadFile(f)
	if !strings.Contains(string(b), "restore-3") {
		t.Fatalf("the terms file holds no token: %s", b)
	}
	os.WriteFile(f, []byte(strings.Replace(string(b), "restore-3", "restore-x", 1)), 0o600)
	until(t, func() bool { return w2.a.State().Terms.Terms.Paused })
	if got := w2.a.RestoreToken(); got != "" {
		t.Errorf("a token from terms another program changed: %q", got)
	}
}
