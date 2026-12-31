//go:build linux

// The tests of what stops Sleutel on this computer at once, whatever else is stuck or running: the stop key, the Terms
// page's pause, and turning the screen or the mouse and keyboard off while a batch acts (DESIGN device-control §1.8,
// §1.9, §2.8).
package agent

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// A frame that cannot be taken away: a capture holds it, stuck on an X server that does not answer.
type stuckFrame struct{ hidden chan struct{} }

func (stuckFrame) Show() error { return nil }
func (f stuckFrame) Hide()     { <-f.hidden }

func TestTheStopKeyPausesAlsoWhenTheFrameCannotBeTakenAway(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	f := stuckFrame{hidden: make(chan struct{})}
	w.a.Frame = f
	done := make(chan struct{})
	go func() { w.a.StopKey(); close(done) }()
	paused := false
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end) && !paused; time.Sleep(10 * time.Millisecond) {
		paused = w.a.State().Terms.Terms.Paused
	}
	close(f.hidden) // the X server answers again
	<-done
	if !paused {
		t.Error("the stop key did not pause the client while the frame was stuck")
	}
}

// A long type step runs under a chat grant; the person pauses Sleutel on the Terms page, or turns the mouse and keyboard
// Off there, while it types: the batch stops there, its result says why (paused, off: the page tells the model that the
// device is paused or Off), and the log on this computer says what happened here, not that Sleutel stopped it. Turning
// See the screen Off stops it too; its type step is no step of the screen, so that step is a plain stop, and the log
// names what was turned off.
func TestPausingOrTurningTheMouseAndKeyboardOffStopsTheBatchThatActs(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(next *terms.File)
		reason string
		words  string
	}{
		{"paused", func(next *terms.File) { next.Terms.Paused = true }, "paused", "Sleutel was paused on this computer"},
		{"input off", func(next *terms.File) { next.Terms.Input = terms.Grant{Scope: terms.Off} }, "off",
			"using the mouse and keyboard was turned off on this computer"},
		{"screen off", func(next *terms.File) { next.Terms.Screen = terms.Grant{Scope: terms.Off} }, "",
			"seeing the screen was turned off on this computer"},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) {
				f.Terms.Input = terms.Grant{Scope: terms.Ask}
				f.Terms.Screen = terms.Grant{Scope: terms.Ask}
			})
			_, h := withHands(w)
			w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute)
			h.typing = make(chan struct{}, 1) // the hands type until the step is stopped
			go func() {
				<-h.typing
				next := w.a.State().Terms
				c.change(&next)
				if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
					t.Error(err)
				}
			}()
			w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf(strings.Repeat("a", 1500)), key("Return"))})
			r, ok := w.srv.within("j-aaaaaaaaaaaa", 3*time.Second)
			if !ok {
				w.a.StopKey() // let go of the test
				t.Fatal("the batch went on after the change")
			}
			if r.Status != "stopped" || r.Reason != c.reason || len(r.Steps) != 1 || r.Steps[0].Status != "stopped" || r.Steps[0].Reason != c.reason {
				t.Errorf("%+v %+v", r, r.Steps)
			}
			if got := h.seen(); !strings.Contains(strings.Join(got, "|"), "release") || strings.Contains(strings.Join(got, "|"), "keys") {
				t.Errorf("did %q", got)
			}
			if e := lastJobEntry(t, w); e.Decision != "Chat grant" || e.Result != "Stopped at action 1 of 2: "+c.words {
				t.Errorf("log %q / %q", e.Decision, e.Result)
			}
		})
	}
}

// A wait between a click and a key press is a step of the mouse and keyboard, as the page names it: turning Use the
// mouse and keyboard Off after the click stops the batch at the wait as Off, not as a plain stop; turning See the screen
// Off stops it there as a plain stop, and the log says what was turned off either way.
func TestTurningTheMouseAndKeyboardOffDuringAWaitStopsTheWaitAsOff(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(next *terms.File)
		step   string
		words  string
	}{
		{"input off", func(next *terms.File) { next.Terms.Input = terms.Grant{Scope: terms.Off} }, "stopped:off",
			"using the mouse and keyboard was turned off on this computer"},
		{"screen off", func(next *terms.File) { next.Terms.Screen = terms.Grant{Scope: terms.Off} }, "stopped",
			"seeing the screen was turned off on this computer"},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) {
				f.Terms.Input = terms.Grant{Scope: terms.Ask}
				f.Terms.Screen = terms.Grant{Scope: terms.Ask}
			})
			_, h := withHands(w)
			w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute)
			go func() {
				for !slices.ContainsFunc(h.seen(), func(s string) bool { return strings.HasPrefix(s, "click") }) {
					time.Sleep(2 * time.Millisecond)
				}
				next := w.a.State().Terms
				c.change(&next)
				if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
					t.Error(err)
				}
			}()
			w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), wait(10), key("Return"))})
			r, ok := w.srv.within("j-aaaaaaaaaaaa", 5*time.Second)
			if !ok {
				w.a.StopKey()
				t.Fatal("the batch went on after the change")
			}
			if want := []string{"done", c.step}; r.Status != "stopped" || !slices.Equal(statuses(r), want) {
				t.Errorf("status %s reason %q steps %v, want stopped %v", r.Status, r.Reason, statuses(r), want)
			}
			if strings.Contains(strings.Join(h.seen(), "|"), "keys") {
				t.Errorf("did %q", h.seen())
			}
			if e := lastJobEntry(t, w); e.Result != "Stopped at action 2 of 3: "+c.words {
				t.Errorf("log %q", e.Result)
			}
		})
	}
}

// The same change while the batch's question is open: the question closes, and the batch ends as stopped with the
// reason, not as a plain stop of Sleutel's, and its log line names no grant (nobody answered).
func TestAPauseOrOffWhileTheBatchAsksClosesTheQuestionAndSaysWhy(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(next *terms.File)
		reason string
		words  string
	}{
		{"paused", func(next *terms.File) { next.Terms.Paused = true }, "paused", "Sleutel was paused on this computer"},
		{"input off", func(next *terms.File) { next.Terms.Input = terms.Grant{Scope: terms.Off} }, "off",
			"using the mouse and keyboard was turned off on this computer"},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
			withHands(w)
			w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer {
				next := w.a.State().Terms
				c.change(&next)
				if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
					t.Error(err)
				}
				select {
				case <-ctx.Done(): // the change closed the question
					return terms.No
				case <-time.After(2 * time.Second):
					return terms.Once
				}
			}
			w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("hi"))})
			r, ok := w.srv.within("j-bbbbbbbbbbbb", 3*time.Second)
			if !ok {
				t.Fatal("no result")
			}
			if r.Status != "stopped" || r.Reason != c.reason || !slices.Equal(statuses(r), []string{"stopped:" + c.reason}) || r.Decision != nil {
				t.Errorf("%+v %v", r, statuses(r))
			}
			if e := lastJobEntry(t, w); e.Decision != "" || e.Result != "Stopped at action 1 of 1: "+c.words {
				t.Errorf("log %q / %q", e.Decision, e.Result)
			}
		})
	}
}

// Another program changed the terms file: everything is turned off and the client pauses (§2.8). A batch that acts
// then is stopped as paused here too.
func TestATermsFileChangedByAnotherProgramStopsTheBatchAsPaused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute)
	h.typing = make(chan struct{}, 1)
	go func() {
		<-h.typing
		w.a.tampered("The terms were changed by another program, so everything is off and Sleutel is paused.")
	}()
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", typeOf(strings.Repeat("a", 1500)), key("Return"))})
	r, ok := w.srv.within("j-cccccccccccc", 3*time.Second)
	if !ok {
		w.a.StopKey()
		t.Fatal("the batch went on")
	}
	if r.Status != "stopped" || r.Reason != "paused" || !slices.Equal(statuses(r), []string{"stopped:paused"}) {
		t.Errorf("%+v %v", r, statuses(r))
	}
}

// What came first is what the batch says: a Stop in Sleutel, then a pause here, stays a Stop in Sleutel.
func TestAStopInSleutelBeforeAPauseHereStaysAStopInSleutel(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute)
	h.typing = make(chan struct{}, 1)
	go func() {
		<-h.typing
		w.a.mu.Lock()
		w.a.stopped["j-dddddddddddd"] = true // what Cancel marks first, before it calls the batch's stop
		w.a.mu.Unlock()
		if err := w.a.Pause(terms.TermsPage); err != nil {
			t.Error(err)
		}
		w.a.Cancel([]string{"j-dddddddddddd"})
	}()
	w.a.Jobs([]proto.Job{batchJob("j-dddddddddddd", typeOf(strings.Repeat("a", 1500)), key("Return"))})
	r, ok := w.srv.within("j-dddddddddddd", 3*time.Second)
	if !ok {
		w.a.StopKey()
		t.Fatal("the batch went on")
	}
	if r.Status != "stopped" || r.Reason != "" || !slices.Equal(statuses(r), []string{"stopped"}) {
		t.Errorf("%+v %v", r, statuses(r))
	}
	if e := lastJobEntry(t, w); e.Result != "Stopped at action 1 of 2: stopped in Sleutel" {
		t.Errorf("log %q", e.Result)
	}
}

// lastJobEntry is the log's line of the last job, once it is written (after the result).
func lastJobEntry(t *testing.T, w *world) logbook.Entry {
	t.Helper()
	var last logbook.Entry
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		for _, e := range w.log(t) {
			if e.From == "model" {
				last = e
			}
		}
		if last.Result != "" {
			break
		}
	}
	return last
}
