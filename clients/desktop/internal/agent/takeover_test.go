//go:build linux

// The tests of the take-over (DESIGN device-control §1.8, §4.6): the person at this computer who uses the mouse or
// keyboard while Sleutel acts stops the batch, and for 10 seconds after that Sleutel asks nothing and acts not; the stop
// key, which the frame names, does the same. A pretend watch stands in for the raw events of XInput2;
// batch_x11_test.go hears them from a real X server.
package agent

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// A pretend watch: what the test says the person did, while a watch is on.
type watch struct {
	mu     sync.Mutex
	ch     chan struct{}
	events []string
}

func (w *watch) Watch() (<-chan struct{}, func()) {
	w.mu.Lock()
	defer w.mu.Unlock()
	ch := make(chan struct{}, 1)
	w.ch = ch
	w.events = append(w.events, "watch")
	return ch, func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		if w.ch == ch {
			w.ch = nil
			w.events = append(w.events, "stop")
		}
	}
}

// person: the person moves the mouse or types now; heard says a watch was on to hear it.
func (w *watch) person() (heard bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.ch == nil {
		return false
	}
	select {
	case w.ch <- struct{}{}:
	default:
	}
	return true
}

func (w *watch) note(s string)  { w.mu.Lock(); w.events = append(w.events, s); w.mu.Unlock() }
func (w *watch) seen() []string { w.mu.Lock(); defer w.mu.Unlock(); return slices.Clone(w.events) }

func withWatch(w *world) (*hands, *watch) {
	_, h := withHands(w)
	wt := &watch{}
	w.a.Takeover = wt
	return h, wt
}

func TestThePersonTakingOverStopsTheBatch(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	h, wt := withWatch(w)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { wt.note("asked"); return terms.Once }
	start := time.Now()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), wait(5), click(500, 300))})
	until(t, func() bool { return slices.Contains(h.seen(), "click 1×1[]") })
	time.Sleep(answerGrace + 100*time.Millisecond) // past the moment the person's answer to the question still counts as one
	if !wt.person() {
		t.Fatal("no watch while Sleutel acts")
	}
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "takeover" || !slices.Equal(statuses(r), []string{"done", "stopped:takeover"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("stopped after %v", took)
	}
	if got := h.seen(); slices.Contains(got, "move 659,396") || !slices.Contains(got, "release") {
		t.Errorf("did %q", got)
	}
	// The watch began after the question, so that the person's own answer is no take-over, and ended with the batch.
	until(t, func() bool { return slices.Contains(wt.seen(), "stop") })
	if got := wt.seen(); !slices.Equal(got, []string{"asked", "watch", "stop"}) {
		t.Errorf("the watch: %q", got)
	}
	if es := w.log(t); es[len(es)-1].Result != "Stopped at action 2 of 3: you took over the mouse or keyboard" {
		t.Errorf("%+v", es[len(es)-1])
	}
}

func TestThePersonsAnswerToTheBatchsQuestionIsNoTakeOver(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	_, wt := withWatch(w)
	w.a.Grants.Add("c1", terms.Input, now(), time.Hour)
	// The click is allowed for the chat and goes first, the screenshot asks: the person clicks Allow with their own
	// mouse while the watch is on.
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		wt.person()
		time.Sleep(50 * time.Millisecond)
		return terms.Once
	}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), shot(), click(500, 300))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || !slices.Equal(statuses(r), []string{"done", "done", "done"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if len(w.who.asked) != 1 {
		t.Errorf("%d questions", len(w.who.asked))
	}
}

func TestForTenSecondsAfterATakeOverSleutelAsksNothingAndDoesNotUseTheMouseAndKeyboard(t *testing.T) {
	if TakeoverPause != 10*time.Second {
		t.Fatalf("%v", TakeoverPause)
	}
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	h, wt := withWatch(w)
	w.a.TakeoverPause = 600 * time.Millisecond
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), wait(5))})
	until(t, func() bool { return slices.Contains(h.seen(), "click 1×1[]") })
	time.Sleep(answerGrace + 100*time.Millisecond)
	wt.person()
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Reason != "takeover" {
		t.Fatalf("%+v", r)
	}
	asked, did := len(w.who.asked), len(h.seen())
	// A batch, and a screenshot that would ask, right after: no question, nothing done.
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(412, 300)), shotJob("j-cccccccccccc")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "stopped" || r.Reason != "takeover" || !slices.Equal(statuses(r), []string{"stopped:takeover"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "stopped" || r.Reason != "takeover" || r.Image != nil {
		t.Fatalf("%+v", r)
	}
	// Nothing pressed or moved; every key and button is let go at the end of a batch, as always.
	if len(w.who.asked) != asked || slices.ContainsFunc(h.seen()[did:], func(s string) bool { return s != "release" }) {
		t.Errorf("asked %d, did %q", len(w.who.asked)-asked, h.seen()[did:])
	}
	// After the pause, the same batch asks and goes.
	time.Sleep(700 * time.Millisecond)
	w.a.Jobs([]proto.Job{batchJob("j-dddddddddddd", click(412, 300))})
	if r := w.srv.result(t, "j-dddddddddddd"); r.Status != "done" {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if len(w.who.asked) != asked+1 {
		t.Errorf("%d questions", len(w.who.asked)-asked)
	}
}

func TestTheStopKeyDuringABatchStopsItAsATakeOverAndPauses(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	h, _ := withWatch(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), wait(5))})
	until(t, func() bool { return slices.Contains(h.seen(), "click 1×1[]") })
	w.a.StopKey()
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "takeover" || !slices.Equal(statuses(r), []string{"done", "stopped:takeover"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if !w.a.State().Terms.Terms.Paused {
		t.Error("not paused")
	}
	// Stopped in Sleutel is no take-over: the page's Stop says stopped, without a reason.
	w2 := newWorld(t, nil)
	withWatch(w2)
	w2.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", wait(5))})
	time.Sleep(200 * time.Millisecond)
	w2.a.Cancel([]string{"j-bbbbbbbbbbbb"})
	if r := w2.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "stopped" || r.Reason != "" {
		t.Fatalf("%+v", r)
	}
}

// A watch that cannot hear the person (Windows: its low-level hooks could not be installed): Watch gives no channel.
type deafWatch struct{ calls int }

func (w *deafWatch) Watch() (<-chan struct{}, func()) { w.calls++; return nil, func() {} }

func TestWhereThePersonTakingOverCannotBeHeardSleutelDoesNotUseTheMouseAndKeyboard(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	deaf := &deafWatch{}
	w.a.Takeover = deaf
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), click(500, 300))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "no-input" || !slices.Equal(statuses(r), []string{"refused:no-input"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return strings.HasPrefix(s, "click") || strings.HasPrefix(s, "move") }) {
		t.Errorf("used the mouse without hearing the person: %q", got)
	}
	if r.Steps[0].Words != TakeoverUnheardWords || deaf.calls == 0 {
		t.Errorf("words %q, watched %d times", r.Steps[0].Words, deaf.calls)
	}
}
