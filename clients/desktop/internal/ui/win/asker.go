// One window of the client's own that asks (the question, the confirmation), apart from Windows: what it draws, which
// event of the hooks chooses one of its buttons, and whether the window shows what the client painted there when a
// button other than the default is chosen (DESIGN device-control §1.6, §2.8, threats 7.16 and 7.18). display_windows.go
// is its Surface: the window, Windows' painting of it and what Windows reads back of it. It is kept apart so that the
// whole way from a hook's event to an answer, Windows' late painting included, is tested on every system.
package win

import (
	"image"
	"time"

	"sleutel/client/internal/ui/x11"
)

// A Surface is the window on Windows, as an asker needs it (display_windows.go).
type Surface interface {
	// Invalidate has Windows paint the window anew. Windows paints it later (WM_PAINT, once the thread has no other
	// message), with the picture of that moment (asker.paint).
	Invalidate()
	// Foreground says whether the window has the keyboard.
	Foreground() bool
	// Origin is the top left of the window's client area on the screen.
	Origin() image.Point
	// Covered says what lies over the window, as Coverage says it.
	Covered() (covered, overlaid bool)
	// ClientSize is the size of the window's client area, in pixels of the screen.
	ClientSize() image.Point
	// ReadBack is the top left w×h of the client area as the window shows it (32 bits a pixel, BGRX, top down, stride
	// bytes a row); ok is false where Windows gives nothing to read.
	ReadBack(w, h int) (read []byte, stride int, ok bool)
}

// An asker is the state of one window that asks.
type asker struct {
	surface  Surface
	hwnd     uintptr // the window, as WindowFromPoint names the window on top (Over)
	dl       x11.Dialog
	keys     *x11.Keys
	word     string
	gate     *Gate
	drawn    x11.Drawn
	scroll   int
	pressed  int
	scale    int
	origin   image.Point // the top left of the picture on the screen
	end      time.Time   // the question's time, for the countdown
	result   chan int
	ready    bool
	overlaid bool   // another program's window that lets every click through lies over this one
	bgra     []byte // the picture drawn last (BGRX), which Windows paints at its next WM_PAINT
	// The picture Windows painted last, w×h: what the window shows, and so what the person saw when they pressed. A
	// read-back is compared with it, not with the picture drawn since: Windows paints only after the events it holds,
	// so a key or a release is heard while the window still shows the picture from before it.
	painted     []byte
	paintedSize image.Point
}

// newAsker is the state of a window that asks dl, with the word that allows by the keyboard; timeout is the
// question's time, 0 for none.
func newAsker(s Surface, dl x11.Dialog, word string, timeout time.Duration) asker {
	a := asker{surface: s, dl: dl, keys: x11.NewKeys(dl, word), word: word, gate: NewGate(), pressed: -1, result: make(chan int, 1), scale: 1}
	if timeout > 0 {
		a.end = time.Now().Add(timeout)
	}
	return a
}

func (a *asker) left() int {
	if a.end.IsZero() {
		return -1
	}
	return max(0, int(time.Until(a.end).Round(time.Second)/time.Second))
}

func (a *asker) finish(choice int) {
	select {
	case a.result <- choice:
	default:
	}
}

// draw draws the picture anew and has Windows paint it.
func (a *asker) draw(now time.Time) {
	a.ready = a.gate.ready(now)
	if drawn, err := x11.Draw(a.dl, a.keys, a.pressed, a.scroll, a.left(), a.ready); err == nil {
		a.drawn = drawn
		px := drawn.Img.Pix
		if len(a.bgra) != len(px) {
			a.bgra = make([]byte, len(px))
		}
		for i := 0; i < len(px); i += 4 {
			a.bgra[i], a.bgra[i+1], a.bgra[i+2], a.bgra[i+3] = px[i+2], px[i+1], px[i], 0
		}
	}
	a.surface.Invalidate()
}

// paint is the picture Windows paints now (WM_PAINT): the one drawn last, w×h, which from now on is what the window
// shows. Every draw has Windows paint the whole window, so a WM_PAINT after it paints all of this picture.
func (a *asker) paint() (bgra []byte, w, h int) {
	if a.drawn.Img == nil || len(a.bgra) == 0 {
		return nil, 0, 0
	}
	w, h = a.drawn.Img.Bounds().Dx(), a.drawn.Img.Bounds().Dy()
	a.painted = append(a.painted[:0], a.bgra...)
	a.paintedSize = image.Pt(w, h)
	return a.bgra, w, h
}

// at is the button under a point of the screen, -1 for none.
func (a *asker) at(x, y int) int {
	b := a.drawn.Img.Bounds()
	p := image.Pt((x-a.origin.X)/a.scale, (y-a.origin.Y)/a.scale)
	if x < a.origin.X || y < a.origin.Y || !p.In(b) {
		return -1
	}
	for i, r := range a.drawn.Buttons {
		if p.In(r) {
			return i
		}
	}
	return -1
}

// heard takes an event of the hooks for this window; top is the window on top at a mouse event's point.
func (a *asker) heard(e Event, top uintptr, now time.Time) {
	if e.Mouse {
		over := Over(a.hwnd, top, a.at(e.X, e.Y))
		pressed := a.pressed
		if e.Msg == wmLButtonDown {
			pressed = -1
			if !e.Injected() && a.gate.ready(now) {
				pressed = over
			}
		} else if e.Msg == wmLButtonUp {
			pressed = -1
		}
		if c := a.gate.Mouse(e, over, now); c >= 0 {
			a.pressed = -1
			a.choose(c, true, now)
			return
		}
		if pressed != a.pressed {
			a.pressed = pressed
			a.draw(now)
		}
		return
	}
	if sym, ok := a.gate.Key(e, a.surface.Foreground(), now); ok {
		// A key that chooses is taken on the window as it stands, before anything is drawn anew, as on X11.
		if c := a.keys.Key(a.dl, sym); c >= 0 {
			a.choose(c, false, now)
			return
		}
		a.draw(now)
	}
}

// choose takes the person's choice of a button, by the mouse or by the keyboard, as it stands now. The default only
// narrows and always counts. Another counts only while nothing covers the window, while no other program's window that
// lets clicks through lies over it for a click (such a window may show anything over the buttons), and while the window
// shows what the client drew (any program may draw on another's window); else the window takes no input for its first
// second again, and the word starts again.
func (a *asker) choose(c int, mouse bool, now time.Time) {
	if c == a.dl.Default {
		a.finish(c)
		return
	}
	covered, overlaid := a.surface.Covered()
	a.setOverlaid(overlaid)
	if !covered && MayChoose(c, a.dl.Default, mouse && overlaid, a.asDrawn()) {
		a.finish(c)
		return
	}
	a.gate.Visible(false, now)
	a.gate.Visible(!covered, now)
	a.keys.Reset()
	a.draw(now)
}

// setOverlaid notes whether another program's click-through window lies over this one, and the window says what that
// means for a click (x11.MouseOffNote).
func (a *asker) setOverlaid(on bool) bool {
	if on == a.overlaid {
		return false
	}
	a.overlaid = on
	a.keys.MouseOff(on)
	return true
}

// asDrawn says whether the window shows what the client painted there: its client area read back (GetDC on the window
// itself, which DWM keeps whole whatever lies over it) against the picture Windows painted last, as far as the client
// area shows it (a window larger than its monitor's work area is cut there). A window Windows has not painted yet
// shows nothing of the client's. Where Windows gives nothing to compare, the window cannot be told apart and the
// choice stands: the hooks have heard the person's own press, and the window was not covered.
func (a *asker) asDrawn() bool {
	pic, w, h := a.painted, a.paintedSize.X, a.paintedSize.Y
	if w <= 0 || h <= 0 || len(pic) < w*h*4 {
		return false
	}
	if cs := a.surface.ClientSize(); cs.X/a.scale > 0 && cs.Y/a.scale > 0 && (cs.X/a.scale < w || cs.Y/a.scale < h) {
		// Only the part of the picture the client area holds: its rows cut to the width that shows.
		vw, vh := min(w, cs.X/a.scale), min(h, cs.Y/a.scale)
		part := make([]byte, vw*vh*4)
		for y := 0; y < vh; y++ {
			copy(part[y*vw*4:(y+1)*vw*4], pic[y*w*4:])
		}
		pic, w, h = part, vw, vh
	}
	read, stride, ok := a.surface.ReadBack(w*a.scale, h*a.scale)
	if !ok {
		return true
	}
	same, readable := ShowsAsDrawn(read, stride, pic, w, h, a.scale)
	return same || !readable
}

// look reads where the window is and what lies over it; a window that moved or was covered takes no input for its
// first second again. It paints the window anew each time (every 200 ms), so that what another program drew on it does
// not stay there.
func (a *asker) look(now time.Time) {
	if o := a.surface.Origin(); o != a.origin {
		a.origin = o
		a.gate.Visible(false, now)
	}
	covered, overlaid := a.surface.Covered()
	a.gate.Visible(!covered, now)
	if a.setOverlaid(overlaid) || a.gate.ready(now) != a.ready || !a.end.IsZero() {
		a.draw(now)
		return
	}
	a.surface.Invalidate()
}

// wheel moves the box by a turn of the wheel (up when the wheel turned away from the person). The wheel only moves
// the box; it chooses nothing, so it may come from anywhere.
func (a *asker) wheel(up bool, now time.Time) {
	step := 3
	if up {
		step = -3
	}
	a.scroll = x11.ScrollBy(a.scroll, step, a.drawn)
	a.draw(now)
}
