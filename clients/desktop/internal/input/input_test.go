// The tests of what keys and characters are, without an X server: the names of the computer toolset's key action
// (ctrl+s, Return), the characters of a type action, and where a keysym is on a keyboard map.
package input

import (
	"slices"
	"testing"
)

func TestKeysReadTheNamesOfTheToolsetsKeyAction(t *testing.T) {
	for _, c := range []struct {
		text string
		want [][]uint32
	}{
		{"ctrl+s", [][]uint32{{SymControl, 's'}}},
		{"Return", [][]uint32{{0xff0d}}},
		{"shift+Tab", [][]uint32{{SymShift, 0xff09}}},
		{"ctrl+alt+Delete", [][]uint32{{SymControl, SymAlt, 0xffff}}},
		{"super", [][]uint32{{SymSuper}}},
		{"cmd+space", [][]uint32{{SymSuper, ' '}}},
		{"ctrl++", [][]uint32{{SymControl, '+'}}},
		{"+", [][]uint32{{'+'}}},
		{"ctrl+a Delete", [][]uint32{{SymControl, 'a'}, {0xffff}}},
		{" ctrl + S ", [][]uint32{{SymControl, 'S'}}},
		{"enter", [][]uint32{{0xff0d}}},
		{"Esc", [][]uint32{{0xff1b}}},
		{"BackSpace", [][]uint32{{0xff08}}},
		{"backspace", [][]uint32{{0xff08}}},
		{"F5", [][]uint32{{0xffc2}}},
		{"f12", [][]uint32{{0xffc9}}},
		{"Page_Down", [][]uint32{{0xff56}}},
		{"pagedown", [][]uint32{{0xff56}}},
		{"Next", [][]uint32{{0xff56}}},
		{"KP_Enter", [][]uint32{{0xff8d}}},
		{"Up", [][]uint32{{0xff52}}},
		{"A", [][]uint32{{'A'}}},
		{"é", [][]uint32{{0xe9}}},
		{"€", [][]uint32{{0x10020ac}}},
		{"slash", [][]uint32{{'/'}}},
		{"XF86AudioMute", [][]uint32{{0x1008ff12}}},
	} {
		got, err := Keys(c.text)
		if err != nil || !equal(got, c.want) {
			t.Errorf("Keys(%q) = %x, %v; want %x", c.text, got, err, c.want)
		}
	}
	for _, c := range []struct{ text, err string }{
		{"", "Name a key, as Return or ctrl+s."},
		{"ctrl+Nope", "“Nope” is no key Sleutel knows."},
		{"ctrl+\x07", "“⟦U+0007⟧” is no key Sleutel knows."},
	} {
		if _, err := Keys(c.text); err == nil || err.Error() != c.err {
			t.Errorf("Keys(%q): %v, want %q", c.text, err, c.err)
		}
	}
}

func equal(a, b [][]uint32) bool {
	return slices.EqualFunc(a, b, func(x, y []uint32) bool { return slices.Equal(x, y) })
}

func TestModsReadTheKeysHeldDuringAClickOrAScroll(t *testing.T) {
	for _, c := range []struct {
		text string
		want []uint32
	}{
		{"", nil},
		{"shift", []uint32{SymShift}},
		{"ctrl+shift", []uint32{SymControl, SymShift}},
		{"Control+Alt", []uint32{SymControl, SymAlt}},
		{"super", []uint32{SymSuper}},
		{"win", []uint32{SymSuper}},
	} {
		got, err := Mods(c.text)
		if err != nil || !slices.Equal(got, c.want) {
			t.Errorf("Mods(%q) = %x, %v; want %x", c.text, got, err, c.want)
		}
	}
	if _, err := Mods("ctrl+s"); err == nil || err.Error() != "“s” is no key to hold during a click; hold shift, ctrl, alt or super." {
		t.Errorf("%v", err)
	}
}

func TestEveryCharacterOfATextHasItsKeysymAndAControlCharacterIsRefused(t *testing.T) {
	got, err := Syms("Hi é€\r\nb\tß")
	want := []uint32{'H', 'i', ' ', 0xe9, 0x10020ac, 0xff0d, 'b', 0xff09, 0xdf}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("%x %v, want %x", got, err, want)
	}
	if got, _ := Syms("a\rb"); !slices.Equal(got, []uint32{'a', 0xff0d, 'b'}) {
		t.Errorf("a lone carriage return: %x", got)
	}
	if _, err := Syms("ring\x07"); err == nil || err.Error() != "The text holds a control character (U+0007), which cannot be typed." {
		t.Errorf("%v", err)
	}
}

// A keyboard map as GetKeyboardMapping gives it: from keycode 8, two keysyms a keycode.
func aMap() Keymap {
	m := Keymap{Min: 8, Per: 2, Syms: make([]uint32, 2*248)}
	set := func(code int, syms ...uint32) { copy(m.Syms[(code-8)*2:], syms) }
	set(10, '1', '!')
	set(38, 'a', 'A')
	set(56, 'b') // a letter with no second keysym: shift gives the capital
	set(50, SymShift)
	set(37, SymControl)
	set(36, 0xff0d)
	set(65, ' ')
	return m
}

func TestAKeysymIsFoundOnTheKeyboardMapWithOrWithoutShift(t *testing.T) {
	m := aMap()
	for _, c := range []struct {
		sym   uint32
		code  uint8
		shift bool
	}{{'a', 38, false}, {'A', 38, true}, {'!', 10, true}, {'1', 10, false}, {'b', 56, false}, {'B', 56, true}, {0xff0d, 36, false}, {SymShift, 50, false}} {
		code, shift, ok := m.Find(c.sym)
		if !ok || code != c.code || shift != c.shift {
			t.Errorf("Find(%x) = %d %v %v; want %d %v", c.sym, code, shift, ok, c.code, c.shift)
		}
	}
	if _, _, ok := m.Find(0xe9); ok {
		t.Error("é is on no key of this map")
	}
}

func TestSpareKeycodesAreTheKeysThatHoldNoKeysymFromTheTop(t *testing.T) {
	m := aMap()
	got := m.Spare(3)
	if !slices.Equal(got, []uint8{255, 254, 253}) {
		t.Errorf("%v", got)
	}
	for _, code := range []uint8{10, 38, 56} {
		if slices.Contains(m.Spare(300), code) {
			t.Errorf("%d holds a keysym", code)
		}
	}
	if n := len(m.Spare(300)); n != 248-7 {
		t.Errorf("%d spare", n)
	}
}

func TestButtonsAndScrollDirections(t *testing.T) {
	for dir, b := range map[string]uint8{"up": 4, "down": 5, "left": 6, "right": 7} {
		if got, ok := WheelOf(dir); !ok || got != b {
			t.Errorf("%s: %d %v", dir, got, ok)
		}
	}
	if _, ok := WheelOf("sideways"); ok {
		t.Error("sideways is no direction")
	}
}

func TestInTheSecondLayoutAKeyMakesTheKeysymsOfItsSecondGroup(t *testing.T) {
	// us,de: key 29 is y/Y in the first group and z/Z in the second; key 52 is z/Z and y/Y; key 38 is a/A in both
	// (one group, its second columns empty); key 50 is Shift; the last key holds nothing.
	m := Keymap{Min: 29, Per: 4, Syms: []uint32{
		'y', 'Y', 'z', 'Z', // 29
		'a', 'A', 0, 0, // 30
		0xffe1, 0, 0, 0, // 31: Shift_L, of one group
		'z', 'Z', 'y', 'Y', // 32
		0, 0, 0, 0, // 33
	}}
	for _, c := range []struct {
		group int
		sym   uint32
		code  uint8
		shift bool
		ok    bool
	}{
		{0, 'y', 29, false, true}, {0, 'Z', 32, true, true}, {0, 'a', 30, false, true},
		{1, 'y', 32, false, true}, {1, 'z', 29, false, true}, {1, 'Y', 32, true, true}, {1, 'a', 30, false, true}, {1, 0xffe1, 31, false, true},
		// A third layout: the core map does not hold it, so a key of several groups makes nothing the client can know.
		{2, 'y', 0, false, false}, {2, 'a', 30, false, true}, {2, 0xffe1, 31, false, true},
	} {
		m.Group = c.group
		code, shift, ok := m.Find(c.sym)
		if code != c.code || shift != c.shift || ok != c.ok {
			t.Errorf("group %d, %q: %d %v %v, want %d %v %v", c.group, rune(c.sym), code, shift, ok, c.code, c.shift, c.ok)
		}
	}
	m.Group = 1
	if s := m.Sym(29, false); s != 'z' {
		t.Errorf("key 29 in the second group makes %q", rune(s))
	}
	if sp := m.Spare(5); len(sp) != 1 || sp[0] != 33 {
		t.Errorf("free keys %v", sp)
	}
}
