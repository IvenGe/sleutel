//go:build windows && wintest

// The way from the hooks' events to an answer on a real question window (the tag wintest, on windows-latest): the
// person's own keys (Tab, the word, space) and the person's own tap on Allow once answer Allow once, although Windows
// paints the window only after the events it holds, so that each key or release is heard while the window still shows
// the picture from before it. The runner has no person: the events are the hooks' own, given to the window on the
// thread of windows as Display.heard gives them, without the injected flag. asker_test.go tests the same over a window
// that paints as Windows does, on every system.
package win

import (
	"context"
	"testing"
	"time"
	"unicode"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/wintest"
)

// takesPresses waits until the question takes the person's presses: in the front, its first second over, nothing
// over it.
func takesPresses(t *testing.T, d *Display, q Shown) {
	t.Helper()
	wintest.Front(t, uintptr(q.Window))
	var ready, front, covered, overlaid bool
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(100 * time.Millisecond) {
		dialogOf(d, q.Window, func(dg *dialog) {
			ready, front = dg.gate.ready(time.Now()), dg.Foreground()
			covered, overlaid = dg.Covered()
		})
		if ready && front && !covered && !overlaid {
			return
		}
	}
	t.Fatalf("the question takes no press: ready %v, in the front %v, covered %v, under another program's overlay %v", ready, front, covered, overlaid)
}

// hear gives events to the question as the hooks would, in one batch, on the thread of windows.
func hear(d *Display, q Shown, es ...Event) {
	d.do(func() {
		if d.dialogs[uintptr(q.Window)] == nil {
			return
		}
		for _, e := range es {
			d.heard(e, time.Now())
		}
	})
}

func answerOf(t *testing.T, answer <-chan terms.Answer) terms.Answer {
	t.Helper()
	select {
	case a := <-answer:
		return a
	case <-time.After(5 * time.Second):
		t.Fatal("the question was not answered")
	}
	return ""
}

func TestThePersonsKeysAllowOnARealQuestionWindow(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q, answer := asking(t, d, ctx)
	takesPresses(t, d, q)
	// One key at a time, as a person types: the thread of windows paints between them.
	vks := []uint32{0x09} // Tab: from Don't allow to Allow once
	for _, r := range q.Word {
		vks = append(vks, uint32(unicode.ToUpper(r)))
	}
	vks = append(vks, 0x20) // space
	for _, vk := range vks {
		hear(d, q, Event{Msg: wmKeyDown, VK: vk}, Event{Msg: wmKeyUp, VK: vk})
		time.Sleep(60 * time.Millisecond)
	}
	if a := answerOf(t, answer); a != terms.Once {
		t.Errorf("Tab, the word and space: %q, want %q", a, terms.Once)
	}
}

func TestThePersonsTapOnAllowOnARealQuestionWindow(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q, answer := asking(t, d, ctx)
	takesPresses(t, d, q)
	allow := q.Buttons[0]
	x, y := allow.X+allow.W/2, allow.Y+allow.H/2
	hear(d, q, Event{Mouse: true, Msg: wmMouseMove, X: x, Y: y})
	time.Sleep(100 * time.Millisecond)
	// A tap of a touchpad: the press and the release in one batch, before Windows paints the pressed button.
	hear(d, q, Event{Mouse: true, Msg: wmLButtonDown, X: x, Y: y}, Event{Mouse: true, Msg: wmLButtonUp, X: x, Y: y})
	if a := answerOf(t, answer); a != terms.Once {
		t.Errorf("a tap on Allow once: %q, want %q", a, terms.Once)
	}
}
