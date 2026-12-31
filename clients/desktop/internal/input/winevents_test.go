// The events the Windows client gives SendInput, over given values (DESIGN device-control §4.4, §6.3): a point of the
// virtual desktop as the 0 to 65535 that MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK take, over several monitors
// and with an origin left of or above the main one; text as KEYEVENTF_UNICODE events, one pair a UTF-16 unit; and the
// keys of a key action by their virtual-key codes, from the same names the Linux client reads.
package input

import (
	"fmt"
	"image"
	"slices"
	"strings"
	"testing"

	"sleutel/client/internal/fit"
)

// Desktops as Windows lays out its monitors: the main one at 0, 0, others left of it or above it at negative
// coordinates. The virtual desktop is the rectangle round them all.
var desks = map[string]image.Rectangle{
	"one monitor":                image.Rect(0, 0, 1920, 1080),
	"two, the second left above": image.Rect(-2560, -360, 1920, 1080), // 2560×1440 at -2560,-360 and 1920×1080 at 0,0
	"three, of three sizes":      image.Rect(-1280, -540, 5760, 1620), // 1280×1024 left, 1920×1080, 3840×2160 right above
	"one, at 150 percent":        image.Rect(0, 0, 3840, 2160),
	"one pixel":                  image.Rect(0, 0, 1, 1),
}

// back is where Windows puts the pointer for normalized coordinates: the left edge of a pixel x is x × 65536 / width
// (Wine's reading of Windows), rounded down, or rounded to the nearest: the client's aim must hold for both.
func back(n int32, min, size int, nearest bool) int {
	v := int64(n) * int64(size)
	if nearest {
		v += 32768
	}
	return min + int(v>>16)
}

func TestAPointOfTheVirtualDesktopIsWhereSendInputPutsThePointer(t *testing.T) {
	for name, d := range desks {
		for _, nearest := range []bool{false, true} {
			// Every column and every row, so that no edge and no monitor between is missed.
			for x := d.Min.X; x < d.Max.X; x++ {
				nx, _, ok := WinAbsolute(image.Pt(x, d.Min.Y), d)
				if !ok || nx < 0 || nx > 65535 || back(nx, d.Min.X, d.Dx(), nearest) != x {
					t.Fatalf("%s: x %d gives %d, back at %d (nearest %v, ok %v)", name, x, nx, back(nx, d.Min.X, d.Dx(), nearest), nearest, ok)
				}
			}
			for y := d.Min.Y; y < d.Max.Y; y++ {
				_, ny, ok := WinAbsolute(image.Pt(d.Min.X, y), d)
				if !ok || ny < 0 || ny > 65535 || back(ny, d.Min.Y, d.Dy(), nearest) != y {
					t.Fatalf("%s: y %d gives %d, back at %d (nearest %v)", name, y, ny, back(ny, d.Min.Y, d.Dy(), nearest), nearest)
				}
			}
		}
		// A point off the virtual desktop is no point SendInput can reach: the step fails instead of landing elsewhere.
		for _, p := range []image.Point{d.Min.Sub(image.Pt(1, 0)), d.Min.Sub(image.Pt(0, 1)), d.Max, image.Pt(d.Max.X, d.Min.Y), image.Pt(d.Min.X, d.Max.Y)} {
			if _, _, ok := WinAbsolute(p, d); ok {
				t.Errorf("%s: %v is off the desktop", name, p)
			}
		}
	}
}

func TestTheModelsPixelOfTheLastShotIsThePixelSendInputClicks(t *testing.T) {
	d := desks["three, of three sizes"]
	// The shot of the whole virtual desktop, fitted as every screenshot is: its pixels are what the model points at.
	w, h := fit.Size(d.Dx(), d.Dy(), fit.Default)
	shot := fit.Shot{Screen: d, W: w, H: h}
	for _, c := range [][2]int{{0, 0}, {w - 1, h - 1}, {w - 1, 0}, {0, h - 1}, {w / 2, h / 2}, {181, 77}, {1201, 300}} {
		p, ok := shot.Point(c[0], c[1])
		if !ok {
			t.Fatalf("%v is in the shot", c)
		}
		ev, ok := WinMove(p, d)
		if !ok || !ev.Mouse || ev.Flags != mouseMove|mouseAbsolute|mouseVirtualDesk {
			t.Fatalf("%v: %+v %v", c, ev, ok)
		}
		if gx, gy := back(ev.DX, d.Min.X, d.Dx(), false), back(ev.DY, d.Min.Y, d.Dy(), false); gx != p.X || gy != p.Y {
			t.Errorf("shot %v is screen %v, SendInput puts it at %d, %d", c, p, gx, gy)
		}
	}
	// The left top of the shot is the left top of the leftmost monitor, at negative coordinates.
	if p, _ := shot.Point(0, 0); p != d.Min {
		t.Errorf("0, 0 of the shot is %v, want %v", p, d.Min)
	}
	if _, ok := shot.Point(w, 0); ok {
		t.Error("a pixel past the shot's edge is no point")
	}
}

func TestTheMouseButtonsAndTheWheelAreTheirOwnEvents(t *testing.T) {
	got := WinButtons(Right, 2)
	want := []WinEvent{{Mouse: true, Flags: mouseRightDown}, {Mouse: true, Flags: mouseRightUp}, {Mouse: true, Flags: mouseRightDown}, {Mouse: true, Flags: mouseRightUp}}
	if !slices.Equal(got, want) {
		t.Errorf("a double right click: %+v", got)
	}
	if got := WinButtons(Middle, 1); !slices.Equal(got, []WinEvent{{Mouse: true, Flags: mouseMiddleDown}, {Mouse: true, Flags: mouseMiddleUp}}) {
		t.Errorf("a middle click: %+v", got)
	}
	if got := WinButtons(Left, 3); len(got) != 6 || got[4].Flags != mouseLeftDown || got[5].Flags != mouseLeftUp {
		t.Errorf("a triple click: %+v", got)
	}
	for dir, want := range map[string]WinEvent{
		"up":    {Mouse: true, Flags: mouseWheel, MouseData: 120},
		"down":  {Mouse: true, Flags: mouseWheel, MouseData: uint32(0xffffff88)}, // -120
		"right": {Mouse: true, Flags: mouseHWheel, MouseData: 120},
		"left":  {Mouse: true, Flags: mouseHWheel, MouseData: uint32(0xffffff88)},
	} {
		got, ok := WinWheel(dir, 3)
		if !ok || len(got) != 3 || got[0] != want || got[2] != want {
			t.Errorf("%s: %+v %v", dir, got, ok)
		}
	}
	if _, ok := WinWheel("sideways", 1); ok {
		t.Error("no such way")
	}
}

func utf16Pairs(units ...uint16) []WinEvent {
	var out []WinEvent
	for _, u := range units {
		out = append(out, WinEvent{Scan: u, Flags: keyUnicode}, WinEvent{Scan: u, Flags: keyUnicode | keyUp})
	}
	return out
}

func TestTextIsTypedAsUnicodeEventsOnePairAUTF16Unit(t *testing.T) {
	groups, err := WinText("hé\r\n😀\tZ\n")
	if err != nil {
		t.Fatal(err)
	}
	want := [][]WinEvent{
		utf16Pairs('h'),
		utf16Pairs(0xe9),
		{{VK: vkReturn}, {VK: vkReturn, Flags: keyUp}}, // a line break, CR LF too, is the Return key: a box of one line takes no character for it
		utf16Pairs(0xd83d, 0xde00),                     // one character beyond the first plane: its two units, in one group so no focus check comes between
		{{VK: vkTab}, {VK: vkTab, Flags: keyUp}},
		utf16Pairs('Z'),
		{{VK: vkReturn}, {VK: vkReturn, Flags: keyUp}},
	}
	if len(groups) != len(want) {
		t.Fatalf("%d groups: %+v", len(groups), groups)
	}
	for i := range want {
		if !slices.Equal(groups[i], want[i]) {
			t.Errorf("group %d: %+v, want %+v", i, groups[i], want[i])
		}
	}
	// A lone CR is a line break as well; text of the AI's with a control character is refused as on Linux.
	if g, _ := WinText("a\rb"); len(g) != 3 || g[1][0].VK != vkReturn {
		t.Errorf("a lone CR: %+v", g)
	}
	if _, err := WinText("bell\a"); err == nil || err.Error() != "The text holds a control character (U+0007), which cannot be typed." {
		t.Errorf("a control character: %v", err)
	}
	if g, err := WinText(""); err != nil || len(g) != 0 {
		t.Errorf("no text: %v %v", g, err)
	}
}

// The keys Windows has no virtual-key code for: a key action that names one fails before anything is pressed.
var noKeyOnWindows = append(fNames(25, 35), "Linefeed", "Hyper_L", "Hyper_R", "Shift_Lock", "Undo", "Redo", "Find", "Sys_Req",
	"KP_Equal", "XF86MonBrightnessUp", "XF86MonBrightnessDown", "XF86PowerOff", "XF86Eject")

// fNames are the names of the function keys from to to: Windows has F1 to F24.
func fNames(from, to int) []string {
	var out []string
	for i := from; i <= to; i++ {
		out = append(out, fmt.Sprintf("F%d", i))
	}
	return out
}

func TestEveryKeyNameTheLinuxClientKnowsIsAVirtualKeyOnWindowsOrSaysItIsNone(t *testing.T) {
	var all []string
	for n := range names {
		all = append(all, n)
	}
	for n := range aliases {
		all = append(all, n)
	}
	all = append(all, fNames(1, 35)...)
	for i := 0; i <= 9; i++ {
		all = append(all, fmt.Sprintf("KP_%d", i))
	}
	all = append(all, "a", "Z", "7", "é", "ß", "€", "!", ";")
	for _, n := range all {
		keys, err := Keys(n)
		if err != nil {
			t.Errorf("%s: %v", n, err)
			continue
		}
		k, ok := WinKey(keys[0][0])
		none := slices.ContainsFunc(noKeyOnWindows, func(s string) bool { return strings.EqualFold(s, n) })
		switch {
		case none && ok:
			t.Errorf("%s is a key on Windows after all: %+v", n, k)
		case !none && !ok:
			t.Errorf("%s has no key on Windows", n)
		case ok && k.VK == 0 && k.Char == 0:
			t.Errorf("%s: neither a virtual key nor a character", n)
		}
	}
}

func TestTheKeysOfAKeyActionAreTheVirtualKeysWindowsNamesThem(t *testing.T) {
	for name, want := range map[string]VKey{
		"Return": {VK: 0x0d}, "enter": {VK: 0x0d}, "KP_Enter": {VK: 0x0d, Ext: true}, "Tab": {VK: 0x09}, "ISO_Left_Tab": {VK: 0x09, Shift: true},
		"BackSpace": {VK: 0x08}, "Escape": {VK: 0x1b}, "esc": {VK: 0x1b}, "space": {VK: 0x20}, "Delete": {VK: 0x2e, Ext: true},
		"Insert": {VK: 0x2d, Ext: true}, "Home": {VK: 0x24, Ext: true}, "End": {VK: 0x23, Ext: true}, "Page_Up": {VK: 0x21, Ext: true},
		"Page_Down": {VK: 0x22, Ext: true}, "Left": {VK: 0x25, Ext: true}, "Up": {VK: 0x26, Ext: true}, "Right": {VK: 0x27, Ext: true},
		"Down": {VK: 0x28, Ext: true}, "F1": {VK: 0x70}, "F12": {VK: 0x7b}, "F24": {VK: 0x87},
		"ctrl": {VK: 0xa2}, "Control_R": {VK: 0xa3, Ext: true}, "shift": {VK: 0xa0}, "Shift_R": {VK: 0xa1}, "alt": {VK: 0xa4},
		"Alt_R": {VK: 0xa5, Ext: true}, "altgr": {VK: 0xa5, Ext: true}, "meta": {VK: 0xa4}, "super": {VK: 0x5b, Ext: true},
		"win": {VK: 0x5b, Ext: true}, "Super_R": {VK: 0x5c, Ext: true}, "Menu": {VK: 0x5d, Ext: true}, "Caps_Lock": {VK: 0x14},
		"Num_Lock": {VK: 0x90, Ext: true}, "Scroll_Lock": {VK: 0x91}, "Pause": {VK: 0x13}, "Break": {VK: 0x03, Ext: true},
		"Print": {VK: 0x2c, Ext: true}, "Clear": {VK: 0x0c}, "Begin": {VK: 0x0c}, "Help": {VK: 0x2f}, "Select": {VK: 0x29}, "Execute": {VK: 0x2b},
		"a": {VK: 0x41}, "A": {VK: 0x41, Shift: true}, "z": {VK: 0x5a}, "0": {VK: 0x30}, "9": {VK: 0x39},
		"KP_0": {VK: 0x60}, "KP_9": {VK: 0x69}, "KP_Add": {VK: 0x6b}, "KP_Subtract": {VK: 0x6d}, "KP_Multiply": {VK: 0x6a},
		"KP_Divide": {VK: 0x6f, Ext: true}, "KP_Decimal": {VK: 0x6e}, "KP_Separator": {VK: 0x6c}, "KP_Home": {VK: 0x24}, "KP_Delete": {VK: 0x2e},
		"KP_Left": {VK: 0x25}, "KP_Page_Up": {VK: 0x21}, "KP_Begin": {VK: 0x0c}, "KP_Space": {VK: 0x20}, "KP_Tab": {VK: 0x09},
		"XF86AudioMute": {VK: 0xad, Ext: true}, "XF86AudioLowerVolume": {VK: 0xae, Ext: true}, "XF86AudioRaiseVolume": {VK: 0xaf, Ext: true},
		"XF86AudioNext": {VK: 0xb0, Ext: true}, "XF86AudioPrev": {VK: 0xb1, Ext: true}, "XF86AudioStop": {VK: 0xb2, Ext: true},
		"XF86AudioPlay": {VK: 0xb3, Ext: true}, "XF86AudioPause": {VK: 0xb3, Ext: true}, "XF86Back": {VK: 0xa6, Ext: true},
		"XF86Forward": {VK: 0xa7, Ext: true}, "XF86Refresh": {VK: 0xa8, Ext: true}, "XF86Search": {VK: 0xaa, Ext: true},
		"XF86HomePage": {VK: 0xac, Ext: true}, "XF86WWW": {VK: 0xac, Ext: true}, "XF86Mail": {VK: 0xb4, Ext: true},
		"XF86Calculator": {VK: 0xb7, Ext: true}, "XF86Sleep": {VK: 0x5f},
		// A character that is no letter or digit is on another key in each layout: the client asks Windows' layout
		// for its key when it presses it (VkKeyScanW).
		"plus": {Char: '+'}, "minus": {Char: '-'}, "comma": {Char: ','}, "period": {Char: '.'}, "slash": {Char: '/'}, "at": {Char: '@'},
		"é": {Char: 'é'}, "€": {Char: '€'},
	} {
		keys, err := Keys(name)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got, ok := WinKey(keys[0][0]); !ok || got != want {
			t.Errorf("%s: %+v %v, want %+v", name, got, ok, want)
		}
	}
}

func TestKeysPressedTogetherGoDownInOrderAndUpInTheOtherOrder(t *testing.T) {
	ctrl, shift, tk := VKey{VK: 0xa2}, VKey{VK: 0xa0}, VKey{VK: 0x54}
	down := func(k VKey) WinEvent { return WinEvent{VK: k.VK, Flags: extOf(k)} }
	up := func(k VKey) WinEvent { return WinEvent{VK: k.VK, Flags: extOf(k) | keyUp} }
	if got, want := WinChord([]VKey{ctrl, shift, tk}), []WinEvent{down(ctrl), down(shift), down(tk), up(tk), up(shift), up(ctrl)}; !slices.Equal(got, want) {
		t.Errorf("ctrl+shift+t: %+v", got)
	}
	// A capital gets Shift, unless Shift is held already; an extended key is extended both ways.
	capA := VKey{VK: 0x41, Shift: true}
	if got, want := WinChord([]VKey{capA}), []WinEvent{down(shift), down(VKey{VK: 0x41}), up(VKey{VK: 0x41}), up(shift)}; !slices.Equal(got, want) {
		t.Errorf("A: %+v", got)
	}
	if got := WinChord([]VKey{shift, capA}); len(got) != 4 {
		t.Errorf("shift+A presses Shift once: %+v", got)
	}
	del := VKey{VK: 0x2e, Ext: true}
	if got := WinChord([]VKey{ctrl, {VK: 0xa4}, del}); got[2] != (WinEvent{VK: 0x2e, Flags: keyExtended}) || got[3] != (WinEvent{VK: 0x2e, Flags: keyExtended | keyUp}) {
		t.Errorf("ctrl+alt+Delete: %+v", got)
	}
	// What ends with the keys pressed: every key held is let go of, also when a step stops half way (Release).
	if held := HeldBy(WinChord([]VKey{ctrl, shift, tk})[:2]); !slices.Equal(held, []WinEvent{up(shift), up(ctrl)}) {
		t.Errorf("let go of after ctrl and shift went down: %+v", held)
	}
	if held := HeldBy(append(WinButtons(Left, 1)[:1], WinEvent{VK: 0xa0})); !slices.Equal(held, []WinEvent{{VK: 0xa0, Flags: keyUp}, {Mouse: true, Flags: mouseLeftUp}}) {
		t.Errorf("let go of after the left button and Shift went down: %+v", held)
	}
}
