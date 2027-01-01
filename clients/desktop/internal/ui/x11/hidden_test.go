//go:build linux

// The client's own windows on a Wayland desktop, through XWayland (DESIGN device-control §5.4, §6.2, step P9): the
// desktop tells the client nothing of where windows are, so its own windows cannot be painted black in a screenshot;
// they are taken away for the moment of the capture instead, and shown again after. A window shown again takes no
// answer in its first second, as a window that has just come up (§2.8).
package x11

import (
	"context"
	"testing"
	"time"

	"github.com/jezek/xgb/xproto"
)

func mapState(t *testing.T, s *sender, w uint32) byte {
	t.Helper()
	a, err := xproto.GetWindowAttributes(s.c, xproto.Window(w)).Reply()
	if err != nil {
		t.Fatal(err)
	}
	return a.MapState
}

func TestTheClientsOwnWindowsAreTakenAwayForACaptureAndTakeNoAnswerInTheirFirstSecondBack(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s := newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	x, y := center(w.Buttons[0]) // Allow once
	s.moveTo(x-30, y)
	time.Sleep(1300 * time.Millisecond)
	if st := mapState(t, s, w.Window); st != xproto.MapStateViewable {
		t.Fatalf("the question shows: %d", st)
	}
	restore := d.Hidden()
	if st := mapState(t, s, w.Window); st != xproto.MapStateUnmapped {
		t.Errorf("for the moment of a capture the question is taken away: map state %d", st)
	}
	restore()
	if st := mapState(t, s, w.Window); st != xproto.MapStateViewable {
		t.Errorf("after the capture the question shows again: map state %d", st)
	}
	time.Sleep(150 * time.Millisecond)
	s.moveTo(x, y)
	time.Sleep(100 * time.Millisecond)
	s.press()
	if got := answerOf(answer, 600*time.Millisecond); got != "(no answer)" {
		t.Fatalf("a click in the first second after the window came back answered %s", got)
	}
	time.Sleep(1200 * time.Millisecond)
	s.moveTo(x-1, y)
	time.Sleep(100 * time.Millisecond)
	s.press()
	if got := answerOf(answer, 3*time.Second); got != "once" {
		t.Errorf("a click after its first second back: %s", got)
	}
	// With no window of the client's up, nothing is taken away.
	d.Hidden()()
}

// Showing says whether a window of the client's own is open (§2.8, rule 1 on Wayland): on a Wayland desktop the
// desktop's own input reaches XWayland as the person's would, so nothing of Sleutel's is sent while one is.
func TestTheDisplaySaysWhileAWindowOfItsOwnIsOpen(t *testing.T) {
	d, shown := open(t)
	if d.Showing() {
		t.Fatal("no window yet")
	}
	ctx, cancel := context.WithCancel(context.Background())
	_, answer := asked(t, d, shown, ctx)
	if !d.Showing() {
		t.Error("a question is open")
	}
	cancel()
	answerOf(answer, 3*time.Second)
	for end := time.Now().Add(2 * time.Second); d.Showing() && time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
	}
	if d.Showing() {
		t.Error("the question is closed")
	}
}
