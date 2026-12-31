//go:build linux

// The tests of the lock (DESIGN device-control §1.7, §1.9, §2.3, §6.2): a locked session refuses screenshots and the
// mouse and keyboard; a lock state the client cannot tell refuses the mouse and keyboard and offers no standing grant
// for either. The lock is the real reader of internal/screen, asking a pretend logind on a dbus-daemon of the test's own;
// the screen and the hands are pretend ones.
package agent

import (
	"context"
	"errors"
	"slices"
	"testing"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/testbus"
	"sleutel/client/internal/ui"
)

// logind gives the agent of a world the lock of a session that a pretend logind on a bus of the test's own tells.
func logind(t *testing.T, w *world, locked bool) *testbus.Logind {
	t.Helper()
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Stop)
	t.Setenv("DBUS_SYSTEM_BUS_ADDRESS", b.Addr)
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "unix:path="+t.TempDir()+"/none") // no screen saver: logind alone tells
	t.Setenv("XDG_SESSION_ID", "")
	l, err := testbus.ServeLogind(b.Addr, "c2", locked)
	if err != nil {
		t.Fatal(err)
	}
	lock := screen.OpenLock()
	t.Cleanup(lock.Close)
	w.a.Lock = lock
	return l
}

func TestALockedSessionRefusesAndAnUnknownLockStateRefusesInputAndOffersNoStandingGrant(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	_, h := withHands(w)
	login := logind(t, w, true)
	w.who.answer = once

	// Locked: the screenshot and the batch are refused before anything is asked or done.
	if rep := w.a.Report().(map[string]any); rep["locked"] != true {
		t.Errorf("the report: %v", rep["locked"])
	}
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa"), batchJob("j-bbbbbbbbbbbb", click(412, 300))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "locked" || r.Image != nil {
		t.Fatalf("%+v", r)
	}
	r := w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "refused" || r.Reason != "locked" || !slices.Equal(statuses(r), []string{"refused:locked"}) || r.Steps[0].Words != "" {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if len(w.who.asked) != 0 || slices.ContainsFunc(h.seen(), func(s string) bool { return s != "release" }) {
		t.Errorf("asked %d, did %q", len(w.who.asked), h.seen())
	}
	if es := w.log(t); es[len(es)-2].Decision != "Not allowed: the screen is locked" || es[len(es)-1].Decision != "Not allowed: the screen is locked" {
		t.Errorf("%+v %+v", es[len(es)-2], es[len(es)-1])
	}

	// Unlocked: both go after one question each, and Allow without asking is offered for both.
	login.SetLocked(false)
	w.a.Jobs([]proto.Job{shotJob("j-cccccccccccc"), batchJob("j-dddddddddddd", click(412, 300), wait(0.4), click(500, 300))})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	// The lock is read at every step: locked during the batch, the next click is refused.
	until(t, func() bool { return slices.Contains(h.seen(), "click 1×1[]") })
	login.SetLocked(true)
	if r := w.srv.result(t, "j-dddddddddddd"); !slices.Equal(statuses(r), []string{"done", "done", "refused:locked"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	login.SetLocked(false)
	if !w.a.Standing(terms.Screen) || !w.a.Standing(terms.Input) || w.a.NoStanding(terms.Screen) != "" {
		t.Errorf("standing: %v %v %q", w.a.Standing(terms.Screen), w.a.Standing(terms.Input), w.a.NoStanding(terms.Screen))
	}

	// Unknown (logind is gone): the mouse and keyboard are refused and say why; the screen is still asked about.
	login.Close()
	asked := len(w.who.asked)
	w.a.Jobs([]proto.Job{batchJob("j-eeeeeeeeeeee", click(412, 300)), batchJob("j-ffffffffffff", shot()), shotJob("j-gggggggggggg")})
	r = w.srv.result(t, "j-eeeeeeeeeeee")
	if r.Status != "refused" || r.Reason != "locked" || r.Words != UnknownLockWords || len(r.Steps) != 1 || r.Steps[0].Words != UnknownLockWords {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if r := w.srv.result(t, "j-ffffffffffff"); r.Status != "done" || r.Steps[0].Image == nil {
		t.Fatalf("%+v", r)
	}
	if r := w.srv.result(t, "j-gggggggggggg"); r.Status != "done" || r.Image == nil {
		t.Fatalf("%+v", r)
	}
	if len(w.who.asked) != asked+2 {
		t.Errorf("%d questions", len(w.who.asked)-asked)
	}
	if es := w.log(t); es[len(es)-3].Decision != "Not allowed: "+UnknownLockWords {
		t.Errorf("%+v", es[len(es)-3])
	}
	if rep := w.a.Report().(map[string]any); rep["locked"] != false {
		t.Errorf("the report: %v", rep["locked"])
	}
	// No standing grant is offered, nor set, nor used while the lock cannot be told.
	if w.a.Standing(terms.Screen) || w.a.Standing(terms.Input) || w.a.NoStanding(terms.Screen) != NoStandingText(terms.Screen) || w.a.NoStanding(terms.Input) != NoStandingText(terms.Input) {
		t.Errorf("standing: %v %v %q", w.a.Standing(terms.Screen), w.a.Standing(terms.Input), w.a.NoStanding(terms.Screen))
	}
	next := w.a.State().Terms
	next.Terms.Screen = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3}
	w.who.confirm = true
	if err := w.a.ChangeTerms(context.Background(), next, terms.Window); err == nil || err.Error() != NoStandingText(terms.Screen) {
		t.Errorf("%v", err)
	}
	w.a.mu.Lock() // a standing grant set while the lock could be told
	w.a.st.Terms = next
	w.a.mu.Unlock()
	asked = len(w.who.asked)
	w.a.Jobs([]proto.Job{shotJob("j-hhhhhhhhhhhh")})
	if r := w.srv.result(t, "j-hhhhhhhhhhhh"); r.Status != "done" || r.Decision == nil || *r.Decision != "once" || len(w.who.asked) != asked+1 {
		t.Fatalf("the standing grant was used: %+v, %d questions", r, len(w.who.asked)-asked)
	}
}

// Where nothing tells the lock (no Lock at all), the mouse and keyboard are refused as when logind does not answer.
func TestAClientWithoutALockReaderRefusesTheMouseAndKeyboard(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	withHands(w)
	w.a.Lock = nil
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Reason != "locked" || r.Words != UnknownLockWords || len(w.who.asked) != 0 {
		t.Fatalf("%+v", r)
	}
}
