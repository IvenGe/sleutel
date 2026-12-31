//go:build linux

// The tests of what stops Sleutel on this computer at once, whatever else is stuck or running: the stop key, the Terms
// page's pause, and turning the screen or the mouse and keyboard off while a batch acts (DESIGN device-control §1.8,
// §1.9, §2.8).
package agent

import (
	"context"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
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
// Off there, while it types: the batch stops there, and its result says so.
func TestPausingOrTurningTheMouseAndKeyboardOffStopsTheBatchThatActs(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(next *terms.File)
	}{
		{"paused", func(next *terms.File) { next.Terms.Paused = true }},
		{"off", func(next *terms.File) { next.Terms.Input = terms.Grant{Scope: terms.Off} }},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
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
			if r.Status != "stopped" || len(r.Steps) != 1 || r.Steps[0].Status != "stopped" {
				t.Errorf("%+v %+v", r, r.Steps)
			}
			if got := h.seen(); !strings.Contains(strings.Join(got, "|"), "release") || strings.Contains(strings.Join(got, "|"), "keys") {
				t.Errorf("did %q", got)
			}
		})
	}
}
