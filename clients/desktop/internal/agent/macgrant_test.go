//go:build linux

// The tests of the system's own grants as the agent meets them (DESIGN device-control §2.7, §6.4): where the system
// does not let the client see the screen or use the mouse and keyboard (macOS: Screen & System Audio Recording or
// Accessibility not allowed), the job is refused as refused-by-os with what is missing, before anything is asked or
// done; the terms still decide first, so a kind that is off is refused as off. The pretend screen and hands of the
// other tests stand in, with what a Mac's would say.
package agent

import (
	"testing"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
)

// grantless is a screen whose system does not let the client record it.
type grantless struct {
	*desk
	words string
}

func (g grantless) Permitted() string { return g.words }

// unhanded is a mouse and keyboard the system does not let the client use.
type unhanded struct {
	*hands
	words string
}

func (u unhanded) Permitted() string { return u.words }

const (
	noScreenWords = "macOS does not let Sleutel client record the screen."
	noInputWords  = "macOS does not let Sleutel client use the mouse and keyboard."
)

func TestAScreenshotTheSystemDoesNotAllowIsRefusedByItBeforeAnyQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	d := withScreen(w)
	w.a.Screen.Src = grantless{d, noScreenWords}
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "refused-by-os" || r.Words != noScreenWords || len(w.who.asked) != 0 || d.grabs != 0 {
		t.Fatalf("%+v asked %d grabs %d", r, len(w.who.asked), d.grabs)
	}
	if es := w.log(t); es[len(es)-1].Decision != "Not allowed: "+noScreenWords {
		t.Errorf("%+v", es[len(es)-1])
	}
}

func TestAScreenshotThatIsOffIsRefusedAsOffWhateverTheSystemAllows(t *testing.T) {
	w := newWorld(t, nil)
	d := withScreen(w)
	w.a.Screen.Src = grantless{d, noScreenWords}
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "off" {
		t.Fatalf("%+v", r)
	}
}

func TestAClickTheSystemDoesNotAllowIsRefusedByItBeforeAnyQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	d, h := withHands(w)
	w.a.Input = unhanded{h, noInputWords}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), typeOf("hi"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if len(w.who.asked) != 0 || len(r.Steps) != 1 || r.Steps[0].Status != "refused" || r.Steps[0].Reason != "refused-by-os" || r.Steps[0].Words != noInputWords {
		t.Fatalf("%+v asked %d", r, len(w.who.asked))
	}
	for _, s := range h.seen() {
		if s != "release" {
			t.Errorf("the hands did %q", s)
		}
	}
	_ = d
}

func TestAClickThatIsOffIsRefusedAsOffWhateverTheSystemAllows(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Input = unhanded{h, noInputWords}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "off" {
		t.Fatalf("%+v", r)
	}
}

// A screenshot step of a batch the system does not allow is refused by it; a click before it, which it allows, is done.
func TestAScreenshotStepTheSystemDoesNotAllowIsRefusedByItInABatch(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	w.who.answer = once
	d, h := withHands(w)
	w.a.Screen.Src = grantless{d, noScreenWords}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", wait(0.01), shot())})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if got := statuses(r); len(got) != 2 || got[0] != "done" || got[1] != "refused:refused-by-os" || r.Steps[1].Words != noScreenWords {
		t.Fatalf("%v %+v", got, r)
	}
	_ = h
	if d.grabs != 0 {
		t.Errorf("%d grabs", d.grabs)
	}
}

// A system that allows says nothing, and nothing changes: the screen and the hands of the other tests allow.
func TestWhereTheSystemAllowsNothingChanges(t *testing.T) {
	var src screen.Source = grantless{&desk{}, ""}
	if p, ok := src.(interface{ Permitted() string }); !ok || p.Permitted() != "" {
		t.Fatal("the seam")
	}
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	w.who.answer = once
	d := withScreen(w)
	w.a.Screen.Src = grantless{d, ""}
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" || r.Image == nil {
		t.Fatalf("%+v", r)
	}
}

// On a Mac the tray's line names the Mac's stop key (§1.8).
func TestTheMenuBarLineOfAMacNamesItsStopKey(t *testing.T) {
	w := newWorld(t, nil)
	w.a.Mac = true
	if line := w.a.statusFor(&proto.Job{Chat: proto.Chat{Title: "Plan the trip"}, Act: proto.Act{Do: "batch"}}, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Press Control+Option+Shift+Esc to stop." {
		t.Fatalf("%q", line)
	}
}
