// The windows of a Mac as Sleutel sees them (DESIGN device-control §2.3, §2.8, §5.4, §6.4): what
// CGWindowListCopyWindowInfo says of each window on the screen (its number, its process and that process's name, its
// title, its layer, how transparent it is, where it is in points), read into Go's values by source_darwin.go and made
// here into the screen's windows in the space's pixels, the same Window the agent reads on every platform; and the
// window that has the keyboard. Pure, so that what is a window, an app, a terminal, the client's own and a window that
// takes no clicks is tested on every system.
package screen

import (
	"image"
	"math"
	"strings"

	"sleutel/client/internal/protocol"
)

// num reads a CFNumber as CoreFoundation's values come into Go: an integer or a CGFloat.
func num(v any) (float64, bool) {
	switch n := v.(type) {
	case int64:
		return float64(n), true
	case int:
		return float64(n), true
	case int32:
		return float64(n), true
	case float64:
		return n, true
	case float32:
		return float64(n), true
	}
	return 0, false
}

// macInfo is what one window's dictionary says: its number, process, layer, where it is (points, the bounds'
// fractions as they are), whether it shows, and its alpha.
type macInfo struct {
	id        uint32
	pid       int
	owner     string
	title     string
	layer     int
	bounds    [4]float64 // x, y, width, height
	onScreen  bool
	alpha     float64
	hasBounds bool
}

func readInfo(m map[string]any) macInfo {
	var w macInfo
	if n, ok := num(m["kCGWindowNumber"]); ok {
		w.id = uint32(n)
	}
	if n, ok := num(m["kCGWindowOwnerPID"]); ok {
		w.pid = int(n)
	}
	w.owner, _ = m["kCGWindowOwnerName"].(string)
	w.title, _ = m["kCGWindowName"].(string)
	if n, ok := num(m["kCGWindowLayer"]); ok {
		w.layer = int(n)
	}
	w.alpha = 1
	if n, ok := num(m["kCGWindowAlpha"]); ok {
		w.alpha = n
	}
	w.onScreen = true // listed with kCGWindowListOptionOnScreenOnly: on the screen unless it says it is not
	if b, ok := m["kCGWindowIsOnscreen"].(bool); ok {
		w.onScreen = b
	}
	if b, ok := m["kCGWindowBounds"].(map[string]any); ok {
		x, ok1 := num(b["X"])
		y, ok2 := num(b["Y"])
		wd, ok3 := num(b["Width"])
		ht, ok4 := num(b["Height"])
		w.bounds, w.hasBounds = [4]float64{x, y, wd, ht}, ok1 && ok2 && ok3 && ok4
	}
	return w
}

// rect is where a window is in the space's pixels: every pixel it touches.
func (w macInfo) rect(s int) image.Rectangle {
	f := float64(s)
	return image.Rect(int(math.Floor(w.bounds[0]*f)), int(math.Floor(w.bounds[1]*f)),
		int(math.Ceil((w.bounds[0]+w.bounds[2])*f)), int(math.Ceil((w.bounds[1]+w.bounds[3])*f)))
}

// points is where a window is in whole points, as macOS's accessibility gives a window's frame.
func (w macInfo) points() image.Rectangle {
	return image.Rect(int(math.Round(w.bounds[0])), int(math.Round(w.bounds[1])),
		int(math.Round(w.bounds[0]+w.bounds[2])), int(math.Round(w.bounds[1]+w.bounds[3])))
}

// AXFrame is a window's frame as macOS's accessibility gives it (its AXPosition and AXSize, in points) in whole points,
// rounded as the window list's bounds are (points), so that MacFocus finds the focused window by its frame also on a
// display left of or above the main one, where the points are negative.
func AXFrame(x, y, w, h float64) image.Rectangle {
	return image.Rect(int(math.Round(x)), int(math.Round(y)), int(math.Round(x+w)), int(math.Round(y+h)))
}

var macTerminals = protocol.Terminals()["macos"]

// MacTerminal names the terminal or the app that runs what is typed into it (terminals.json, macos) that an app is, by
// its bundle id in any case; empty for any other app.
func MacTerminal(bundle string) string {
	if bundle == "" {
		return ""
	}
	for _, t := range macTerminals {
		if strings.EqualFold(t.Match, bundle) {
			return t.Name
		}
	}
	return ""
}

// MacWindows makes the windows macOS listed (front first) into the screen's windows from the bottom up, in the pixels
// of the space of ds. self is the client's process; frame names the windows of the client's own frame, which let every
// click through; bundle gives an app's bundle id by its process. A window that is not on the screen, or has no size, is
// none. A fully transparent window takes no click (macOS lets clicks through a window that draws nothing), but it stays
// listed: what it is, and so whether it is the client's own, stays known. Without the grant to record the screen,
// macOS gives no title of another program's window: such a window is listed without one.
func MacWindows(infos []map[string]any, ds []MacDisplay, self int, frame func(id uint32) bool, bundle func(pid int) string) []Window {
	s := MacScale(ds)
	out := make([]Window, 0, len(infos))
	for i := len(infos) - 1; i >= 0; i-- {
		w := readInfo(infos[i])
		if !w.onScreen || !w.hasBounds || w.bounds[2] <= 0 || w.bounds[3] <= 0 {
			continue
		}
		win := Window{ID: w.id, Rect: w.rect(s), Title: w.title, PID: w.pid, App: w.owner}
		if bundle != nil && w.pid > 0 {
			win.Class = bundle(w.pid)
			win.Terminal = MacTerminal(win.Class)
		}
		if w.alpha <= 0 || (frame != nil && w.pid == self && frame(w.id)) {
			win.Input = []image.Rectangle{}
		}
		out = append(out, win)
	}
	return out
}

// MacFocus is the window that has the keyboard, from macOS's accessibility: the focused app's process pid, and its
// focused window's frame (whole points) and title, empty where it names none. The window is the app's listed window of
// that frame (of that title too where two have it, else the front one); where the frame is none of its listed windows,
// the app's front window of the normal layer, which is where macOS gives the app's keys. False where the app has no
// window on the screen, or there is no focused app: the client then cannot tell where keys would go.
func MacFocus(infos []map[string]any, pid int, frame image.Rectangle, title string) (uint32, bool) {
	if pid <= 0 {
		return 0, false
	}
	var byFrame, byBoth, front uint32
	for _, m := range infos {
		w := readInfo(m)
		if w.pid != pid || !w.onScreen || !w.hasBounds || w.bounds[2] <= 0 || w.bounds[3] <= 0 {
			continue
		}
		if !frame.Empty() && w.points() == frame {
			if byFrame == 0 {
				byFrame = w.id
			}
			if byBoth == 0 && title != "" && w.title == title {
				byBoth = w.id
			}
		}
		if front == 0 && w.layer == 0 {
			front = w.id
		}
	}
	for _, id := range []uint32{byBoth, byFrame, front} {
		if id != 0 {
			return id, true
		}
	}
	return 0, false
}

// MacCovering says whether a window of another program lies over r (Quartz's points) of the client's own window own,
// in macOS's list (front first): a window before it that shows something (not fully transparent), of another process,
// that meets r. A window that lets every click through counts: it can show anything over a button the person then
// clicks. The client's own windows (the frame) do not. Where own is not in the list, nothing can be told, and it
// counts as covered.
func MacCovering(infos []map[string]any, self int, own uint32, r image.Rectangle) bool {
	for _, m := range infos {
		w := readInfo(m)
		if w.id == own {
			return false
		}
		if w.pid == self || !w.onScreen || !w.hasBounds || w.alpha <= 0 {
			continue
		}
		if w.rect(1).Overlaps(r) {
			return true
		}
	}
	return true
}
