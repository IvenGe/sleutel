// The tests of the events the Mac client posts (DESIGN device-control §4.4, §6.4): text as
// CGEventKeyboardSetUnicodeString chunks, one character a chunk; every key name the Linux and Windows clients know as a
// macOS virtual key code, or none; chords with their modifier flags; the buttons, the clicks and the wheel; and what a
// step that ended half way leaves to let go of. Pure: run on every system.
package input

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"unicode/utf16"
)

func macTyped(t *testing.T, text string) [][]MacKeyEvent {
	t.Helper()
	g, err := MacText(text)
	if err != nil {
		t.Fatalf("%q: %v", text, err)
	}
	return g
}

// Each character is one chunk: a key down and a key up that carry its UTF-16 units, the two halves of a character
// beyond the first plane together; a line break (CR LF too) is the Return key and a tab the Tab key, which boxes take
// as keys; no modifier is held while text is typed, whatever the keyboard's Caps Lock says. A control character is
// refused, as on Linux and Windows.
func TestTextIsTypedAsUnicodeStringsOneCharacterAChunk(t *testing.T) {
	g := macTyped(t, "hé😀\tx\r\ny\n")
	if len(g) != 8 {
		t.Fatalf("%d chunks: %+v", len(g), g)
	}
	uni := func(r rune) []MacKeyEvent {
		u := utf16.Encode([]rune{r})
		return []MacKeyEvent{{Code: 0, Down: true, Text: u}, {Code: 0, Text: u}}
	}
	key := func(code uint16) []MacKeyEvent { return []MacKeyEvent{{Code: code, Down: true}, {Code: code}} }
	want := [][]MacKeyEvent{uni('h'), uni('é'), uni('😀'), key(0x30), uni('x'), key(0x24), uni('y'), key(0x24)}
	if !reflect.DeepEqual(g, want) {
		t.Fatalf("got\n%+v\nwant\n%+v", g, want)
	}
	if n := len(g[2][0].Text); n != 2 {
		t.Errorf("the emoji is %d UTF-16 units, want both halves in one chunk", n)
	}
	for i, c := range g {
		for _, e := range c {
			if e.Flags != 0 {
				t.Errorf("chunk %d holds a modifier: %#x", i, e.Flags)
			}
			if len(e.Text) > MacChunk {
				t.Errorf("chunk %d carries %d units, more than CGEventKeyboardSetUnicodeString takes", i, len(e.Text))
			}
		}
	}
	if _, err := MacText("a\x07b"); err == nil || !strings.Contains(err.Error(), "U+0007") {
		t.Errorf("a control character: %v", err)
	}
	if _, err := MacText("a\rb"); err != nil {
		t.Errorf("a lone CR is a line break: %v", err)
	}
}

// keysMacHasNot are the keys of the Linux names (input.go) that a Mac's keyboard has no virtual key code for: the
// action fails before anything is pressed, with a text that names the key.
var keysMacHasNot = map[string]bool{
	"Linefeed": true, "Sys_Req": true, "Break": true, "Begin": true, "Select": true, "Execute": true, "Undo": true,
	"Redo": true, "Find": true, "Cancel": true, "Num_Lock": true, "Shift_Lock": true, "Hyper_L": true, "Hyper_R": true,
	"KP_Begin": true, "KP_Separator": true, "Menu": true,
	"XF86MonBrightnessUp": true, "XF86MonBrightnessDown": true, "XF86AudioPlay": true, "XF86AudioStop": true,
	"XF86AudioPrev": true, "XF86AudioNext": true, "XF86HomePage": true, "XF86Mail": true, "XF86Search": true,
	"XF86Calculator": true, "XF86Back": true, "XF86Forward": true, "XF86Refresh": true, "XF86PowerOff": true,
	"XF86Eject": true, "XF86WWW": true, "XF86Sleep": true, "XF86AudioPause": true,
	"numlock": true,
}

// Every key name the Linux and Windows clients know is a macOS virtual key code here, or one of the few a Mac has none
// for; F1 to F20 are keys, F21 to F35 are not.
func TestEveryKeyNameTheLinuxAndWindowsClientsKnowIsAMacKeyOrNone(t *testing.T) {
	seen := 0
	try := func(name string) {
		ks, err := Keys(name)
		if err != nil {
			t.Fatalf("%q is no key name: %v", name, err)
		}
		sym := ks[0][0]
		k, ok := MacKey(sym)
		none := keysMacHasNot[name] || keysMacHasNot[strings.ToLower(name)]
		if strings.HasPrefix(strings.ToLower(name), "f") {
			var n int
			if _, err := fmt.Sscanf(strings.ToLower(name), "f%d", &n); err == nil && n > 20 {
				none = true
			}
		}
		switch {
		case none && ok:
			t.Errorf("%q: a Mac has no such key, got %+v", name, k)
		case !none && !ok:
			t.Errorf("%q (%#x): no Mac key", name, sym)
		}
		seen++
	}
	for n := range names {
		try(n)
	}
	for n := range aliases {
		try(n)
	}
	for i := 1; i <= 35; i++ {
		try(fmt.Sprintf("F%d", i))
	}
	for i := 0; i <= 9; i++ {
		try(fmt.Sprintf("KP_%d", i))
	}
	if seen < 200 {
		t.Fatalf("only %d names tried", seen)
	}
}

// The keys by their codes (Carbon's kVK_*): named keys are the same on every layout, and carry the flags the hardware
// gives them (the arrows are keys of the numeric pad's group and the function group); characters are pressed by the
// key the layout has for them (MacLayout), and a capital needs Shift.
func TestTheMacKeysAreTheirVirtualKeyCodes(t *testing.T) {
	for _, c := range []struct {
		name string
		want MacVKey
	}{
		{"Return", MacVKey{Code: 0x24}}, {"Tab", MacVKey{Code: 0x30}}, {"space", MacVKey{Code: 0x31}},
		{"BackSpace", MacVKey{Code: 0x33}}, {"Escape", MacVKey{Code: 0x35}}, {"Delete", MacVKey{Code: 0x75, Flags: flagFn}},
		{"Left", MacVKey{Code: 0x7b, Flags: flagFn | flagPad}}, {"Right", MacVKey{Code: 0x7c, Flags: flagFn | flagPad}},
		{"Down", MacVKey{Code: 0x7d, Flags: flagFn | flagPad}}, {"Up", MacVKey{Code: 0x7e, Flags: flagFn | flagPad}},
		{"Home", MacVKey{Code: 0x73, Flags: flagFn}}, {"End", MacVKey{Code: 0x77, Flags: flagFn}},
		{"Page_Up", MacVKey{Code: 0x74, Flags: flagFn}}, {"Page_Down", MacVKey{Code: 0x79, Flags: flagFn}},
		{"Insert", MacVKey{Code: 0x72, Flags: flagFn}}, {"Help", MacVKey{Code: 0x72, Flags: flagFn}},
		{"F1", MacVKey{Code: 0x7a, Flags: flagFn}}, {"F5", MacVKey{Code: 0x60, Flags: flagFn}}, {"F12", MacVKey{Code: 0x6f, Flags: flagFn}},
		{"F13", MacVKey{Code: 0x69, Flags: flagFn}}, {"F20", MacVKey{Code: 0x5a, Flags: flagFn}},
		{"Print", MacVKey{Code: 0x69, Flags: flagFn}}, {"Scroll_Lock", MacVKey{Code: 0x6b, Flags: flagFn}}, {"Pause", MacVKey{Code: 0x71, Flags: flagFn}},
		{"KP_Enter", MacVKey{Code: 0x4c, Flags: flagPad}}, {"KP_5", MacVKey{Code: 0x57, Flags: flagPad}}, {"KP_Equal", MacVKey{Code: 0x51, Flags: flagPad}},
		{"KP_Add", MacVKey{Code: 0x45, Flags: flagPad}}, {"Clear", MacVKey{Code: 0x47, Flags: flagPad}},
		{"KP_Left", MacVKey{Code: 0x7b, Flags: flagFn | flagPad}}, {"KP_Space", MacVKey{Code: 0x31}}, {"KP_Tab", MacVKey{Code: 0x30}},
		{"cmd", MacVKey{Code: 0x37, Mod: flagCommand}}, {"super", MacVKey{Code: 0x37, Mod: flagCommand}}, {"Super_R", MacVKey{Code: 0x36, Mod: flagCommand}},
		{"ctrl", MacVKey{Code: 0x3b, Mod: flagControl}}, {"Control_R", MacVKey{Code: 0x3e, Mod: flagControl}},
		{"alt", MacVKey{Code: 0x3a, Mod: flagOption}}, {"option", MacVKey{Code: 0x3a, Mod: flagOption}}, {"meta", MacVKey{Code: 0x3a, Mod: flagOption}},
		{"altgr", MacVKey{Code: 0x3d, Mod: flagOption}}, {"shift", MacVKey{Code: 0x38, Mod: flagShift}}, {"Shift_R", MacVKey{Code: 0x3c, Mod: flagShift}},
		{"Caps_Lock", MacVKey{Code: 0x39}},
		{"XF86AudioRaiseVolume", MacVKey{Code: 0x48}}, {"XF86AudioMute", MacVKey{Code: 0x4a}},
		{"ISO_Left_Tab", MacVKey{Code: 0x30, Flags: flagShift}},
		{"a", MacVKey{Char: 'a'}}, {"A", MacVKey{Char: 'A'}}, {"7", MacVKey{Char: '7'}}, {"slash", MacVKey{Char: '/'}}, {"é", MacVKey{Char: 'é'}},
	} {
		ks, err := Keys(c.name)
		if err != nil {
			t.Fatal(err)
		}
		got, ok := MacKey(ks[0][0])
		if !ok || got != c.want {
			t.Errorf("%s: %+v %v, want %+v", c.name, got, ok, c.want)
		}
	}
}

// A US layout read by MacLayout from what each key types (UCKeyTranslate on a Mac): a character is the key that types
// it with the fewest modifiers, Shift for a capital, Option for what Option types.
func usLayout(code uint16, mods uint64) string {
	us := map[uint16][2]string{0x00: {"a", "A"}, 0x01: {"s", "S"}, 0x0c: {"q", "Q"}, 0x12: {"1", "!"}, 0x2c: {"/", "?"}, 0x18: {"=", "+"}, 0x0e: {"e", "E"}}
	k, ok := us[code]
	if !ok {
		return ""
	}
	switch mods {
	case 0:
		return k[0]
	case flagShift:
		return k[1]
	case flagOption:
		if code == 0x00 {
			return "å"
		}
		if code == 0x0e {
			return "" // a dead key: types nothing by itself
		}
	}
	return ""
}

// An AZERTY layout: the key at Q's place types a, the key at A's place types q.
func azerty(code uint16, mods uint64) string {
	switch {
	case code == 0x0c && mods == 0:
		return "a"
	case code == 0x00 && mods == 0:
		return "q"
	case code == 0x0c && mods == flagShift:
		return "A"
	}
	return ""
}

func TestTheKeyOfACharacterIsTheOneTheLayoutTypesItWith(t *testing.T) {
	us := MacLayout(usLayout)
	for r, want := range map[rune]MacVKey{
		'a': {Code: 0x00}, 'A': {Code: 0x00, Flags: flagShift}, '?': {Code: 0x2c, Flags: flagShift}, '+': {Code: 0x18, Flags: flagShift},
		'å': {Code: 0x00, Flags: flagOption}, '1': {Code: 0x12},
	} {
		if got, ok := us[r]; !ok || got != want {
			t.Errorf("US %q: %+v %v, want %+v", r, got, ok, want)
		}
	}
	if _, ok := us['é']; ok {
		t.Errorf("é is on no key of the US layout without a dead key, but was found")
	}
	fr := MacLayout(azerty)
	if got := fr['a']; got != (MacVKey{Code: 0x0c}) {
		t.Errorf("AZERTY a: %+v", got)
	}
	if got := fr['q']; got != (MacVKey{Code: 0x00}) {
		t.Errorf("AZERTY q: %+v", got)
	}
}

// Keys pressed together: each down in order with the flags of the modifiers down by then, then each up in the other
// order; a key that needs Shift gets it.
func TestAChordOnAMacHoldsItsModifiersFlagsOnEveryKey(t *testing.T) {
	got := MacChord([]MacVKey{{Code: 0x37, Mod: flagCommand}, {Code: 0x38, Mod: flagShift}, {Code: 0x01}})
	want := []MacKeyEvent{
		{Code: 0x37, Down: true, Flags: flagCommand},
		{Code: 0x38, Down: true, Flags: flagCommand | flagShift},
		{Code: 0x01, Down: true, Flags: flagCommand | flagShift},
		{Code: 0x01, Flags: flagCommand | flagShift},
		{Code: 0x38, Flags: flagCommand},
		{Code: 0x37},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("cmd+shift+s:\n%+v\nwant\n%+v", got, want)
	}
	// A capital alone: Shift down, the key, Shift up; an arrow keeps its own flags too.
	got = MacChord([]MacVKey{{Code: 0x00, Flags: flagShift}})
	want = []MacKeyEvent{{Code: 0x38, Down: true, Flags: flagShift}, {Code: 0x00, Down: true, Flags: flagShift}, {Code: 0x00, Flags: flagShift}, {Code: 0x38}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("A:\n%+v\nwant\n%+v", got, want)
	}
	got = MacChord([]MacVKey{{Code: 0x3a, Mod: flagOption}, {Code: 0x7b, Flags: flagFn | flagPad}})
	if got[1].Flags != flagOption|flagFn|flagPad || got[2].Flags != flagOption|flagFn|flagPad {
		t.Fatalf("option+Left: %+v", got)
	}
}

// What a run of events left down is let go of, the last first: the end of a key action, and Release after a step that
// stopped half way; a character typed half way is let go of too.
func TestWhatAStepThatStoppedHalfWayHoldsIsLetGoOf(t *testing.T) {
	half := MacChord([]MacVKey{{Code: 0x3b, Mod: flagControl}, {Code: 0x3a, Mod: flagOption}, {Code: 0x00}})[:3]
	if got, want := MacHeldBy(half), []MacKeyEvent{{Code: 0x00, Flags: flagControl | flagOption}, {Code: 0x3a, Flags: flagControl}, {Code: 0x3b}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := MacHeldBy(MacChord([]MacVKey{{Code: 0x37, Mod: flagCommand}, {Code: 0x01}})); len(got) != 0 {
		t.Fatalf("a whole chord leaves %+v", got)
	}
	g := macTyped(t, "😀")
	if got := MacHeldBy(g[0][:1]); len(got) != 1 || got[0].Down || !reflect.DeepEqual(got[0].Text, g[0][0].Text) {
		t.Fatalf("a character down: %+v", got)
	}
}

// The buttons: a click is its button pressed and let go, each press with its click count (macOS counts a double click
// by it); the wheel turns one line a click, up and left positive.
func TestTheMouseButtonsAndTheWheelOfAMac(t *testing.T) {
	if got, want := MacClicks(Left, 2), []MacMouseEvent{{Type: 1, Button: 0, Count: 1}, {Type: 2, Button: 0, Count: 1}, {Type: 1, Button: 0, Count: 2}, {Type: 2, Button: 0, Count: 2}}; !reflect.DeepEqual(got, want) {
		t.Errorf("double click: %+v", got)
	}
	if got, want := MacClicks(Right, 1), []MacMouseEvent{{Type: 3, Button: 1, Count: 1}, {Type: 4, Button: 1, Count: 1}}; !reflect.DeepEqual(got, want) {
		t.Errorf("right click: %+v", got)
	}
	if got, want := MacClicks(Middle, 3), 6; len(got) != want || got[4] != (MacMouseEvent{Type: 25, Button: 2, Count: 3}) {
		t.Errorf("triple middle click: %+v", got)
	}
	if got := MacClicks(Button(9), 1); got != nil {
		t.Errorf("no such button: %+v", got)
	}
	for dir, want := range map[string][2]int32{"up": {1, 0}, "down": {-1, 0}, "left": {0, 1}, "right": {0, -1}} {
		v, h, ok := MacWheel(dir)
		if !ok || [2]int32{v, h} != want {
			t.Errorf("%s: %d, %d %v", dir, v, h, ok)
		}
	}
	if _, _, ok := MacWheel("sideways"); ok {
		t.Errorf("sideways is a direction")
	}
	if MacMoveType(false) != 5 || MacMoveType(true) != 6 {
		t.Errorf("a move is %d, a drag %d", MacMoveType(false), MacMoveType(true))
	}
}
