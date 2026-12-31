// Package input uses the mouse and keyboard of this computer for Sleutel (DESIGN device-control §2.2, §4.4, §6.2): the
// actions of the computer toolset, at points of the screen, and keys by the names the toolset gives them (ctrl+s,
// Return). It sends only what the agent decided the terms on this computer allow, step by step; it decides nothing
// itself. What a key name, a character or a key of the keyboard map is, is read here, the same for every platform; the
// platform sends the events (x11.go: XTEST, as any program of the person's can).
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"regexp"
	"strings"
	"unicode/utf8"

	"sleutel/client/internal/show"
)

// ErrFocusMoved: another window than the step was decided for has the keyboard now (it took it while Sleutel typed, or
// before the step began), so no key more is sent. It is here, not with a platform's events, because the agent reads it
// on every platform: the Windows and macOS builds need the name too.
var ErrFocusMoved = errors.New("another window has the keyboard now")

// A Button of the mouse, by its X number.
type Button uint8

const (
	Left   Button = 1
	Middle Button = 2
	Right  Button = 3
)

// maxPresses is the most presses one key action makes: its keys pressed in turn, times its repeat (§4.4).
const maxPresses = 100

// The keysyms of the keys held with others.
const (
	SymShift   uint32 = 0xffe1
	SymControl uint32 = 0xffe3
	SymMeta    uint32 = 0xffe7
	SymAlt     uint32 = 0xffe9
	SymSuper   uint32 = 0xffeb
	SymLevel3  uint32 = 0xfe03
)

// A Device is the mouse and keyboard of one screen. Points are points of the screen (the agent maps the model's pixels
// of a screenshot to them); keys are keysyms, a list of keys pressed together for each of several pressed in turn.
// Typed text and keys go to the top-level window into only, the one the step was decided for (the ID the screen names
// it by, 0 for keys that go nowhere): when another window has the keyboard before a key, nothing more is sent and the
// error is ErrFocusMoved.
type Device interface {
	Move(p image.Point) error
	Click(b Button, times int, mods []uint32) error // at the pointer, 1 to 3 times
	Drag(from, to image.Point, mods []uint32) error // with the left button
	Scroll(dir string, amount int, mods []uint32) error
	Type(ctx context.Context, text string, into uint32) error
	Keys(ctx context.Context, keys [][]uint32, repeat int, into uint32) error
	Pointer() (image.Point, error)
	// Release lets go of every key and button Sleutel holds: the stop key, and a step that ended half way.
	Release()
}

// The keysyms by their X names (X11/keysymdef.h, XF86keysym.h): the names the toolset's key action uses, as xdotool
// reads them.
var names = map[string]uint32{
	"BackSpace": 0xff08, "Tab": 0xff09, "Linefeed": 0xff0a, "Clear": 0xff0b, "Return": 0xff0d, "Pause": 0xff13, "Scroll_Lock": 0xff14,
	"Sys_Req": 0xff15, "Escape": 0xff1b, "Delete": 0xffff, "Home": 0xff50, "Left": 0xff51, "Up": 0xff52, "Right": 0xff53, "Down": 0xff54,
	"Prior": 0xff55, "Page_Up": 0xff55, "Next": 0xff56, "Page_Down": 0xff56, "End": 0xff57, "Begin": 0xff58, "Select": 0xff60, "Print": 0xff61,
	"Execute": 0xff62, "Insert": 0xff63, "Undo": 0xff65, "Redo": 0xff66, "Menu": 0xff67, "Find": 0xff68, "Cancel": 0xff69, "Help": 0xff6a,
	"Break": 0xff6b, "Num_Lock": 0xff7f, "ISO_Left_Tab": 0xfe20, "ISO_Level3_Shift": SymLevel3,
	"KP_Space": 0xff80, "KP_Tab": 0xff89, "KP_Enter": 0xff8d, "KP_Home": 0xff95, "KP_Left": 0xff96, "KP_Up": 0xff97, "KP_Right": 0xff98,
	"KP_Down": 0xff99, "KP_Prior": 0xff9a, "KP_Page_Up": 0xff9a, "KP_Next": 0xff9b, "KP_Page_Down": 0xff9b, "KP_End": 0xff9c, "KP_Begin": 0xff9d,
	"KP_Insert": 0xff9e, "KP_Delete": 0xff9f, "KP_Equal": 0xffbd, "KP_Multiply": 0xffaa, "KP_Add": 0xffab, "KP_Separator": 0xffac,
	"KP_Subtract": 0xffad, "KP_Decimal": 0xffae, "KP_Divide": 0xffaf,
	"Shift_L": SymShift, "Shift_R": 0xffe2, "Control_L": SymControl, "Control_R": 0xffe4, "Caps_Lock": 0xffe5, "Shift_Lock": 0xffe6,
	"Meta_L": SymMeta, "Meta_R": 0xffe8, "Alt_L": SymAlt, "Alt_R": 0xffea, "Super_L": SymSuper, "Super_R": 0xffec, "Hyper_L": 0xffed, "Hyper_R": 0xffee,
	"space": ' ', "exclam": '!', "quotedbl": '"', "numbersign": '#', "dollar": '$', "percent": '%', "ampersand": '&', "apostrophe": '\'',
	"quoteright": '\'', "parenleft": '(', "parenright": ')', "asterisk": '*', "plus": '+', "comma": ',', "minus": '-', "period": '.',
	"slash": '/', "colon": ':', "semicolon": ';', "less": '<', "equal": '=', "greater": '>', "question": '?', "at": '@',
	"bracketleft": '[', "backslash": '\\', "bracketright": ']', "asciicircum": '^', "underscore": '_', "grave": '`', "quoteleft": '`',
	"braceleft": '{', "bar": '|', "braceright": '}', "asciitilde": '~',
	"XF86MonBrightnessUp": 0x1008ff02, "XF86MonBrightnessDown": 0x1008ff03, "XF86AudioLowerVolume": 0x1008ff11, "XF86AudioMute": 0x1008ff12,
	"XF86AudioRaiseVolume": 0x1008ff13, "XF86AudioPlay": 0x1008ff14, "XF86AudioStop": 0x1008ff15, "XF86AudioPrev": 0x1008ff16,
	"XF86AudioNext": 0x1008ff17, "XF86HomePage": 0x1008ff18, "XF86Mail": 0x1008ff19, "XF86Search": 0x1008ff1b, "XF86Calculator": 0x1008ff1d,
	"XF86Back": 0x1008ff26, "XF86Forward": 0x1008ff27, "XF86Refresh": 0x1008ff29, "XF86PowerOff": 0x1008ff2a, "XF86Eject": 0x1008ff2c,
	"XF86WWW": 0x1008ff2e, "XF86Sleep": 0x1008ff2f, "XF86AudioPause": 0x1008ff31,
}

// The other names people and models give keys, in any case.
var aliases = map[string]uint32{
	"ctrl": SymControl, "control": SymControl, "shift": SymShift, "alt": SymAlt, "option": SymAlt, "altgr": SymLevel3, "meta": SymMeta,
	"super": SymSuper, "win": SymSuper, "windows": SymSuper, "cmd": SymSuper, "command": SymSuper,
	"enter": 0xff0d, "esc": 0xff1b, "del": 0xffff, "ins": 0xff63, "bksp": 0xff08, "pgup": 0xff55, "pageup": 0xff55, "pgdn": 0xff56,
	"pagedown": 0xff56, "arrowup": 0xff52, "arrowdown": 0xff54, "arrowleft": 0xff51, "arrowright": 0xff53, "spacebar": ' ',
	"capslock": 0xffe5, "numlock": 0xff7f, "scrolllock": 0xff14, "printscreen": 0xff61, "prtsc": 0xff61,
}

var lower = func() map[string]uint32 {
	m := map[string]uint32{}
	for n, s := range names {
		m[strings.ToLower(n)] = s
	}
	for i := 1; i <= 35; i++ {
		m[fmt.Sprintf("f%d", i)] = 0xffbe + uint32(i-1)
	}
	for i := 0; i <= 9; i++ {
		m[fmt.Sprintf("kp_%d", i)] = 0xffb0 + uint32(i)
	}
	for n, s := range aliases {
		m[n] = s
	}
	return m
}()

// keyName is the name a keysym has among the names here, for the text of a key a platform does not have (Windows,
// macOS); a name of the same key that comes first in the alphabet, so that the text is the same every time.
func keyName(s uint32) string {
	best := ""
	for n, v := range names {
		if v == s && (best == "" || n < best) {
			best = n
		}
	}
	if best != "" {
		return best
	}
	if s >= 0xffbe && s <= 0xffe0 {
		return fmt.Sprintf("F%d", s-0xffbe+1)
	}
	return fmt.Sprintf("%#x", s)
}

// symOfName reads one key's name: its X name, another name of it, or the character itself.
func symOfName(n string) (uint32, bool) {
	if s, ok := names[n]; ok {
		return s, true
	}
	if s, ok := lower[strings.ToLower(n)]; ok {
		return s, true
	}
	if utf8.RuneCountInString(n) == 1 {
		r, _ := utf8.DecodeRuneInString(n)
		if r > ' ' {
			return SymOf(r)
		}
	}
	return 0, false
}

var spacedPlus = regexp.MustCompile(`\s*\+\s*`)

// Keys reads the text of a key action: keys pressed together joined with + (ctrl+s, shift+Tab; ctrl++ is Control and
// plus), and several of those pressed in turn apart by spaces (ctrl+a Delete). Each is a list of keysyms in the order
// they are pressed; they are let go in the other order.
func Keys(text string) ([][]uint32, error) {
	groups := strings.Fields(spacedPlus.ReplaceAllString(text, "+"))
	if len(groups) == 0 {
		return nil, errors.New("Name a key, as Return or ctrl+s.")
	}
	var out [][]uint32
	for _, g := range groups {
		parts := strings.Split(g, "+")
		var keys []uint32
		for i := 0; i < len(parts); i++ {
			n := parts[i]
			if n == "" { // the plus key: an empty part and the one after it
				if i+1 < len(parts) && parts[i+1] == "" {
					keys = append(keys, '+')
					i++
					continue
				}
				return nil, fmt.Errorf("“%s” is no key Sleutel knows.", show.Show(g).Text)
			}
			s, ok := symOfName(n)
			if !ok {
				return nil, fmt.Errorf("“%s” is no key Sleutel knows.", show.Show(n).Text)
			}
			keys = append(keys, s)
		}
		out = append(out, keys)
	}
	return out, nil
}

// IsModifier says whether a keysym is a key held with others: Shift, Control, Alt, Super, Meta, AltGr.
func IsModifier(s uint32) bool {
	return (s >= SymShift && s <= 0xffee) || s == SymLevel3
}

// Mods reads the keys held during a click, a drag or a scroll (shift, ctrl+shift); none for an empty text.
func Mods(text string) ([]uint32, error) {
	if strings.TrimSpace(text) == "" {
		return nil, nil
	}
	groups := strings.Fields(spacedPlus.ReplaceAllString(text, "+"))
	keys, err := Keys(text)
	if err != nil {
		return nil, err
	}
	if len(keys) != 1 {
		return nil, fmt.Errorf("“%s” is no key to hold during a click; hold shift, ctrl, alt or super.", show.Show(groups[1]).Text)
	}
	for i, s := range keys[0] {
		if !IsModifier(s) || s == 0xffe5 || s == 0xffe6 {
			return nil, fmt.Errorf("“%s” is no key to hold during a click; hold shift, ctrl, alt or super.", show.Show(strings.Split(groups[0], "+")[i]).Text)
		}
	}
	return keys[0], nil
}

// SymOf is the keysym that types a character: Latin-1 as itself, a line break as Return, a tab as Tab, every other
// character as its Unicode keysym. A control character cannot be typed.
func SymOf(r rune) (uint32, bool) {
	switch {
	case r == '\n' || r == '\r':
		return 0xff0d, true
	case r == '\t':
		return 0xff09, true
	case r < 0x20 || (r >= 0x7f && r < 0xa0) || r > utf8.MaxRune:
		return 0, false
	case r < 0x100:
		return uint32(r), true
	}
	return 0x1000000 + uint32(r), true
}

// Syms are the keysyms that type a text, one a character; a line break written as CR LF is one Return.
func Syms(text string) ([]uint32, error) {
	var out []uint32
	rs := []rune(text)
	for i, r := range rs {
		if r == '\r' && i+1 < len(rs) && rs[i+1] == '\n' {
			continue
		}
		s, ok := SymOf(r)
		if !ok {
			return nil, fmt.Errorf("The text holds a control character (U+%04X), which cannot be typed.", r)
		}
		out = append(out, s)
	}
	return out, nil
}

// WheelOf is the button of the wheel that scrolls a way: up 4, down 5, left 6, right 7.
func WheelOf(dir string) (uint8, bool) {
	b, ok := map[string]uint8{"up": 4, "down": 5, "left": 6, "right": 7}[dir]
	return b, ok
}

// A Keymap is the keyboard map as the X server gives it: from keycode Min, Per keysyms a keycode (0 is none).
type Keymap struct {
	Min  uint8
	Per  int
	Syms []uint32
	// Group is the XKB group the keyboard is in, from 0: the layout the person chose of the ones they have (us,de
	// with Alt+Shift, say). The core map gives a key's keysyms of the first group in its columns 0 and 1 and of the
	// second in 2 and 3; it holds no others.
	Group int
}

func (m Keymap) count() int {
	if m.Per <= 0 {
		return 0
	}
	return len(m.Syms) / m.Per
}

func (m Keymap) row(i int) []uint32 { return m.Syms[i*m.Per : (i+1)*m.Per] }

// of is what a key makes in the group the keyboard is in, without and with Shift first; nil where the core map cannot
// say (a key of several groups, in a third or fourth one: what it needs is put on a free key instead). A key of one
// group makes the same in every group: its columns of the second group are empty, or the first group's again.
func (m Keymap) of(i int) []uint32 {
	r := m.row(i)
	if m.Group == 0 || len(r) < 4 || (r[2] == 0 && r[3] == 0) || (r[2] == r[0] && r[3] == r[1]) {
		return r
	}
	if m.Group == 1 {
		return r[2:4]
	}
	return nil
}

// lowerOf is the small letter of a capital (Latin and Latin-1), or 0.
func lowerOf(s uint32) uint32 {
	switch {
	case s >= 'A' && s <= 'Z':
		return s + 32
	case s >= 0xc0 && s <= 0xde && s != 0xd7:
		return s + 32
	}
	return 0
}

// upperOf is the capital of a small letter (Latin and Latin-1), or 0.
func upperOf(s uint32) uint32 {
	switch {
	case s >= 'a' && s <= 'z':
		return s - 32
	case s >= 0xe0 && s <= 0xfe && s != 0xf7:
		return s - 32
	}
	return 0
}

// Sym is the keysym a key makes in the keyboard's group, with or without Shift: its first or second keysym, and for a
// letter whose second is none, its capital (the X protocol's rule).
func (m Keymap) Sym(code uint8, shift bool) uint32 {
	i := int(code) - int(m.Min)
	if i < 0 || i >= m.count() {
		return 0
	}
	syms := m.of(i)
	if len(syms) == 0 {
		return 0
	}
	if !shift || len(syms) < 2 {
		return syms[0]
	}
	if syms[1] != 0 {
		return syms[1]
	}
	for c := uint32('A'); c <= 0xde; c++ {
		if l := lowerOf(c); l != 0 && l == syms[0] {
			return c
		}
	}
	return syms[0]
}

// Find gives the key that makes a keysym in the keyboard's group and whether it needs Shift: the first key whose first
// keysym it is, else the first whose second it is (also a capital whose key holds only the small letter).
func (m Keymap) Find(sym uint32) (code uint8, shift bool, ok bool) {
	if sym == 0 {
		return 0, false, false
	}
	n := m.count()
	for i := 0; i < n; i++ {
		if s := m.of(i); len(s) > 0 && s[0] == sym {
			return uint8(int(m.Min) + i), false, true
		}
	}
	for i := 0; i < n; i++ {
		s := m.of(i)
		if len(s) < 2 {
			continue
		}
		if s[1] == sym || (s[1] == 0 && lowerOf(sym) != 0 && s[0] == lowerOf(sym)) {
			return uint8(int(m.Min) + i), true, true
		}
	}
	return 0, false, false
}

// Spare gives at most n keys that make no keysym, from the highest keycode down: those a character the map lacks is put
// on for the moment of its typing.
func (m Keymap) Spare(n int) []uint8 {
	var out []uint8
	for i := m.count() - 1; i >= 0 && len(out) < n; i-- {
		empty := true
		for _, s := range m.row(i) {
			if s != 0 {
				empty = false
				break
			}
		}
		if empty && int(m.Min)+i <= 255 {
			out = append(out, uint8(int(m.Min)+i))
		}
	}
	return out
}
