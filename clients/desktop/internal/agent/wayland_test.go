//go:build linux

// A Wayland desktop as the agent meets it (DESIGN device-control §2.7, step P9): the screen comes from the desktop's
// Screenshot portal, which asks the person itself the first time. The terms decide first and the client's own question
// comes first; the desktop's no is then the person's answer: the job, or the step of a batch, ends refused-by-os with
// the desktop's words, and the batch asks the desktop nothing more. A capture with apps blanked is not taken. The tray
// line says where to stop Sleutel where the stop key does not reach it.
package agent

import (
	"context"
	"image"
	"strings"
	"sync"
	"testing"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// still is a pretend Wayland screen: each capture is the next answer of its desktop.
type still struct {
	mu      sync.Mutex
	answers []error
	shots   int
}

func (s *still) Bounds() image.Rectangle                   { return image.Rect(0, 0, 64, 40) }
func (s *still) Windows() ([]screen.Window, error)         { return nil, screen.ErrNoWindowList }
func (s *still) Grab(image.Rectangle) (*image.RGBA, error) { return s.Still(context.Background()) }
func (s *still) Still(context.Context) (*image.RGBA, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.shots++
	if len(s.answers) > 0 {
		err := s.answers[0]
		s.answers = s.answers[1:]
		if err != nil {
			return nil, err
		}
	}
	return image.NewRGBA(image.Rect(0, 0, 64, 40)), nil
}

func (s *still) count() int { s.mu.Lock(); defer s.mu.Unlock(); return s.shots }

const deniedWords = "refused by your desktop: it did not let Sleutel client take a screenshot."

func onWayland(w *world, answers ...error) *still {
	s := &still{answers: answers}
	w.a.Lock = lockOf(screen.Unlocked)
	w.a.Screen = &screen.Shooter{Src: s}
	return s
}

func TestTheDesktopsNoToAScreenshotIsRefusedByItWithItsWords(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	s := onWayland(w, &screen.Refused{Words: deniedWords})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "refused-by-os" || r.Words != deniedWords || r.Image != nil {
		t.Fatalf("%+v", r)
	}
	if len(w.who.asked) != 1 || s.count() != 1 {
		t.Errorf("the client's own question first (%d), then the desktop once (%d)", len(w.who.asked), s.count())
	}
	if es := w.log(t); !strings.Contains(es[len(es)-1].Decision+es[len(es)-1].Result, deniedWords) {
		t.Errorf("the log says the desktop's words: %+v", es[len(es)-1])
	}
	// The next screenshot asks the desktop again: the person may have changed their mind there.
	w.a.Jobs([]proto.Job{shotJob("j-bbbbbbbbbbbb")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "done" || r.Image == nil {
		t.Fatalf("%+v", r)
	}
}

func TestTheDesktopsNoEndsABatchAndItIsAskedNothingMoreInIt(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	s := onWayland(w, nil, &screen.Refused{Words: deniedWords})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", shot(), shot(), shot())})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if len(r.Steps) != 2 || r.Steps[0].Status != "done" || r.Steps[1].Status != "refused" || r.Steps[1].Reason != "refused-by-os" || r.Steps[1].Words != deniedWords {
		t.Fatalf("%+v", r)
	}
	if s.count() != 2 {
		t.Errorf("the desktop was asked %d times; after its no, not again", s.count())
	}
	if len(w.who.asked) != 1 {
		t.Errorf("one question of the client's own: %d", len(w.who.asked))
	}
}

func TestAScreenshotWithAppsBlankedIsNotTakenOnWayland(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	s := onWayland(w)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "failed" || r.Words != screen.ErrCannotBlank.Error() || s.count() != 0 {
		t.Fatalf("%+v, the desktop asked %d times", r, s.count())
	}
}

func TestTheTrayLineSaysWhereToStopSleutelWhereTheStopKeyDoesNotReachIt(t *testing.T) {
	w := newWorld(t, nil)
	j := &proto.Job{Chat: proto.Chat{Title: "Plan the trip"}, Act: proto.Act{Do: "screenshot"}}
	if line := w.a.statusFor(j, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Press Ctrl+Alt+Shift+Esc to stop." {
		t.Errorf("X11: %q", line)
	}
	w.a.NoStopKey = true
	if line := w.a.statusFor(j, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Stop it in the tray menu." {
		t.Errorf("Wayland: %q", line)
	}
}

// On a Wayland desktop the stop key is whatever the desktop bound in its own dialog, or none: the tray line names that
// key as the desktop names it, or the tray menu while there is none (§1.8).
func TestTheTrayLineNamesTheKeyTheDesktopBoundOrTheTrayMenu(t *testing.T) {
	w := newWorld(t, nil)
	j := &proto.Job{Chat: proto.Chat{Title: "Plan the trip"}, Act: proto.Act{Do: "batch"}}
	key := "Meta+F12"
	w.a.StopKeyOf = func() (string, bool) { return key, key != "" }
	if line := w.a.statusFor(j, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Press the stop key your desktop set (Meta+F12) to stop." {
		t.Errorf("bound: %q", line)
	}
	key = ""
	if line := w.a.statusFor(j, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Stop it in the tray menu." {
		t.Errorf("none bound: %q", line)
	}
}
