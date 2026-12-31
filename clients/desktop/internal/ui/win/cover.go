// What keeps one press of the person's on one of the client's windows an answer to what that window shows, and to that
// window alone (DESIGN device-control §1.6, §2.8, threats 7.16 and 7.18), as pure decisions tested on every system:
// which window a press reaches, what lies over the window, when a button other than the default counts, whether the
// window still shows what the client drew there, and whether Windows keeps a window out of captures.
// display_windows.go reads Windows' side of each.
package win

import "image"

// An Above is a window above one of the client's in the order of windows (GetWindow GW_HWNDPREV), as
// display_windows.go reads it: where it is, its extended style, its process, whether it shows (IsWindowVisible, and
// not cloaked by DWM), and whether it is one of the frame's windows.
type Above struct {
	Rect    image.Rectangle
	ExStyle uint32
	PID     uint32
	Shows   bool
	Frame   bool
}

func (a Above) clickThrough() bool {
	return a.ExStyle&wsExLayeredStyle != 0 && a.ExStyle&wsExTransparentStyle != 0
}

// The extended styles that make a window let every click through (winuser.h), together only.
const (
	wsExTransparentStyle = 0x00000020
	wsExLayeredStyle     = 0x00080000
)

// Coverage says what lies over the client's window own (self is the client's process). It is covered while a window
// that takes clicks overlaps it: another program's, and another window of the client's own as well (the first run's
// tray hint, a confirmation), so that one press counts for one window, the one the person sees. The frame is the
// client's own, lets every click through and is drawn round the screen's edges: it covers nothing. It is overlaid while
// a window of another program that lets every click through overlaps it: such a window can show anything over a
// button, Don't allow over Allow once, and the click goes to the button below; the overlays of graphics drivers, game
// bars and recorders lie over the whole screen so, which is why it does not cover the window (the keyboard still
// answers) but leaves the mouse only the default (MayChoose).
func Coverage(own image.Rectangle, self uint32, above []Above) (covered, overlaid bool) {
	for _, a := range above {
		if !a.Shows || a.Frame || !a.Rect.Overlaps(own) {
			continue
		}
		switch {
		case !a.clickThrough():
			covered = true
		case a.PID != self:
			overlaid = true
		}
	}
	return covered, overlaid
}

// Over is the button of window self that a press at a point reaches: the button under it only when self is the window
// on top there (top: WindowFromPoint's root window, which passes over windows that let every click through), else -1.
// Every open window of the client's hears every press through the same hooks; this keeps a press over two of them for
// the one the person sees.
func Over(self, top uintptr, button int) int {
	if top != self {
		return -1
	}
	return button
}

// MayChoose says whether a choice of button counts: the default (Don't allow, Stay paused, Cancel), which only
// narrows, always; another only while no other program's window that lets clicks through lies over the window, for a
// press of the mouse (overlaid; the keyboard gives false), and while the window shows what the client drew there
// (asDrawn), since any program may draw on another's window.
func MayChoose(button, def int, overlaid, asDrawn bool) bool {
	return button == def || (!overlaid && asDrawn)
}

// ShowsAsDrawn compares what Windows read back of the window's client area (read: 32 bits a pixel, BGRX, top down,
// stride bytes a row) with the picture the client painted there (bgra, w×h, BGRX, at scale). readable is false when the
// read cannot be the window's at all: too short, or black throughout while the picture is not (what Windows gives
// where it does not let the window be read); same is then false too, and the caller says what that means.
func ShowsAsDrawn(read []byte, stride int, bgra []byte, w, h, scale int) (same, readable bool) {
	if w <= 0 || h <= 0 || scale <= 0 || len(bgra) < w*h*4 || stride < w*scale*4 || len(read) < stride*(h*scale-1)+w*scale*4 {
		return false, false
	}
	// Every pixel of the window counts: at a scale, each of the picture's pixels is a square of them, and a label can
	// be changed by a few.
	same, black, blank := true, true, true
	for y := 0; y < h*scale; y++ {
		for x := 0; x < w*scale; x++ {
			want := bgra[((y/scale)*w+x/scale)*4:][:3]
			got := read[y*stride+x*4:][:3]
			if want[0]|want[1]|want[2] != 0 {
				blank = false
			}
			if got[0]|got[1]|got[2] != 0 {
				black = false
			}
			if got[0] != want[0] || got[1] != want[1] || got[2] != want[2] {
				same = false
			}
		}
	}
	if black && !blank {
		return false, false
	}
	return same, true
}

// ExcludesFromCapture says whether SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) keeps a window out of captures:
// only from Windows 10 2004 (build 19041). Before, the call succeeds and acts as WDA_MONITOR, which leaves the window
// black in every capture: the frame is then hidden for the moment of each screenshot (Frame.Hidden) instead.
func ExcludesFromCapture(build uint32, setOK bool) bool { return setOK && build >= 19041 }
