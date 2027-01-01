// What a Wayland desktop types for a text (DESIGN device-control §6.2, step P9), decided from given values only. The
// RemoteDesktop portal takes keysyms, and GNOME finds each one's key in the layout the person is in now: a keysym that
// layout lacks it drops without a word to the client (mutter's notify_keyval logs a warning in its own log only), and
// KDE looks the key up in its keymap too (the owner's checklist tries both). So a text is typed only when every
// character of it is in that layout, as the client's XWayland server shows it (XWayland mirrors the desktop's keymap);
// where the client cannot read the layout, only plain letters, digits and signs are typed. In a third or fourth layout,
// which the X core map does not hold, the client cannot tell which keys it has, not even for plain letters: there it
// types nothing and presses nothing, and the step says to switch to the first or second layout. With Caps Lock on, GNOME
// turns the case of every letter it types (it presses Shift for a capital, and Shift with Caps Lock gives a small
// letter): Sleutel then sends the other case of such a letter, so that it comes out as asked. Anything else is typed
// not at all, and the step says why, before the first key.
package input

import (
	"fmt"
	"strings"
	"unicode"
)

// An XDesk is what the XWayland server of a Wayland desktop says of it now: how many screens it has (RandR's monitors;
// 0 where it cannot say), the keyboard map with the layout the person is in (the XKB group), and whether Caps Lock is
// on.
type XDesk struct {
	Screens int
	Map     Keymap
	Caps    bool
}

// A NoKeys is a text the desktop would not type as asked: characters its layout has no key for, or letters whose case
// Caps Lock would turn in a way Sleutel cannot undo. Nothing of the text is typed; its words say why.
type NoKeys struct{ Words string }

func (n *NoKeys) Error() string { return n.Words }

// at is column i of a row, 0 past its end.
func at(r []uint32, i int) uint32 {
	if i < len(r) {
		return r[i]
	}
	return 0
}

// levelsOf are what key i makes at its first four levels (none, Shift, AltGr, Shift+AltGr) in the group the keyboard
// is in; ok false in a third or fourth group, which the core map does not hold. The core map gives the first group's
// two levels, the second group's two, then the first group's third and fourth and the second group's; a key of one
// group repeats it in the second's columns. The levels are the layout's own: the desktop reads no capital into a key
// that has none (the old X rule for a second level left empty holds only for X clients).
func (m Keymap) levelsOf(i int) (l [4]uint32, ok bool) {
	r := m.row(i)
	single := len(r) < 4 || (r[2] == 0 && r[3] == 0) || (r[2] == r[0] && r[3] == r[1])
	switch {
	case m.Group == 0:
		return [4]uint32{at(r, 0), at(r, 1), at(r, 4), at(r, 5)}, true
	case m.Group == 1 && single && at(r, 6) == 0 && at(r, 7) == 0:
		return [4]uint32{at(r, 0), at(r, 1), at(r, 4), at(r, 5)}, true
	case m.Group == 1:
		return [4]uint32{r[2], r[3], at(r, 6), at(r, 7)}, true
	}
	return l, false
}

// level is the key and the level (0 to 2) the desktop types a keysym with. GNOME (mutter's notify_keyval) takes the
// first key, in the order of their codes, that has it at any level of the keyboard's group, and presses Shift for the
// second level and ISO_Level3_Shift (AltGr) for the third; a fourth it does not reach, and it would press that key
// without either, so typing another character. ok false where no key has it, or where that first one has it on its
// fourth level.
func (m Keymap) level(sym uint32) (key, level int, ok bool) {
	if sym == 0 {
		return 0, 0, false
	}
	for i := 0; i < m.count(); i++ {
		l, readable := m.levelsOf(i)
		if !readable {
			continue
		}
		for lv, s := range l {
			if s == sym {
				return i, lv, lv < 3
			}
		}
	}
	return 0, 0, false
}

// plainASCII says whether a character is a plain letter, digit or sign, a line break or a tab: what every layout a
// desktop starts with has a key for.
func plainASCII(r rune) bool { return (r >= 0x20 && r < 0x7f) || r == '\n' || r == '\r' || r == '\t' }

// cased says whether Caps Lock turns a letter's case: it has another case, and back again.
func cased(r rune) bool {
	o := other(r)
	return o != r && other(o) == r
}

// other is a letter's other case.
func other(r rune) rune {
	if unicode.IsUpper(r) {
		return unicode.ToLower(r)
	}
	return unicode.ToUpper(r)
}

// keysymOf is the keysym a Wayland desktop is sent for a character.
func keysymOf(r rune) (int32, bool) {
	s, ok := SymOf(r)
	if !ok {
		return 0, false
	}
	return WaylandSym(s), true
}

// listOf names characters for the person: each once, in order, a space, a line break and a tab by name.
func listOf(rs []rune) string {
	var out []string
	seen := map[rune]bool{}
	for _, r := range rs {
		if seen[r] {
			continue
		}
		seen[r] = true
		switch r {
		case ' ':
			out = append(out, "the space")
		case '\n', '\r':
			out = append(out, "the line break")
		case '\t':
			out = append(out, "the tab")
		default:
			out = append(out, string(r))
		}
	}
	return strings.Join(out, ", ")
}

// KeysOn says whether the desktop presses every key of a key step (groups of X keysyms, as Keys takes them) with the
// keyboard desk says: each at one of the three levels it reaches, in the layout the person is in now. A NoKeys names
// the ones it would drop; nil where the layout cannot be read (desk nil), as the keys of a chord are named keys. In a
// third or fourth layout a NoKeys says so for every step: the core map does not hold that layout, and a key whose first
// two layouts agree (Return, or a letter of us,de) may make another keysym there or none.
func KeysOn(groups [][]uint32, desk *XDesk) error {
	if desk == nil {
		return nil
	}
	if desk.Map.Group > 1 {
		return &NoKeys{Words: "Sleutel cannot read the third or fourth keyboard layout you are in, and your desktop presses only keys that layout has, so Sleutel pressed nothing of this step. Switch to your first or second layout and ask again."}
	}
	var missing []string
	seen := map[int32]bool{}
	for _, g := range groups {
		for _, k := range g {
			sym := WaylandSym(k)
			if _, _, ok := desk.Map.level(uint32(sym)); ok || seen[sym] {
				continue
			}
			seen[sym] = true
			missing = append(missing, symName(sym))
		}
	}
	if len(missing) == 0 {
		return nil
	}
	return &NoKeys{Words: "Your keyboard layout has no key for " + strings.Join(missing, ", ") + ", and your desktop presses only keys the layout has, so Sleutel pressed nothing of this step."}
}

// symName names a keysym for the person: the character it types, or its X name (Control_L, Delete), as the key
// action takes them.
func symName(sym int32) string {
	switch {
	case sym > 0x20 && sym < 0x7f, sym >= 0xa0 && sym <= 0xff:
		return string(rune(sym))
	case sym&0x7f000000 == 0x01000000:
		return string(rune(sym & 0xffffff))
	}
	name := ""
	for n, s := range names {
		if int32(s) == sym && (name == "" || n < name) {
			name = n
		}
	}
	if name == "" {
		return fmt.Sprintf("the key U+%04X", sym)
	}
	return name
}

// TypeSyms are the keysyms that type a text on a Wayland desktop whose keyboard desk says (nil where the client cannot
// read it), one a character; a NoKeys where the desktop would not type the text as asked. In a third or fourth layout,
// which the core map does not hold, that is every text: the desktop types only what the layout that is on has, and a
// layout such as Russian has no Latin letters, so even plain ASCII would come out with letters left out.
func TypeSyms(text string, desk *XDesk) ([]int32, error) {
	if _, err := Syms(text); err != nil {
		return nil, err // a control character
	}
	if desk != nil && desk.Map.Group > 1 {
		return nil, &NoKeys{Words: "Sleutel cannot read the third or fourth keyboard layout you are in, and your desktop types only what that layout has, so Sleutel typed nothing. Switch to your first or second layout and ask again."}
	}
	rs := []rune(text)
	var out []int32
	var missing, turned []rune
	for i, r := range rs {
		if r == '\r' && i+1 < len(rs) && rs[i+1] == '\n' {
			continue
		}
		sym, _ := keysymOf(r)
		if desk == nil {
			if !plainASCII(r) {
				missing = append(missing, r)
			}
			out = append(out, sym)
			continue
		}
		key, lv, ok := desk.Map.level(uint32(sym))
		if !ok {
			missing = append(missing, r)
			continue
		}
		if desk.Caps && cased(r) {
			// Caps Lock turns the case of a letter of the first two levels of its key; the other case, which the desktop
			// finds on the same key at the other of those levels, comes out as this one. A letter of the third level, or
			// one whose other case the desktop would take from another key, would come out in a case nobody can tell.
			o, _ := keysymOf(other(r))
			okey, olv, ok := desk.Map.level(uint32(o))
			if lv > 1 || !ok || okey != key || olv != 1-lv {
				turned = append(turned, r)
				continue
			}
			sym = o
		}
		out = append(out, sym)
	}
	switch {
	case len(missing) > 0 && desk == nil:
		return nil, &NoKeys{Words: "Sleutel cannot read your keyboard layout here, and your desktop types only what that layout has, so Sleutel typed nothing: here it types only plain letters, digits and signs, not " + listOf(missing) + "."}
	case len(missing) > 0:
		return nil, &NoKeys{Words: "Your keyboard layout has no key for " + listOf(missing) + ", and your desktop types only what the layout has, so Sleutel typed nothing."}
	case len(turned) > 0:
		return nil, &NoKeys{Words: "Caps Lock is on, and Sleutel cannot tell how your desktop would type " + listOf(turned) + " with it, so Sleutel typed nothing. Turn Caps Lock off and ask again."}
	}
	return out, nil
}
