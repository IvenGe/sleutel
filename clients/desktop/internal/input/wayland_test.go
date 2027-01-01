// The mouse and keyboard of a Wayland desktop as its RemoteDesktop portal takes them (DESIGN device-control §6.2, step
// P9), decided from given values only: the evdev codes of the buttons, the discrete steps of a scroll, the keysym of
// every key name the X11, Windows and macOS clients know and of every character, and the point of a stream's logical
// size that a pixel of the desktop's screenshot is, with several screens and fractional scales.
package input

import (
	"fmt"
	"image"
	"math"
	"strings"
	"testing"
)

func TestTheMouseButtonsAreTheirEvdevCodes(t *testing.T) {
	for b, want := range map[Button]int32{Left: 0x110, Right: 0x111, Middle: 0x112} {
		if got, ok := EvdevOf(b); !ok || got != want {
			t.Errorf("button %d: %#x %v, want %#x", b, got, ok, want)
		}
	}
	for _, b := range []Button{0, 4, 5, 9} {
		if got, ok := EvdevOf(b); ok {
			t.Errorf("button %d is no button of a click: %#x", b, got)
		}
	}
}

func TestAScrollIsOneDiscreteStepANotchOnItsAxis(t *testing.T) {
	for dir, want := range map[string][2]int32{"up": {0, -1}, "down": {0, 1}, "left": {1, -1}, "right": {1, 1}} {
		axis, step, ok := AxisOf(dir)
		if !ok || int32(axis) != want[0] || step != want[1] {
			t.Errorf("%s: axis %d step %d %v, want %v", dir, axis, step, ok, want)
		}
	}
	for _, dir := range []string{"", "Up", "sideways", "forward"} {
		if _, _, ok := AxisOf(dir); ok {
			t.Errorf("%q is no way to scroll", dir)
		}
	}
}

// Every key name the clients know (the X names, the other names, F1 to F35, the keypad's digits) is a keysym
// NotifyKeyboardKeysym takes: the same keysym the X11 client presses, as a positive 32-bit number.
func TestEveryKeyNameIsTheKeysymTheDesktopIsSent(t *testing.T) {
	var all []string
	for n := range names {
		all = append(all, n)
	}
	for n := range aliases {
		all = append(all, n)
	}
	for i := 1; i <= 35; i++ {
		all = append(all, fmt.Sprintf("F%d", i))
	}
	for i := 0; i <= 9; i++ {
		all = append(all, fmt.Sprintf("KP_%d", i))
	}
	all = append(all, "a", "Z", "5", "é", "€", "α")
	for _, n := range all {
		ks, err := Keys(n)
		if err != nil {
			t.Fatalf("%q: %v", n, err)
		}
		sym := ks[0][0]
		got := WaylandSym(sym)
		if got <= 0 || int64(got) > math.MaxInt32 {
			t.Errorf("%q: %#x is no keysym the portal takes", n, got)
		}
		if sym < 0x1000000 && uint32(got) != sym {
			t.Errorf("%q: the portal is sent %#x, the X11 client presses %#x", n, got, sym)
		}
	}
	for n, want := range map[string]int32{"Return": 0xff0d, "ctrl": 0xffe3, "super": 0xffeb, "F12": 0xffc9, "KP_Enter": 0xff8d, "XF86AudioMute": 0x1008ff12, "€": 0x20ac, "α": 0x7e1} {
		ks, _ := Keys(n)
		if got := WaylandSym(ks[0][0]); got != want {
			t.Errorf("%q: %#x, want %#x", n, got, want)
		}
	}
}

// A character is typed as its own keysym where it has one (Latin-1 as itself, € as EuroSign, Greek and Cyrillic
// letters as theirs: a keyboard layout names its keys so, and the desktop finds a key by that name), else as its
// Unicode keysym, 0x1000000 + its code point; a line break is Return and a tab Tab.
func TestACharacterIsTypedAsItsOwnKeysymElseItsUnicodeKeysym(t *testing.T) {
	cases := map[rune]int32{
		'a': 0x61, 'Z': 0x5a, ' ': 0x20, '~': 0x7e, 'é': 0xe9, 'ß': 0xdf, 'ÿ': 0xff,
		'€': 0x20ac, 'α': 0x7e1, 'Ω': 0x7d9, 'а': 0x6c1, 'Я': 0x6f1, 'ł': 0x1b3, 'ő': 0x1f5, 'א': 0xce0, 'ก': 0xda1,
		'日': 0x10065e5, '😀': 0x101f600, 'ə': 0x1000259, '\n': 0xff0d, '\t': 0xff09,
	}
	for r, want := range cases {
		syms, err := WaylandSyms(string(r))
		if err != nil || len(syms) != 1 || syms[0] != want {
			t.Errorf("%q: %#x %v, want %#x", r, syms, err, want)
		}
	}
	syms, err := WaylandSyms("Hé\r\n€")
	if err != nil || fmt.Sprintf("%#x", syms) != "[0x48 0xe9 0xff0d 0x20ac]" {
		t.Errorf("%#x %v", syms, err)
	}
	if _, err := WaylandSyms("a\x07b"); err == nil {
		t.Error("a control character cannot be typed")
	}
	// The table holds only keysyms of their own: none is a Unicode keysym, none a Latin-1 one, each its character's.
	for r, s := range unicodeKeysyms {
		if r <= 0xff || s >= 0x1000000 || s <= 0xff {
			t.Errorf("%U: %#x", r, s)
		}
	}
	if len(unicodeKeysyms) < 700 {
		t.Errorf("only %d characters with keysyms of their own", len(unicodeKeysyms))
	}
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

// The scale between the desktop's screenshot and the streams of the session is read from the streams' sizes: the
// screenshot shows all of them, in pixels, and a stream's size is in the desktop's logical pixels.
func TestAPixelOfTheScreenshotIsAPointOfAStreamsLogicalSize(t *testing.T) {
	one := []Stream{{ID: 51, W: 1920, H: 1080}}
	at125 := []Stream{{ID: 51, W: 2048, H: 1152}}                                                  // 2560×1440 at 125 %
	at150 := []Stream{{ID: 51, W: 1920, H: 1080}}                                                  // 2880×1620 at 150 %
	two := []Stream{{ID: 51, W: 1920, H: 1080}, {ID: 52, X: 1920, Y: 0, W: 2048, H: 1152}}         // a 1080p screen and a 1440p one at 125 %
	left := []Stream{{ID: 61, X: 0, Y: 200, W: 1280, H: 800}, {ID: 62, X: 1280, W: 1920, H: 1080}} // a screen left of the main one, lower
	stacked := []Stream{{ID: 71, W: 1920, H: 1080}, {ID: 72, Y: 1080, W: 1920, H: 1080}}
	type want struct {
		id   uint32
		x, y float64
	}
	cases := []struct {
		name    string
		pic     image.Rectangle
		streams []Stream
		p       image.Point
		want    want
	}{
		{"the top left pixel", image.Rect(0, 0, 1920, 1080), one, image.Pt(0, 0), want{51, 0.5, 0.5}},
		{"the bottom right pixel", image.Rect(0, 0, 1920, 1080), one, image.Pt(1919, 1079), want{51, 1919.5, 1079.5}},
		{"125 %: the middle", image.Rect(0, 0, 2560, 1440), at125, image.Pt(1280, 720), want{51, 1024.4, 576.4}},
		{"125 %: the bottom right pixel stays inside", image.Rect(0, 0, 2560, 1440), at125, image.Pt(2559, 1439), want{51, 2047.6, 1151.6}},
		{"150 %: the top left pixel", image.Rect(0, 0, 2880, 1620), at150, image.Pt(0, 0), want{51, 1.0 / 3, 1.0 / 3}},
		{"150 %: the bottom right pixel", image.Rect(0, 0, 2880, 1620), at150, image.Pt(2879, 1619), want{51, 2879.5 / 1.5, 1619.5 / 1.5}},
		{"200 %", image.Rect(0, 0, 3840, 2160), one, image.Pt(1, 1), want{51, 0.75, 0.75}},
		{"two screens: the last pixel of the first", image.Rect(0, 0, 4960, 1440), two, image.Pt(2399, 100), want{51, 2399.5 / 1.25, 100.5 / 1.25}},
		{"two screens: the first pixel of the second", image.Rect(0, 0, 4960, 1440), two, image.Pt(2400, 100), want{52, 2400.5/1.25 - 1920, 100.5 / 1.25}},
		{"two screens: the bottom right of the second", image.Rect(0, 0, 4960, 1440), two, image.Pt(4959, 1439), want{52, 4959.5/1.25 - 1920, 1439.5 / 1.25}},
		{"a screen left of the main one", image.Rect(0, 0, 3200, 1080), left, image.Pt(10, 300), want{61, 10.5, 300.5 - 200}},
		{"the main one, right of it", image.Rect(0, 0, 3200, 1080), left, image.Pt(1280, 0), want{62, 0.5, 0.5}},
		{"stacked: the lower screen", image.Rect(0, 0, 1920, 2160), stacked, image.Pt(5, 1080), want{72, 5.5, 0.5}},
	}
	for _, c := range cases {
		got, err := PlaceOf(c.pic, c.streams, c.p)
		if err != nil || got.Stream != c.want.id || !near(got.X, c.want.x) || !near(got.Y, c.want.y) {
			t.Errorf("%s: %+v %v, want %+v", c.name, got, err, c.want)
		}
	}
	refused := []struct {
		name    string
		pic     image.Rectangle
		streams []Stream
		p       image.Point
		says    string
	}{
		{"below the first of two screens of other heights", image.Rect(0, 0, 4960, 1440), two, image.Pt(100, 1400), "between"},
		{"left of the lower screen, above it", image.Rect(0, 0, 3200, 1080), left, image.Pt(10, 100), "between"},
		{"one of two screens shared", image.Rect(0, 0, 3840, 1080), one, image.Pt(10, 10), "every screen"},
		{"no screen shared", image.Rect(0, 0, 1920, 1080), nil, image.Pt(10, 10), "shared no screen"},
		{"no screenshot yet", image.Rectangle{}, one, image.Pt(10, 10), "screenshot"},
		{"outside the screenshot", image.Rect(0, 0, 1920, 1080), one, image.Pt(1920, 10), "outside"},
		{"left of the screenshot", image.Rect(0, 0, 1920, 1080), one, image.Pt(-1, 10), "outside"},
		{"a stream of no size", image.Rect(0, 0, 1920, 1080), []Stream{{ID: 9}}, image.Pt(10, 10), "shared no screen"},
	}
	for _, c := range refused {
		got, err := PlaceOf(c.pic, c.streams, c.p)
		if err == nil || !strings.Contains(err.Error(), c.says) {
			t.Errorf("%s: %+v %v, want an error that says %q", c.name, got, err, c.says)
		}
	}
}

// The person can share only some of the screens in the desktop's dialog (SelectSources lets them choose several): then
// the screenshot shows screens the streams do not, and a pixel of one of those is no place on a shared one. The streams
// must start where the desktop's layout does (0, 0), and be as many as the screens the desktop has, where the client can
// count them (the XWayland server's monitors); else the click is refused with the words that say to choose every screen.
func TestAPixelOfAScreenThatWasNotSharedIsNoPlace(t *testing.T) {
	pic := image.Rect(0, 0, 3840, 2160) // four 1920×1080 screens in a 2×2 grid at 100 %
	grid := []Stream{{ID: 1, W: 1920, H: 1080}, {ID: 2, X: 1920, W: 1920, H: 1080}, {ID: 3, Y: 1080, W: 1920, H: 1080}, {ID: 4, X: 1920, Y: 1080, W: 1920, H: 1080}}
	for _, c := range []struct {
		name    string
		streams []Stream
		screens int
		p       image.Point
	}{
		{"only the top left one shared", grid[:1], 4, image.Pt(3000, 1500)},
		{"only the top left one shared, a pixel on it", grid[:1], 4, image.Pt(100, 100)},
		{"only the bottom right one shared", grid[3:], 0, image.Pt(3000, 1500)},
		{"three of the four shared", grid[:3], 4, image.Pt(100, 100)},
	} {
		if got, err := PlaceOn(pic, c.streams, c.p, c.screens); err == nil || !strings.Contains(err.Error(), "choose every screen") {
			t.Errorf("%s: %+v %v", c.name, got, err)
		}
	}
	for _, c := range []struct {
		p    image.Point
		id   uint32
		x, y float64
	}{{image.Pt(3000, 1500), 4, 1080.5, 420.5}, {image.Pt(100, 1700), 3, 100.5, 620.5}, {image.Pt(3000, 100), 2, 1080.5, 100.5}} {
		got, err := PlaceOn(pic, grid, c.p, 4)
		if err != nil || got.Stream != c.id || !near(got.X, c.x) || !near(got.Y, c.y) {
			t.Errorf("every screen shared, %v: %+v %v", c.p, got, err)
		}
	}
}
