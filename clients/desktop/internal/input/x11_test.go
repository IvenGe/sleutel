//go:build linux && x11test

// The tests of the mouse and keyboard on a real X server (xvfb-run -a -s '-screen 0 1920x1080x24' go test -tags
// x11test): test windows the test draws itself through xgb read the events as an app of the person's reads them, and
// what lands there is what Sleutel sent through XTEST, at the points of the screen a screenshot's pixels map to.
package input

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/xconn"
)

// TestMain runs these tests on an X server of their own: they move the pointer, click and type, and go test runs the
// tests of internal/ui/x11 at the same time on the X server of xvfb-run, whose windows must get none of it.
func TestMain(m *testing.M) {
	d, stop, err := testwin.Start(1920, 1080, 24)
	if err != nil {
		fmt.Fprintln(os.Stderr, "no X server of their own for the input's tests:", err)
		os.Exit(1)
	}
	os.Setenv("DISPLAY", d)
	os.Setenv("XAUTHORITY", "/dev/null")
	code := m.Run()
	stop()
	os.Exit(code)
}

var slate = color.RGBA{0x40, 0x60, 0x80, 0xff}

// open gives the device as the client opens it.
func open(t *testing.T) *X11 {
	t.Helper()
	d, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	return d
}

const pointerEvents = xproto.EventMaskButtonPress | xproto.EventMaskButtonRelease | xproto.EventMaskPointerMotion

// pad is a test window over the whole screen that reads the pointer: what an app under the pointer gets.
func pad(t *testing.T) (*testwin.X, <-chan xgb.Event) {
	x := testwin.Dial(t)
	w := x.Backdrop(t, slate)
	x.Select(t, w, pointerEvents|xproto.EventMaskKeyPress|xproto.EventMaskKeyRelease)
	x.Focus(t, w)
	return x, x.Events()
}

// focused is the top-level window that has the keyboard, as the screen names it for the step's decision.
func focused(t *testing.T, x *testwin.X) uint32 {
	t.Helper()
	w, err := xconn.Focus(x.C, x.Screen.Root)
	if err != nil {
		t.Fatal(err)
	}
	return uint32(w)
}

// collect takes the events that come until none has come for a while.
func collect(evs <-chan xgb.Event, quiet time.Duration) []xgb.Event {
	var out []xgb.Event
	for {
		select {
		case ev := <-evs:
			out = append(out, ev)
		case <-time.After(quiet):
			return out
		}
	}
}

func presses(evs []xgb.Event) []xproto.ButtonPressEvent {
	var out []xproto.ButtonPressEvent
	for _, ev := range evs {
		if e, ok := ev.(xproto.ButtonPressEvent); ok {
			out = append(out, e)
		}
	}
	return out
}

func releases(evs []xgb.Event) []xproto.ButtonReleaseEvent {
	var out []xproto.ButtonReleaseEvent
	for _, ev := range evs {
		if e, ok := ev.(xproto.ButtonReleaseEvent); ok {
			out = append(out, e)
		}
	}
	return out
}

func TestAClickAtShotCoordinatesLandsAtTheMappedScreenPoint(t *testing.T) {
	x, evs := pad(t)
	d := open(t)
	b := x.Bounds()
	w, h := fit.Size(b.Dx(), b.Dy(), fit.Default)
	shot := fit.Shot{Screen: b, W: w, H: h}
	for _, c := range []struct {
		x, y   int
		button Button
	}{{412, 300, Left}, {0, 0, Left}, {w - 1, h - 1, Right}, {728, 409, Middle}} {
		p, ok := shot.Point(c.x, c.y)
		if !ok {
			t.Fatalf("%d, %d is in the shot", c.x, c.y)
		}
		collect(evs, 50*time.Millisecond)
		if err := d.Move(p); err != nil {
			t.Fatal(err)
		}
		if err := d.Click(c.button, 1, nil); err != nil {
			t.Fatal(err)
		}
		got := collect(evs, 200*time.Millisecond)
		ps, rs := presses(got), releases(got)
		if len(ps) != 1 || len(rs) != 1 {
			t.Fatalf("%d presses, %d releases for one click", len(ps), len(rs))
		}
		if e := ps[0]; int(e.RootX) != p.X || int(e.RootY) != p.Y || e.Detail != xproto.Button(c.button) {
			t.Errorf("shot %d, %d: the click landed at %d, %d with button %d; want %v, button %d", c.x, c.y, e.RootX, e.RootY, e.Detail, p, c.button)
		}
		if at, err := d.Pointer(); err != nil || at != p {
			t.Errorf("the pointer is at %v (%v), want %v", at, err, p)
		}
	}
	// 412, 300 of a shot of 1456×819 of a screen of 1920×1080 is 543, 396 of the screen.
	if b.Dx() == 1920 && b.Dy() == 1080 {
		if p, _ := shot.Point(412, 300); p != image.Pt(543, 396) {
			t.Errorf("412, 300 maps to %v", p)
		}
	}
}

// typed reads the keys a test window gets as the characters an app makes of them, as they come: by the keyboard map as
// it is when the key comes, read again each time the server says it changed. It ends when no event came for quiet.
func typed(t *testing.T, x *testwin.X, evs <-chan xgb.Event, quiet time.Duration) string {
	t.Helper()
	setup := xproto.Setup(x.C)
	read := func() Keymap {
		n := int(setup.MaxKeycode) - int(setup.MinKeycode) + 1
		r, err := xproto.GetKeyboardMapping(x.C, setup.MinKeycode, byte(n)).Reply()
		if err != nil { // the test's own goroutine reads the events: no Fatal there
			t.Error(err)
			return Keymap{}
		}
		syms := make([]uint32, len(r.Keysyms))
		for i, s := range r.Keysyms {
			syms[i] = uint32(s)
		}
		return Keymap{Min: uint8(setup.MinKeycode), Per: int(r.KeysymsPerKeycode), Syms: syms}
	}
	m := read()
	var b strings.Builder
	for {
		var ev xgb.Event
		select {
		case ev = <-evs:
		case <-time.After(quiet):
			return b.String()
		}
		switch e := ev.(type) {
		case xproto.MappingNotifyEvent:
			if e.Request == xproto.MappingKeyboard {
				m = read()
			}
		case xproto.KeyPressEvent:
			sym := m.Sym(uint8(e.Detail), e.State&xproto.ModMaskShift != 0)
			switch {
			case sym == 0xff0d:
				b.WriteRune('\n')
			case sym >= 0xffe1 && sym <= 0xffee: // a modifier: nothing typed
			case sym >= 0x1000000:
				b.WriteRune(rune(sym - 0x1000000))
			case sym > 0 && sym < 0x100:
				b.WriteRune(rune(sym))
			default:
				fmt.Fprintf(&b, "⟦%x⟧", sym)
			}
		}
	}
}

func TestTypingReachesTheTestWindowAlsoACharacterTheKeymapLacks(t *testing.T) {
	x, evs := pad(t)
	d := open(t)
	before, err := d.keymap()
	if err != nil {
		t.Fatal(err)
	}
	text := "Hello, World! 1+1=2 é€ß ünïcode\nnext line"
	for _, r := range "é€ßüï" {
		sym, _ := SymOf(r)
		if _, _, ok := before.Find(sym); ok {
			t.Fatalf("%c is on this keyboard map: the test needs one that lacks it", r)
		}
	}
	collect(evs, 50*time.Millisecond)
	got := make(chan string, 1)
	go func() { got <- typed(t, x, evs, time.Second) }()
	if err := d.Type(context.Background(), text, focused(t, x)); err != nil {
		t.Fatal(err)
	}
	if got := <-got; got != text {
		t.Errorf("the window got %q, want %q", got, text)
	}
	after, err := d.keymap()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(before.Syms, after.Syms) {
		t.Error("the keyboard map is not put back as it was")
	}
	if held := heldKeys(t, x); len(held) > 0 {
		t.Errorf("keys still held: %v", held)
	}
}

// heldKeys are the keys the server has down.
func heldKeys(t *testing.T, x *testwin.X) []int {
	r, err := xproto.QueryKeymap(x.C).Reply()
	if err != nil {
		t.Fatal(err)
	}
	var out []int
	for i, b := range r.Keys {
		for bit := 0; bit < 8; bit++ {
			if b&(1<<bit) != 0 {
				out = append(out, i*8+bit)
			}
		}
	}
	return out
}

func TestScrollDragDoubleAndTripleClickKeysWithModifiersAndAKeyRepeated100Times(t *testing.T) {
	x, evs := pad(t)
	d := open(t)
	m, err := d.keymap()
	if err != nil {
		t.Fatal(err)
	}
	codeOf := func(sym uint32) xproto.Keycode {
		c, _, ok := m.Find(sym)
		if !ok {
			t.Fatalf("no key for %x", sym)
		}
		return xproto.Keycode(c)
	}
	p := image.Pt(700, 500)
	if err := d.Move(p); err != nil {
		t.Fatal(err)
	}
	collect(evs, 50*time.Millisecond)

	t.Run("scroll in four directions", func(t *testing.T) {
		for dir, button := range map[string]xproto.Button{"up": 4, "down": 5, "left": 6, "right": 7} {
			if err := d.Scroll(dir, 3, nil); err != nil {
				t.Fatal(err)
			}
			ps := presses(collect(evs, 150*time.Millisecond))
			if len(ps) != 3 || slices.ContainsFunc(ps, func(e xproto.ButtonPressEvent) bool { return e.Detail != button || int(e.RootX) != p.X }) {
				t.Errorf("%s: %+v", dir, ps)
			}
		}
	})
	t.Run("double and triple click", func(t *testing.T) {
		for times := 2; times <= 3; times++ {
			if err := d.Click(Left, times, nil); err != nil {
				t.Fatal(err)
			}
			got := collect(evs, 150*time.Millisecond)
			ps, rs := presses(got), releases(got)
			if len(ps) != times || len(rs) != times {
				t.Fatalf("%d clicks: %d presses, %d releases", times, len(ps), len(rs))
			}
			// An app counts them as one double or triple click when they come within its time (400 ms at most).
			if span := ps[len(ps)-1].Time - ps[0].Time; span > 400 {
				t.Errorf("%d clicks over %d ms", times, span)
			}
		}
	})
	t.Run("a click with shift held", func(t *testing.T) {
		mods, _ := Mods("shift")
		if err := d.Click(Left, 1, mods); err != nil {
			t.Fatal(err)
		}
		ps := presses(collect(evs, 150*time.Millisecond))
		if len(ps) != 1 || ps[0].State&xproto.ModMaskShift == 0 {
			t.Errorf("%+v", ps)
		}
	})
	t.Run("drag", func(t *testing.T) {
		from, to := image.Pt(300, 300), image.Pt(900, 650)
		if err := d.Drag(from, to, nil); err != nil {
			t.Fatal(err)
		}
		got := collect(evs, 200*time.Millisecond)
		ps, rs := presses(got), releases(got)
		if len(ps) != 1 || int(ps[0].RootX) != from.X || int(ps[0].RootY) != from.Y || len(rs) != 1 || int(rs[0].RootX) != to.X || int(rs[0].RootY) != to.Y {
			t.Fatalf("presses %+v, releases %+v", ps, rs)
		}
		moved := 0
		for _, ev := range got {
			if e, ok := ev.(xproto.MotionNotifyEvent); ok && e.State&xproto.ButtonMask1 != 0 {
				moved++
			}
		}
		if moved < 2 {
			t.Errorf("%d motions with the button held: an app sees no drag", moved)
		}
	})
	t.Run("keys with modifiers", func(t *testing.T) {
		for _, c := range []struct {
			text string
			sym  uint32
			mask uint16
		}{{"ctrl+s", 's', xproto.ModMaskControl}, {"ctrl+shift+t", 't', xproto.ModMaskControl | xproto.ModMaskShift}, {"alt+F4", 0xffc1, xproto.ModMask1}, {"shift+Tab", 0xff09, xproto.ModMaskShift}} {
			keys, err := Keys(c.text)
			if err != nil {
				t.Fatal(err)
			}
			if err := d.Keys(context.Background(), keys, 1, focused(t, x)); err != nil {
				t.Fatal(err)
			}
			var main []xproto.KeyPressEvent
			for _, ev := range collect(evs, 150*time.Millisecond) {
				if e, ok := ev.(xproto.KeyPressEvent); ok && e.Detail == codeOf(c.sym) {
					main = append(main, e)
				}
			}
			if len(main) != 1 || main[0].State&c.mask != c.mask {
				t.Errorf("%s: %+v", c.text, main)
			}
		}
	})
	t.Run("a key repeated 100 times", func(t *testing.T) {
		keys, _ := Keys("Return")
		if err := d.Keys(context.Background(), keys, 100, focused(t, x)); err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, ev := range collect(evs, 300*time.Millisecond) {
			if e, ok := ev.(xproto.KeyPressEvent); ok && e.Detail == codeOf(0xff0d) {
				n++
			}
		}
		if n != 100 {
			t.Errorf("Return came %d times", n)
		}
	})
	if held := heldKeys(t, x); len(held) > 0 {
		t.Errorf("keys still held: %v", held)
	}
	if q, err := xproto.QueryPointer(x.C, x.Screen.Root).Reply(); err != nil || q.Mask&(xproto.ButtonMask1|xproto.ButtonMask2|xproto.ButtonMask3) != 0 {
		t.Errorf("a button is still held: %v", err)
	}
}

func TestReleaseLetsGoOfWhatIsHeldAndAnEndedTypeStopsThere(t *testing.T) {
	x, evs := pad(t)
	d := open(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := d.Type(ctx, strings.Repeat("a", 500), focused(t, x)); err == nil {
		t.Error("an ended type said nothing")
	}
	got := typed(t, x, evs, 200*time.Millisecond)
	if len(got) > 1 {
		t.Errorf("an ended type typed %d characters", len(got))
	}
	d.Release()
	if held := heldKeys(t, x); len(held) > 0 {
		t.Errorf("keys still held: %v", held)
	}
}
