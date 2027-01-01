// What a Wayland desktop types for a text (DESIGN device-control §6.2, step P9), decided from given values only. GNOME
// finds the key of each keysym in the layout the person is in now and drops, with only a line in its own log, a keysym
// that layout lacks; KDE drops it as well. So Sleutel types a text only where every character is in that layout (read
// from the client's XWayland server, which mirrors the desktop's keymap), and only plain letters, digits and signs
// where it cannot read it; else it types nothing and says which characters. In a third or fourth layout, which the X
// core map does not hold, it types and presses nothing and says so. With Caps Lock on, GNOME turns the case of
// every letter it types; Sleutel sends the other case of such a letter, so that it comes out as asked, and types
// nothing where it cannot tell what would come out.
package input

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
)

// layout is a keyboard map as XWayland gives it: six keysyms a key, the first group's two levels, the second group's
// two, then the first group's third and fourth (AltGr); a key of one group repeats it in the second's columns.
func layout(group int, keys map[int][]uint32) Keymap {
	m := Keymap{Min: 8, Per: 6, Syms: make([]uint32, 6*248), Group: group}
	for code, syms := range keys {
		copy(m.Syms[(code-8)*6:], syms)
	}
	return m
}

var (
	usKeys = map[int][]uint32{24: {'q', 'Q', 'q', 'Q'}, 38: {'a', 'A', 'a', 'A'}, 56: {'b', 0, 'b', 0}, 27: {'r', 'R', 'r', 'R'}, 58: {'m', 'M', 'm', 'M'},
		30: {'u', 'U', 'u', 'U'}, 32: {'o', 'O', 'o', 'O'}, 41: {'f', 'F', 'f', 'F'}, 20: {'-', '_', '-', '_'}, 49: {'`', '~', '`', '~'}, 61: {'/', '?', '/', '?'},
		65: {' ', 0, ' ', 0}, 36: {0xff0d, 0, 0xff0d, 0}, 23: {0xff09, 0, 0xff09, 0}, 14: {'5', '%', '5', '%'}, 10: {'1', '!', '1', '!'}}
	deKeys = map[int][]uint32{24: {'q', 'Q', 'q', 'Q', '@', 0x7d9}, 26: {'e', 'E', 'e', 'E', 0x20ac, 0}, 34: {0xfc, 0xdc, 0xfc, 0xdc}, 38: {'a', 'A', 'a', 'A', 0xe6, 0xc6},
		56: {'b', 'B', 'b', 'B'}, 65: {' ', 0, ' ', 0}, 36: {0xff0d, 0, 0xff0d, 0}, 14: {'5', '%', '5', '%'}, 27: {'r', 'R', 'r', 'R'}, 32: {'o', 'O', 'o', 'O'}}
)

func TestSleutelTypesOnlyWhatTheKeyboardLayoutHas(t *testing.T) {
	us := &XDesk{Map: layout(0, usKeys)}
	_, err := TypeSyms("rm -rf ~/büro €5", us)
	var no *NoKeys
	if !errors.As(err, &no) || !strings.Contains(err.Error(), "ü, €") || !strings.Contains(err.Error(), "Sleutel typed nothing") {
		t.Errorf("a US layout: %v", err)
	}
	de := &XDesk{Map: layout(0, deKeys)}
	syms, err := TypeSyms("büro €5", de)
	if err != nil || fmt.Sprintf("%#x", syms) != "[0x62 0xfc 0x72 0x6f 0x20 0x20ac 0x35]" {
		t.Errorf("a German layout: %#x %v", syms, err)
	}
	// The second of two layouts (us,ru): the keys of the one the person is in now count.
	two := layout(1, map[int][]uint32{38: {'a', 'A', 0x6c6, 0x6e6}, 65: {' ', 0, ' ', 0}})
	if _, err := TypeSyms("ф ф", &XDesk{Map: two}); err != nil {
		t.Errorf("the second layout's letter: %v", err)
	}
	if _, err := TypeSyms("a", &XDesk{Map: two}); !errors.As(err, &no) {
		t.Errorf("the first layout's letter, while in the second: %v", err)
	}
	// GNOME takes the first key, in the order of their codes, that has a keysym at any level, and reaches only three
	// levels (none, Shift, AltGr): on a key's fourth level (Shift+AltGr) it would type that key's first one instead.
	// And it reads the levels the layout has, not the old X rule that a capital goes with a small letter.
	fourth := layout(0, map[int][]uint32{10: {'1', '!', '1', '!', 0xb9, 0xa1}, 19: {0xa1, 0, 0xa1, 0}, 56: {'b', 0, 'b', 0}})
	if _, err := TypeSyms("¡", &XDesk{Map: fourth}); !errors.As(err, &no) {
		t.Errorf("a keysym GNOME finds first on a fourth level: %v", err)
	}
	if _, err := TypeSyms("B", &XDesk{Map: fourth}); !errors.As(err, &no) {
		t.Errorf("a capital the layout does not have: %v", err)
	}
	// A layout the client cannot read (no XWayland): plain letters, digits and signs only.
	if syms, err := TypeSyms("ls -la ~/Mail\tx\n", nil); err != nil || len(syms) != 16 {
		t.Errorf("plain text: %#x %v", syms, err)
	}
	if _, err := TypeSyms("büro", nil); !errors.As(err, &no) || !strings.Contains(err.Error(), "ü") || !strings.Contains(err.Error(), "cannot read your keyboard layout") {
		t.Errorf("no layout: %v", err)
	}
	if err != nil && strings.Contains(err.Error(), "!") {
		t.Errorf("no exclamation marks: %q", err)
	}
}

func TestWithCapsLockOnLettersAreSentInTheOtherCaseSoTheyComeOutAsAsked(t *testing.T) {
	de := &XDesk{Map: layout(0, deKeys), Caps: true}
	syms, err := TypeSyms("Abü 5", de)
	if err != nil || fmt.Sprintf("%#x", syms) != "[0x61 0x42 0xdc 0x20 0x35]" {
		t.Errorf("%#x %v", syms, err)
	}
	// A letter of the third level (AltGr): what Caps Lock makes of it cannot be told, so nothing is typed.
	if _, err := TypeSyms("æ", de); err == nil || !strings.Contains(err.Error(), "Caps Lock") {
		t.Errorf("%v", err)
	}
	// Signs and digits are as they are.
	if syms, err := TypeSyms("@5", de); err != nil || fmt.Sprintf("%#x", syms) != "[0x40 0x35]" {
		t.Errorf("%#x %v", syms, err)
	}
}

// The device reads the layout at each type step (Desk) and sends no key of a text the layout cannot type.
func TestTheDeviceTypesNothingOfATextTheLayoutCannotType(t *testing.T) {
	r := newRemote()
	d := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return r, "", nil }, Desk: func() (XDesk, error) { return XDesk{Map: layout(0, usKeys)}, nil }}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := d.Type(context.Background(), "rm -rf ~/büro", 0); err == nil {
		t.Error("typed")
	}
	if got := r.seen(); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
}

// A key step too: GNOME drops a key the layout the person is in has not (Ctrl+A while a Russian layout is on), so
// nothing of the step is pressed, and the step says which.
func TestTheDevicePressesNoKeyOfAStepTheLayoutLacks(t *testing.T) {
	r := newRemote()
	ru := layout(1, map[int][]uint32{37: {0xffe3, 0, 0xffe3, 0}, 38: {'a', 'A', 0x6c6, 0x6e6}, 36: {0xff0d, 0, 0xff0d, 0}})
	d := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return r, "", nil }, Desk: func() (XDesk, error) { return XDesk{Map: ru}, nil }}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	err := d.Keys(context.Background(), [][]uint32{{0xff0d}, {0xffe3, 'a'}}, 1, 0)
	var no *NoKeys
	if !errors.As(err, &no) || !strings.Contains(err.Error(), "no key for a,") || strings.Contains(err.Error(), "Control") {
		t.Errorf("%v", err)
	}
	if got := r.seen(); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
	if err := d.Keys(context.Background(), [][]uint32{{0xffe3, 0x6c6}}, 1, 0); err != nil {
		t.Errorf("the layout's own key: %v", err)
	}
}

// A third or fourth layout (us,de,ru with ru on): the core map holds only the first two layouts, and GNOME finds a
// keysym only in the layout that is on (mutter's pick_keycode_for_keyval_in_current_group), so even the Latin letters
// of "ls -la" may have no key there and be dropped, and `ls -la` would arrive as ` -`. Sleutel cannot tell, so it
// types nothing of a text and presses nothing of a key step there, plain letters and named keys alike, and says why
// and what the person can do, before the first key.
func TestInAThirdOrFourthLayoutSleutelTypesAndPressesNothing(t *testing.T) {
	keys := map[int][]uint32{46: {'l', 'L', 'l', 'L', 0x6c4, 0x6e4}, 39: {'s', 'S', 's', 'S', 0x6d9, 0x6f9}, 65: {' ', 0, ' ', 0},
		20: {'-', '_', '-', '_'}, 38: {'a', 'A', 'a', 'A', 0x6c6, 0x6e6}, 37: {0xffe3, 0, 0xffe3, 0}, 36: {0xff0d, 0, 0xff0d, 0}}
	const typed = "Sleutel cannot read the third or fourth keyboard layout you are in, and your desktop types only what that layout has, so Sleutel typed nothing. Switch to your first or second layout and ask again."
	const pressed = "Sleutel cannot read the third or fourth keyboard layout you are in, and your desktop presses only keys that layout has, so Sleutel pressed nothing of this step. Switch to your first or second layout and ask again."
	for _, group := range []int{2, 3} {
		for _, caps := range []bool{false, true} {
			desk := &XDesk{Map: layout(group, keys), Caps: caps}
			var no *NoKeys
			syms, err := TypeSyms("ls -la", desk)
			if !errors.As(err, &no) || syms != nil || err.Error() != typed {
				t.Errorf("layout %d, Caps Lock %v, typing: %#x %v", group+1, caps, syms, err)
			}
			for _, step := range [][][]uint32{{{0xffe3, 'a'}}, {{0xff0d}}} {
				if err := KeysOn(step, desk); !errors.As(err, &no) || err.Error() != pressed {
					t.Errorf("layout %d, Caps Lock %v, keys %#x: %v", group+1, caps, step, err)
				}
			}
		}
	}
	for _, words := range []string{typed, pressed} {
		if strings.Contains(words, "!") || len(words) > 300 { // the API keeps a step's words up to 300 characters
			t.Errorf("no exclamation marks, and whole on the page: %q", words)
		}
	}
	// The device reads the layout at each step and sends nothing of either step.
	r := newRemote()
	d := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return r, "", nil }, Desk: func() (XDesk, error) { return XDesk{Map: layout(2, keys)}, nil }}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := d.Type(context.Background(), "ls -la", 0); err == nil || err.Error() != typed {
		t.Errorf("the device typed: %v", err)
	}
	if err := d.Keys(context.Background(), [][]uint32{{0xffe3, 'a'}}, 1, 0); err == nil || err.Error() != pressed {
		t.Errorf("the device pressed: %v", err)
	}
	if got := r.seen(); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
}
