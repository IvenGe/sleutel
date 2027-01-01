//go:build linux

// A stop while a Wayland desktop is still busy with a screenshot (DESIGN device-control §1.8, §1.9, step P9): the
// first time, the desktop shows its own dialog, and its portal can be slow, so a capture can take up to a minute. The
// stop key, a Stop in Sleutel, a pause or See the screen turned Off in that time ends the capture at once: the desktop
// is told that the client no longer waits (its dialog closes), and a picture it gives after all is never sent. The
// same holds for a screenshot step of a batch.
package agent

import (
	"context"
	"image"
	"slices"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// slowStill is a Wayland screen whose desktop answers only when the test lets it (a first-time dialog, a slow portal).
type slowStill struct {
	mu      sync.Mutex
	entered chan struct{}
	release chan struct{}
	ended   bool // the client stopped waiting for the desktop before it answered
}

func (s *slowStill) Bounds() image.Rectangle                   { return image.Rect(0, 0, 64, 40) }
func (s *slowStill) Windows() ([]screen.Window, error)         { return nil, screen.ErrNoWindowList }
func (s *slowStill) Grab(image.Rectangle) (*image.RGBA, error) { return s.Still(context.Background()) }
func (s *slowStill) Still(ctx context.Context) (*image.RGBA, error) {
	select {
	case s.entered <- struct{}{}:
	default:
	}
	select {
	case <-ctx.Done():
		s.mu.Lock()
		s.ended = true
		s.mu.Unlock()
		// The desktop gives its picture all the same, a moment later (its dialog was answered before it closed).
		<-s.release
	case <-s.release:
	}
	return image.NewRGBA(image.Rect(0, 0, 64, 40)), nil
}

func (s *slowStill) stoppedWaiting() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.ended }

func slowWorld(t *testing.T) (*world, *slowStill) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	s := &slowStill{entered: make(chan struct{}, 1), release: make(chan struct{})}
	w.a.Lock = lockOf(screen.Unlocked)
	w.a.Screen = &screen.Shooter{Src: s}
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	return w, s
}

func desktopAsked(t *testing.T, s *slowStill) {
	t.Helper()
	select {
	case <-s.entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the desktop was never asked")
	}
}

func TestAScreenshotTheDesktopGivesAfterTheStopKeyIsNotSent(t *testing.T) {
	w, s := slowWorld(t)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	desktopAsked(t, s)
	w.a.StopKey() // the person at the device: stop everything, pause
	until(t, s.stoppedWaiting)
	close(s.release) // the desktop answers now (the person clicked its dialog, or it was slow)
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "takeover" || r.Image != nil {
		t.Fatalf("a picture taken after the stop key: %+v", r)
	}
}

func TestAScreenshotTheDesktopGivesAfterTheScreenWasTurnedOffIsNotSent(t *testing.T) {
	w, s := slowWorld(t)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	desktopAsked(t, s)
	next := w.a.State().Terms
	next.Terms.Screen = terms.Grant{Scope: terms.Off}
	if err := w.a.ChangeTerms(context.Background(), next, terms.CommandLine); err != nil {
		t.Fatal(err)
	}
	until(t, s.stoppedWaiting)
	close(s.release)
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status == "done" || r.Image != nil || r.Reason != "off" {
		t.Fatalf("a picture taken after See the screen was turned Off: %+v", r)
	}
}

func TestAScreenshotTheDesktopGivesAfterAStopInSleutelOrAPauseIsNotSent(t *testing.T) {
	for _, c := range []struct {
		name, reason string
		stop         func(w *world)
	}{
		{"stopped in Sleutel", "", func(w *world) { w.a.Cancel([]string{"j-aaaaaaaaaaaa"}) }},
		{"paused here", "paused", func(w *world) { w.a.Pause(terms.CommandLine) }},
	} {
		t.Run(c.name, func(t *testing.T) {
			w, s := slowWorld(t)
			w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
			desktopAsked(t, s)
			c.stop(w)
			until(t, s.stoppedWaiting)
			close(s.release)
			r := w.srv.result(t, "j-aaaaaaaaaaaa")
			if r.Status == "done" || r.Image != nil || r.Reason != c.reason {
				t.Fatalf("a picture taken after the stop: %+v", r)
			}
		})
	}
}

func TestAScreenshotStepTheDesktopGivesAfterTheStopKeyIsNotSent(t *testing.T) {
	w, s := slowWorld(t)
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", shot())})
	desktopAsked(t, s)
	w.a.StopKey()
	until(t, s.stoppedWaiting)
	close(s.release)
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if len(r.Steps) != 1 || r.Steps[0].Status != "stopped" || r.Steps[0].Image != nil || r.Status != "stopped" {
		t.Fatalf("a batch step's picture taken after the stop key: %+v %+v", r, r.Steps)
	}
}

// The screen locking while a step types ends the batch at once (§1.7: a locked screen is refused), so that nothing is
// typed into the lock screen, and the desktop's session closes with it; the same on every desktop.
func TestTheScreenLockingInTheMiddleOfATypeStepEndsTheBatchAndItsSession(t *testing.T) {
	w := newWorld(t, askAll)
	_, h := onWaylandWithHands(w)
	lock := &flipLock{}
	w.a.Lock = lock
	w.a.BatchLimit = 5 * time.Second
	h.hands.typing = make(chan struct{}, 1)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(10, 10), map[string]any{"do": "type", "text": "hello"}, key("Return"))})
	<-h.hands.typing
	locked := time.Now()
	lock.locked.Store(true) // the person locks the screen (or it locks itself) while Sleutel types
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if took := time.Since(locked); took > 2*time.Second {
		t.Fatalf("the typing went on for %v after the screen locked: %+v", took, r.Steps)
	}
	if r.Status != "refused" || r.Reason != "locked" || len(r.Steps) != 2 || r.Steps[1].Reason != "locked" {
		t.Errorf("%+v %+v", r, r.Steps)
	}
	until(t, h.closed)
	if got := h.seenEvents(); !slices.Equal(got, []string{"begin", "end"}) {
		t.Errorf("sessions %q", got)
	}
}
