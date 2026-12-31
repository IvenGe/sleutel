// The events the Mac client posts (DESIGN device-control §4.4, §6.4), made here from text, keysyms, buttons and the
// wheel, the same for every Mac: device_darwin.go only makes them into CGEvents (CGEventCreateKeyboardEvent with
// CGEventKeyboardSetUnicodeString for text, CGEventCreateMouseEvent, CGEventCreateScrollWheelEvent2) and posts them.
// Pure, so that the UTF-16 of a text, the virtual key code of every key name, the flags of a chord and what a step that
// stopped half way leaves held are tested on every system.
package input

import (
	"slices"
	"unicode/utf16"
	"unicode/utf8"
)

// The flags of a CGEvent (CGEventFlags): the modifier keys held, and the groups a key of the hardware belongs to.
const (
	flagShift   uint64 = 0x00020000
	flagControl uint64 = 0x00040000
	flagOption  uint64 = 0x00080000
	flagCommand uint64 = 0x00100000
	flagPad     uint64 = 0x00200000 // kCGEventFlagMaskNumericPad: the keypad, and the arrows
	flagFn      uint64 = 0x00800000 // kCGEventFlagMaskSecondaryFn: the function keys, the arrows, the block above them
)

// MacChunk is the most UTF-16 units one event carries for CGEventKeyboardSetUnicodeString; a chunk here is one
// character, at most two.
const MacChunk = 20

// A MacKeyEvent is one keyboard CGEvent: its virtual key code, down or up, the flags it carries, and for typed text the
// UTF-16 units of the character (CGEventKeyboardSetUnicodeString), whatever key the code names.
type MacKeyEvent struct {
	Code  uint16
	Down  bool
	Flags uint64
	Text  []uint16
}

// The virtual key codes of Carbon's Events.h (kVK_*) that the text and the chords press by name.
const (
	macReturn  = 0x24
	macTab     = 0x30
	macShift   = 0x38
	macCommand = 0x37
	macOption  = 0x3a
	macControl = 0x3b
)

// pressedMac is a key pressed and let go.
func pressedMac(code uint16) []MacKeyEvent {
	return []MacKeyEvent{{Code: code, Down: true}, {Code: code}}
}

// MacText gives the events that type a text, one group a character: a key down and up that carry its UTF-16 units, so
// that the character arrives as it is whatever the keyboard's layout and Caps Lock (both halves of a character beyond
// the first plane in one event); a line break (CR LF too) as the Return key and a tab as the Tab key, which boxes take
// as keys. No modifier is held. Text with a control character is refused, as on Linux and Windows.
func MacText(text string) ([][]MacKeyEvent, error) {
	syms, err := Syms(text)
	if err != nil {
		return nil, err
	}
	out := make([][]MacKeyEvent, 0, len(syms))
	for _, s := range syms {
		switch s {
		case 0xff0d:
			out = append(out, pressedMac(macReturn))
			continue
		case 0xff09:
			out = append(out, pressedMac(macTab))
			continue
		}
		r := rune(s)
		if s >= 0x1000000 {
			r = rune(s - 0x1000000)
		}
		u := utf16.Encode([]rune{r})
		out = append(out, []MacKeyEvent{{Down: true, Text: u}, {Text: u}})
	}
	return out, nil
}

// A MacVKey is how a Mac presses a keysym: its virtual key code and the flags the hardware gives it (Flags: the
// function and keypad groups, Shift for a key that needs it), Mod the flag a modifier key is; or, for a character whose
// key differs from layout to layout, the character, whose key the client finds in the layout of the keyboard now
// (MacLayout).
type MacVKey struct {
	Code  uint16
	Flags uint64
	Mod   uint64
	Char  rune
}

// The keysyms a Mac has a key for, by their X names' values (input.go). A key it has none for (F21 to F35, Hyper, Undo,
// Num Lock, the brightness and the media keys that macOS posts as system events …) is no key here: the key action
// fails before anything is pressed. A PC keyboard's keys are where macOS puts them: Insert is Help, Print Screen F13,
// Scroll Lock F14, Pause F15; Meta is Option, as Alt; AltGr is the right Option.
var macKeys = map[uint32]MacVKey{
	0xff08: {Code: 0x33}, 0xff09: {Code: 0x30}, 0xff0b: {Code: 0x47, Flags: flagPad}, 0xff0d: {Code: 0x24}, 0xff1b: {Code: 0x35},
	0xffff: {Code: 0x75, Flags: flagFn}, 0xff50: {Code: 0x73, Flags: flagFn}, 0xff51: {Code: 0x7b, Flags: flagFn | flagPad},
	0xff52: {Code: 0x7e, Flags: flagFn | flagPad}, 0xff53: {Code: 0x7c, Flags: flagFn | flagPad}, 0xff54: {Code: 0x7d, Flags: flagFn | flagPad},
	0xff55: {Code: 0x74, Flags: flagFn}, 0xff56: {Code: 0x79, Flags: flagFn}, 0xff57: {Code: 0x77, Flags: flagFn},
	0xff61: {Code: 0x69, Flags: flagFn}, 0xff63: {Code: 0x72, Flags: flagFn}, 0xff6a: {Code: 0x72, Flags: flagFn},
	0xff14: {Code: 0x6b, Flags: flagFn}, 0xff13: {Code: 0x71, Flags: flagFn}, 0xfe20: {Code: 0x30, Flags: flagShift},
	// The keypad, as the Mac's own: with Num Lock off a PC's keypad is the arrows and the block above them.
	0xff80: {Code: 0x31}, 0xff89: {Code: 0x30}, 0xff8d: {Code: 0x4c, Flags: flagPad}, 0xff95: {Code: 0x73, Flags: flagFn},
	0xff96: {Code: 0x7b, Flags: flagFn | flagPad}, 0xff97: {Code: 0x7e, Flags: flagFn | flagPad}, 0xff98: {Code: 0x7c, Flags: flagFn | flagPad},
	0xff99: {Code: 0x7d, Flags: flagFn | flagPad}, 0xff9a: {Code: 0x74, Flags: flagFn}, 0xff9b: {Code: 0x79, Flags: flagFn},
	0xff9c: {Code: 0x77, Flags: flagFn}, 0xff9e: {Code: 0x72, Flags: flagFn}, 0xff9f: {Code: 0x75, Flags: flagFn},
	0xffbd: {Code: 0x51, Flags: flagPad}, 0xffaa: {Code: 0x43, Flags: flagPad}, 0xffab: {Code: 0x45, Flags: flagPad},
	0xffad: {Code: 0x4e, Flags: flagPad}, 0xffae: {Code: 0x41, Flags: flagPad}, 0xffaf: {Code: 0x4b, Flags: flagPad},
	// The keys held with others: left and right apart.
	SymShift: {Code: 0x38, Mod: flagShift}, 0xffe2: {Code: 0x3c, Mod: flagShift}, SymControl: {Code: 0x3b, Mod: flagControl},
	0xffe4: {Code: 0x3e, Mod: flagControl}, 0xffe5: {Code: 0x39}, SymMeta: {Code: 0x3a, Mod: flagOption}, 0xffe8: {Code: 0x3d, Mod: flagOption},
	SymAlt: {Code: 0x3a, Mod: flagOption}, 0xffea: {Code: 0x3d, Mod: flagOption}, SymSuper: {Code: 0x37, Mod: flagCommand},
	0xffec: {Code: 0x36, Mod: flagCommand}, SymLevel3: {Code: 0x3d, Mod: flagOption},
	' ': {Code: 0x31},
	// The volume keys macOS has as keys.
	0x1008ff11: {Code: 0x49}, 0x1008ff12: {Code: 0x4a}, 0x1008ff13: {Code: 0x48},
}

// macF are the function keys F1 to F20 by their number.
var macF = [21]uint16{0, 0x7a, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6d, 0x67, 0x6f, 0x69, 0x6b, 0x71, 0x6a, 0x40, 0x4f, 0x50, 0x5a}

// macPad are the keypad's digits 0 to 9.
var macPad = [10]uint16{0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5b, 0x5c}

// MacKey is how a Mac presses a keysym: a named key by its code; F1 to F20; a key of the keypad's digits; a character by
// the layout (Char). A keysym a Mac has no key for is false.
func MacKey(sym uint32) (MacVKey, bool) {
	if k, ok := macKeys[sym]; ok {
		return k, true
	}
	switch {
	case sym >= 0xffbe && sym < 0xffbe+20: // F1 to F20
		return MacVKey{Code: macF[sym-0xffbe+1], Flags: flagFn}, true
	case sym >= 0xffb0 && sym <= 0xffb9:
		return MacVKey{Code: macPad[sym-0xffb0], Flags: flagPad}, true
	case sym > ' ' && sym < 0x7f, sym >= 0xa0 && sym < 0x100:
		return MacVKey{Char: rune(sym)}, true
	case sym >= 0x1000100 && sym <= 0x110ffff:
		return MacVKey{Char: rune(sym - 0x1000000)}, true
	}
	return MacVKey{}, false
}

// macKeypad are the keypad's codes, which type digits too: a character is pressed on the main keys, never there.
var macKeypad = map[uint16]bool{0x41: true, 0x43: true, 0x45: true, 0x47: true, 0x4b: true, 0x4c: true, 0x4e: true, 0x51: true,
	0x52: true, 0x53: true, 0x54: true, 0x55: true, 0x56: true, 0x57: true, 0x58: true, 0x59: true, 0x5b: true, 0x5c: true}

// MacLayout reads which key types each character in a layout, from what each key types with each of its modifiers
// (translate: UCKeyTranslate of the layout of the keyboard now, on a Mac): a character is the first key that types it
// with the fewest modifiers, none, then Shift, Option, Shift and Option. A key that types nothing by itself (a dead
// key) or more than one character is no character's key. The keypad is left out.
func MacLayout(translate func(code uint16, mods uint64) string) map[rune]MacVKey {
	out := map[rune]MacVKey{}
	for _, mods := range []uint64{0, flagShift, flagOption, flagShift | flagOption} {
		for code := uint16(0); code < 0x80; code++ {
			if macKeypad[code] {
				continue
			}
			s := translate(code, mods)
			if utf8.RuneCountInString(s) != 1 {
				continue
			}
			r, _ := utf8.DecodeRuneInString(s)
			if r < ' ' || r == 0x7f {
				continue
			}
			if _, ok := out[r]; !ok {
				out[r] = MacVKey{Code: code, Flags: mods}
			}
		}
	}
	return out
}

// MacChord gives the events of keys pressed together: each down in order, a key that needs Shift with Shift down before
// it (unless it is already), every event with the flags of the modifiers down by then and its key's own; then each up
// in the other order. Every key has its code by now (the layout gave one for a character).
func MacChord(keys []MacVKey) []MacKeyEvent {
	var down []MacKeyEvent
	var held uint64
	for _, k := range keys {
		if k.Flags&flagShift != 0 && held&flagShift == 0 {
			held |= flagShift
			down = append(down, MacKeyEvent{Code: macShift, Down: true, Flags: held})
		}
		if k.Mod != 0 {
			held |= k.Mod
			down = append(down, MacKeyEvent{Code: k.Code, Down: true, Flags: held})
			continue
		}
		down = append(down, MacKeyEvent{Code: k.Code, Down: true, Flags: held | k.Flags})
	}
	return append(down, MacHeldBy(down)...)
}

// modOf is the flag a key of a modifier is, by its code.
func modOf(code uint16) uint64 {
	switch code {
	case macShift, 0x3c:
		return flagShift
	case macControl, 0x3e:
		return flagControl
	case macOption, 0x3d:
		return flagOption
	case macCommand, 0x36:
		return flagCommand
	}
	return 0
}

// MacHeldBy is what lets go of what a run of events left down: each key pressed and not let go again, the last first,
// each with the flags of the modifiers still down after it (a modifier's own flag goes as it is let go of). It is how a
// key action ends, and how Release ends a step that stopped half way; a character typed half way is let go of too.
func MacHeldBy(events []MacKeyEvent) []MacKeyEvent {
	type key struct {
		code  uint16
		text  []uint16
		flags uint64 // the key's own flags (the groups), besides the modifiers
	}
	var held []key
	same := func(a, b key) bool { return a.code == b.code && slices.Equal(a.text, b.text) }
	for _, e := range events {
		k := key{code: e.Code, text: e.Text, flags: e.Flags &^ (flagShift | flagControl | flagOption | flagCommand)}
		if e.Down {
			held = append(held, k)
			continue
		}
		if i := slices.IndexFunc(held, func(h key) bool { return same(h, k) }); i >= 0 {
			held = slices.Delete(held, i, i+1)
		}
	}
	var mods uint64
	for _, h := range held {
		mods |= modOf(h.code)
	}
	out := make([]MacKeyEvent, 0, len(held))
	for i := len(held) - 1; i >= 0; i-- {
		h := held[i]
		mods &^= modOf(h.code)
		if h.text != nil {
			out = append(out, MacKeyEvent{Code: h.code, Text: h.text})
			continue
		}
		out = append(out, MacKeyEvent{Code: h.code, Flags: mods | h.flags})
	}
	return out
}

// A MacMouseEvent is one button CGEvent: its type (kCGEventLeftMouseDown and so on), its button (kCGMouseButton*) and
// its click count (kCGMouseEventClickState, by which macOS tells a double click).
type MacMouseEvent struct {
	Type   uint32
	Button uint32
	Count  int64
}

// macButtons are each button's event types, pressed and let go, and its number.
var macButtons = map[Button][3]uint32{Left: {1, 2, 0}, Right: {3, 4, 1}, Middle: {25, 26, 2}}

// MacClicks are the events of a click, pressed and let go, times over, where the pointer is; the n-th press of a
// double or triple click counts n.
func MacClicks(b Button, times int) []MacMouseEvent {
	t, ok := macButtons[b]
	if !ok {
		return nil
	}
	var out []MacMouseEvent
	for i := 1; i <= times; i++ {
		out = append(out, MacMouseEvent{Type: t[0], Button: t[2], Count: int64(i)}, MacMouseEvent{Type: t[1], Button: t[2], Count: int64(i)})
	}
	return out
}

// MacWheel is one click of the wheel a way, in lines (kCGScrollEventUnitLine): the vertical wheel and the horizontal
// one, up and left positive.
func MacWheel(dir string) (vertical, horizontal int32, ok bool) {
	switch dir {
	case "up":
		return 1, 0, true
	case "down":
		return -1, 0, true
	case "left":
		return 0, 1, true
	case "right":
		return 0, -1, true
	}
	return 0, 0, false
}

// MacMoveType is the event that moves the pointer: kCGEventMouseMoved, or kCGEventLeftMouseDragged while the left
// button is down.
func MacMoveType(dragging bool) uint32 {
	if dragging {
		return 6
	}
	return 5
}
