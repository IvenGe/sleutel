// The test of which window of another program covers a button of the Mac client's own window, from macOS's window
// list.
package screen

import (
	"image"
	"testing"
)

func TestAWindowOfAnotherProgramOverTheClientsButtonCoversIt(t *testing.T) {
	const self = 500
	win := func(id, pid, layer int, alpha float64, x, y, w, h float64) map[string]any {
		return map[string]any{"kCGWindowNumber": int64(id), "kCGWindowOwnerPID": int64(pid), "kCGWindowLayer": int64(layer),
			"kCGWindowAlpha": alpha, "kCGWindowBounds": map[string]any{"X": x, "Y": y, "Width": w, "Height": h}}
	}
	own := win(7, self, 8, 1, 400, 300, 500, 260)
	button := image.Rect(780, 520, 880, 550) // Allow, in Quartz's points
	cases := []struct {
		name  string
		list  []map[string]any // front first
		cover bool
	}{
		{"nothing over the question", []map[string]any{win(1, 90, 24, 1, 0, 0, 1440, 24), own, win(3, 91, 0, 1, 0, 0, 1440, 900)}, false},
		{"another program's window over the button", []map[string]any{win(2, 91, 3, 1, 700, 500, 300, 100), own}, true},
		{"an overlay that lets clicks through but shows something over the button", []map[string]any{win(2, 92, 25, 0.4, 0, 0, 1440, 900), own}, true},
		{"a window that draws nothing at all", []map[string]any{win(2, 92, 25, 0, 0, 0, 1440, 900), own}, false},
		{"another window over the question but not over the button", []map[string]any{win(2, 91, 3, 1, 400, 300, 100, 100), own}, false},
		{"the client's own frame over it", []map[string]any{win(4, self, 1000, 1, 0, 0, 1440, 900), own}, false},
		{"a window behind the question", []map[string]any{own, win(2, 91, 0, 1, 700, 500, 300, 100)}, false},
		{"the question is not on the screen at all", []map[string]any{win(2, 91, 0, 1, 0, 0, 10, 10)}, true},
	}
	for _, c := range cases {
		if got := MacCovering(c.list, self, 7, button); got != c.cover {
			t.Errorf("%s: covered %v, want %v", c.name, got, c.cover)
		}
	}
}
