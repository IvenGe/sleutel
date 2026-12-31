// The tests of what the Mac client decides of the person at the Mac (DESIGN device-control §1.8, §2.8, §6.4): which
// event an active event tap sees is the person taking over, when the tap is enabled again, the stop key as Carbon
// registers it, and where the frame and its label stand on each display. Pure: run on every system.
package mac

import (
	"image"
	"reflect"
	"testing"
)

const self = 4321

// An event whose source process is not the client is the person: the hardware's (process 0) and another program's
// alike. Presses, moves, drags, the wheel, the modifier keys, the trackpad's gestures and a tablet's pen count; a
// release does not, nor the end of a gesture (a key held, or a gesture begun, before Sleutel began ends then). A tap that macOS turned off for its time is turned on again, and one it turned
// off for the person's input is the person.
func TestAnEventThatIsNotTheClientsOwnIsThePersonTakingOver(t *testing.T) {
	for _, c := range []struct {
		name string
		typ  uint32
		pid  int64
		want TapAction
	}{
		{"a key pressed on the keyboard", 10, 0, TapPerson},
		{"a modifier pressed on the keyboard", 12, 0, TapPerson},
		{"the pointer moved by the mouse", 5, 0, TapPerson},
		{"a drag by the trackpad", 6, 0, TapPerson},
		{"a right drag", 7, 0, TapPerson},
		{"another drag", 27, 0, TapPerson},
		{"a button pressed", 1, 0, TapPerson},
		{"a right button pressed", 3, 0, TapPerson},
		{"another button pressed", 25, 0, TapPerson},
		{"the wheel", 22, 0, TapPerson},
		{"another program's key", 10, 777, TapPerson},
		{"another program's move", 5, 777, TapPerson},
		{"the client's own key", 10, self, TapPass},
		{"the client's own move", 5, self, TapPass},
		{"the client's own click", 1, self, TapPass},
		{"a key let go of", 11, 0, TapPass},
		{"a button let go of", 2, 0, TapPass},
		{"a right button let go of", 4, 0, TapPass},
		{"another button let go of", 26, 0, TapPass},
		{"the tap turned off for its time", 0xFFFFFFFE, 0, TapEnable},
		{"the tap turned off for the person's input", 0xFFFFFFFF, 0, TapPerson},
		{"a pinch on the trackpad", 30, 0, TapPerson},
		{"a rotation on the trackpad", 18, 0, TapPerson},
		{"a swipe on the trackpad", 31, 0, TapPerson},
		{"a smart zoom on the trackpad", 32, 0, TapPerson},
		{"a gesture on the trackpad", 29, 0, TapPerson},
		{"a gesture begun on the trackpad", 19, 0, TapPerson},
		{"a force press on the trackpad", 34, 0, TapPerson},
		{"a Quick Look press", 33, 0, TapPerson},
		{"a pen moved on a tablet", 23, 0, TapPerson},
		{"a pen brought to a tablet", 24, 0, TapPerson},
		{"a gesture ended, as a release", 20, 0, TapPass},
		{"the client's own pinch", 30, self, TapPass},
		{"an event of another kind", 17, 0, TapPass},
	} {
		if got := TapOf(c.typ, c.pid, self); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

// The tap hears the presses, moves, drags, the wheel, the modifier keys, the trackpad's gestures and a tablet's pen,
// and the releases (to pass them on).
func TestTheTapHearsTheMouseAndKeyboard(t *testing.T) {
	m := TapMask()
	for _, typ := range []uint32{1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 18, 19, 20, 22, 23, 24, 25, 26, 27, 29, 30, 31, 32, 33, 34} {
		if m&(1<<typ) == 0 {
			t.Errorf("the tap does not hear event type %d", typ)
		}
	}
	if m&(1<<9) != 0 || m&(1<<17) != 0 || m&(1<<14) != 0 {
		t.Errorf("the tap hears more than the person's hands: %#x", m)
	}
}

// The stop key on a Mac is Control+Option+Shift+Esc (§1.8), as RegisterEventHotKey takes it: the Escape key's virtual
// code and Carbon's modifier bits.
func TestTheStopKeyOfAMacIsControlOptionShiftEscape(t *testing.T) {
	if StopKeyCode != 53 || StopKeyModifiers != 4096|2048|512 {
		t.Fatalf("%d %#x", StopKeyCode, StopKeyModifiers)
	}
	if StopKeyName != "Control+Option+Shift+Esc" {
		t.Fatalf("%q", StopKeyName)
	}
	if FrameLabel != "Sleutel is using this computer · ⌃⌥⇧⎋ stops it" {
		t.Fatalf("%q", FrameLabel)
	}
}

// The frame is four strips of 4 points round each display; its label stands in the top right corner of the main
// display, under the menu bar. AppKit places a window by its bottom left corner, counted up from the bottom of the main
// display: a display above the main one is at a positive y there, one below at a negative y.
func TestTheFrameRunsRoundEveryDisplayAndItsLabelStandsTopRight(t *testing.T) {
	d := image.Rect(-1920, -98, 0, 982)
	got := Strips(d)
	want := []image.Rectangle{
		image.Rect(-1920, -98, 0, -94), image.Rect(-1920, 978, 0, 982),
		image.Rect(-1920, -94, -1916, 978), image.Rect(-4, -94, 0, 978),
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%v", got)
	}
	main := image.Rect(0, 0, 1512, 982)
	if l := LabelAt(main, image.Pt(380, 22), 25); l != image.Rect(1512-4-8-380, 25+4+4, 1512-4-8, 25+4+4+22) {
		t.Fatalf("label %v", l)
	}
	for _, c := range []struct {
		r    image.Rectangle
		want [4]float64
	}{
		{image.Rect(0, 0, 1512, 4), [4]float64{0, 978, 1512, 4}},
		{image.Rect(-1920, -98, 0, 982), [4]float64{-1920, 0, 1920, 1080}},
		{image.Rect(-200, -1440, 2360, 0), [4]float64{-200, 982, 2560, 1440}},
		{image.Rect(0, 982, 1512, 1964), [4]float64{0, -982, 1512, 982}},
	} {
		if got := Cocoa(c.r, main); got != c.want {
			t.Errorf("%v: %v, want %v", c.r, got, c.want)
		}
	}
}

func TestAWindowAppKitPlacesIsWhereQuartzSaysItIs(t *testing.T) {
	main := image.Rect(0, 0, 1440, 900)
	for _, r := range []image.Rectangle{image.Rect(100, 200, 600, 500), image.Rect(-1920, -300, -1000, 200), image.Rect(1440, 900, 2000, 1500), image.Rect(0, 0, 1440, 24)} {
		if got := Quartz(Cocoa(r, main), main); got != r {
			t.Errorf("%v comes back as %v", r, got)
		}
	}
	// A fraction of a point is a point the rectangle touches.
	if got := Quartz([4]float64{10.5, 99.25, 20.2, 10.5}, main); got != image.Rect(10, 790, 31, 801) {
		t.Errorf("fractions: %v", got)
	}
}
