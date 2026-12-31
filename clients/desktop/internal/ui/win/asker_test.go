// The way from a hook's event to an answer in one of the client's windows on Windows, over a window that paints the
// way Windows paints (DESIGN device-control §1.6, §2.8, threats 7.16 and 7.18): Windows paints a window only at its
// next WM_PAINT, after the events the thread holds, so when a key or a release is heard the window still shows the
// picture from before it. The person's own keys and clicks choose what that window showed them; a drawing of another
// program's over it still makes them choose nothing but the default.
package win

import (
	"image"
	"testing"
	"time"

	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/x11"
)

// A lateWindow is a window as Windows keeps it: what it shows changes only when Windows paints it (paint), and then
// to the picture of that moment, never when the client draws anew.
type lateWindow struct {
	a                 *asker
	shown             []byte // what the window shows, BGRX at scale 1
	size              image.Point
	pending           bool // InvalidateRect was called, and WM_PAINT has not come yet
	front             bool
	covered, overlaid bool
	origin            image.Point
}

func (f *lateWindow) Invalidate()                       { f.pending = true }
func (f *lateWindow) Foreground() bool                  { return f.front }
func (f *lateWindow) Origin() image.Point               { return f.origin }
func (f *lateWindow) Covered() (covered, overlaid bool) { return f.covered, f.overlaid }
func (f *lateWindow) ClientSize() image.Point           { return f.size }

func (f *lateWindow) ReadBack(w, h int) ([]byte, int, bool) {
	if w > f.size.X || h > f.size.Y || len(f.shown) == 0 {
		return nil, 0, false
	}
	return append([]byte(nil), f.shown...), f.size.X * 4, true
}

// paint is WM_PAINT: it comes once the thread has no other message.
func (f *lateWindow) paint() {
	if !f.pending {
		return
	}
	f.pending = false
	if bgra, w, h := f.a.paint(); len(bgra) > 0 {
		f.shown = append(f.shown[:0], bgra...)
		f.size = image.Pt(w, h)
	}
}

const word = "kxvqz"

// opened is a question as show and open make it, shown in the front at (100, 80) since t0, and painted.
func opened(t *testing.T, t0 time.Time) (*asker, *lateWindow) {
	t.Helper()
	a, f := unpainted(t, t0)
	f.paint()
	return a, f
}

// unpainted is the same question before Windows first painted it.
func unpainted(t *testing.T, t0 time.Time) (*asker, *lateWindow) {
	t.Helper()
	q := ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: time.Minute}
	f := &lateWindow{front: true, origin: image.Pt(100, 80)}
	a := newAsker(f, x11.AskDialog(q), word, q.Timeout)
	f.a = &a
	a.hwnd = 0x1234
	a.draw(t0)
	if a.drawn.Img == nil {
		t.Fatal("the question was not drawn")
	}
	a.look(t0)
	return &a, f
}

// press is a key the person presses and lets go of, as the keyboard hook hears it.
func press(a *asker, vk uint32, now time.Time) {
	a.heard(Event{Msg: wmKeyDown, VK: vk}, 0, now)
	a.heard(Event{Msg: wmKeyUp, VK: vk}, 0, now)
}

func answered(a *asker) int {
	select {
	case c := <-a.result:
		return c
	default:
		return -1
	}
}

// typeWord presses Tab (from Don't allow to Allow once) and the word, painting between keys when paintEach is set.
func typeWord(a *asker, f *lateWindow, now time.Time, paintEach bool) {
	press(a, 0x09, now)
	for _, c := range word {
		if paintEach {
			f.paint()
		}
		press(a, uint32(c-'a'+'A'), now)
	}
}

func TestThePersonsKeysAllowOnTheWindowAsWindowsLastPaintedIt(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	// One key at a time, Windows painting after each, as a person types; space comes before the paint of the last
	// letter's picture and is heard while the window shows it.
	a, f := opened(t, t0)
	a.look(later)
	f.paint()
	typeWord(a, f, later, true)
	f.paint()
	press(a, 0x20, later)
	if got := answered(a); got != 0 {
		t.Errorf("Tab, the word and space, typed one at a time: answered %d, want 0 (Allow once)", got)
	}
	// Keys faster than Windows paints (in one batch of the hooks), with the timer's countdown drawn in between: the
	// window still shows the picture before Tab, which no other program drew on.
	a, f = opened(t, t0)
	a.look(later)
	f.paint()
	typeWord(a, f, later, false)
	a.look(later.Add(200 * time.Millisecond))
	press(a, 0x20, later.Add(200*time.Millisecond))
	if got := answered(a); got != 0 {
		t.Errorf("Tab, the word and space in one batch: answered %d, want 0 (Allow once)", got)
	}
	// Under another program's window that lets clicks through, the keyboard still allows.
	a, f = opened(t, t0)
	f.overlaid = true
	a.look(t0)
	a.look(later)
	f.paint()
	typeWord(a, f, later, true)
	press(a, 0x20, later)
	if got := answered(a); got != 0 {
		t.Errorf("the word and space under an overlay: answered %d, want 0 (Allow once)", got)
	}
}

func TestThePersonsTapOnAllowCountsBeforeWindowsPaintsThePress(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	a, f := opened(t, t0)
	a.look(later)
	f.paint()
	b := a.drawn.Buttons[0]
	x, y := f.origin.X+(b.Min.X+b.Max.X)/2, f.origin.Y+(b.Min.Y+b.Max.Y)/2
	a.heard(Event{Mouse: true, Msg: wmMouseMove, X: x, Y: y}, a.hwnd, later)
	f.paint()
	// A tap of a touchpad: the press and the release in one batch of the hooks, before Windows painted the pressed
	// button.
	a.heard(Event{Mouse: true, Msg: wmLButtonDown, X: x, Y: y}, a.hwnd, later)
	a.heard(Event{Mouse: true, Msg: wmLButtonUp, X: x, Y: y}, a.hwnd, later)
	if got := answered(a); got != 0 {
		t.Errorf("a tap on Allow once: answered %d, want 0", got)
	}
	// A click with Windows painting the pressed button in between: the same.
	a, f = opened(t, t0)
	a.look(later)
	f.paint()
	a.heard(Event{Mouse: true, Msg: wmMouseMove, X: x, Y: y}, a.hwnd, later)
	a.heard(Event{Mouse: true, Msg: wmLButtonDown, X: x, Y: y}, a.hwnd, later)
	f.paint()
	a.heard(Event{Mouse: true, Msg: wmLButtonUp, X: x, Y: y}, a.hwnd, later)
	if got := answered(a); got != 0 {
		t.Errorf("a click on Allow once: answered %d, want 0", got)
	}
}

func TestADrawingOverTheWindowStillLeavesOnlyTheDefault(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	scribble := func(f *lateWindow) {
		for i := 0; i < 40*4; i += 4 {
			f.shown[i], f.shown[i+1], f.shown[i+2] = 0x10, 0x80, 0x10
		}
	}
	// The keyboard: another program drew on the window after Windows painted it; Allow once is not taken, the word
	// starts again and the window takes no key for its first second.
	a, f := opened(t, t0)
	a.look(later)
	f.paint()
	typeWord(a, f, later, true)
	f.paint()
	scribble(f)
	press(a, 0x20, later)
	if got := answered(a); got != -1 {
		t.Fatalf("Allow once by the keyboard on a window another program drew on: answered %d", got)
	}
	if a.gate.ready(later) {
		t.Error("the window takes keys at once after a choice refused")
	}
	if a.gate.ready(later.Add(1100*time.Millisecond)) != true {
		t.Error("the window takes no key a second after a choice refused")
	}
	f.paint()
	press(a, 0x0d, later.Add(1100*time.Millisecond)) // Enter: Don't allow, on any window
	if got := answered(a); got != 2 {
		t.Errorf("Enter after: answered %d, want 2 (Don't allow)", got)
	}
	// The mouse: the same.
	a, f = opened(t, t0)
	a.look(later)
	f.paint()
	b := a.drawn.Buttons[0]
	x, y := f.origin.X+(b.Min.X+b.Max.X)/2, f.origin.Y+(b.Min.Y+b.Max.Y)/2
	a.heard(Event{Mouse: true, Msg: wmMouseMove, X: x, Y: y}, a.hwnd, later)
	f.paint()
	scribble(f)
	a.heard(Event{Mouse: true, Msg: wmLButtonDown, X: x, Y: y}, a.hwnd, later)
	a.heard(Event{Mouse: true, Msg: wmLButtonUp, X: x, Y: y}, a.hwnd, later)
	if got := answered(a); got != -1 {
		t.Errorf("Allow once by the mouse on a window another program drew on: answered %d", got)
	}
	// Windows has not painted the window yet: it shows nothing the client drew, and only the default counts.
	a, f = unpainted(t, t0)
	a.look(later)
	typeWord(a, f, later, false)
	press(a, 0x20, later)
	if got := answered(a); got != -1 {
		t.Errorf("Allow once before Windows painted the window: answered %d", got)
	}
}
