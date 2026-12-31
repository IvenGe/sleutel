// The events the Windows client gives SendInput (DESIGN device-control §4.4, §6.3), made here from points, buttons,
// text and keysyms, the same for every Windows the client runs on: device_windows.go only puts them into INPUT
// structures and sends them. Pure, so that the coordinates over several monitors, the UTF-16 of a text and the virtual
// key of every key name are tested on every system.
package input

import (
	"image"
	"slices"
	"unicode/utf16"
)

// A WinEvent is one event for SendInput: of the mouse (Mouse: DX and DY normalized for MOUSEEVENTF_ABSOLUTE, MouseData
// the wheel's turn) or of the keyboard (VK a virtual-key code, or Scan a UTF-16 unit with KEYEVENTF_UNICODE), with its
// flags.
type WinEvent struct {
	Mouse     bool
	DX, DY    int32
	MouseData uint32
	Flags     uint32
	VK, Scan  uint16
}

// The flags of winuser.h.
const (
	mouseMove        = 0x0001
	mouseLeftDown    = 0x0002
	mouseLeftUp      = 0x0004
	mouseRightDown   = 0x0008
	mouseRightUp     = 0x0010
	mouseMiddleDown  = 0x0020
	mouseMiddleUp    = 0x0040
	mouseWheel       = 0x0800
	mouseHWheel      = 0x1000
	mouseVirtualDesk = 0x4000
	mouseAbsolute    = 0x8000

	keyExtended = 0x0001
	keyUp       = 0x0002
	keyUnicode  = 0x0004

	wheelDelta = 120

	vkReturn = 0x0d
	vkTab    = 0x09
	vkShift  = 0xa0 // VK_LSHIFT
)

// WinAbsolute gives the 0 to 65535 that put the pointer on a pixel of the virtual desktop (desk: the rectangle round
// every monitor, whose origin is left of or above the main monitor's 0, 0 when another monitor is there). Windows puts
// the pointer at desk.Min + n × size / 65536; the client aims at the middle of the pixel, a hair before it, so that the
// pointer lands on it whether Windows rounds that down or to the nearest. A point off the desktop is none.
func WinAbsolute(p image.Point, desk image.Rectangle) (x, y int32, ok bool) {
	if !p.In(desk) {
		return 0, 0, false
	}
	return norm(p.X-desk.Min.X, desk.Dx()), norm(p.Y-desk.Min.Y, desk.Dy()), true
}

func norm(off, size int) int32 {
	n := ((2*int64(off)+1)*65536 - 1) / (2 * int64(size))
	return int32(min(n, 65535))
}

// WinMove is the event that puts the pointer on a point of the virtual desktop.
func WinMove(p image.Point, desk image.Rectangle) (WinEvent, bool) {
	x, y, ok := WinAbsolute(p, desk)
	return WinEvent{Mouse: true, DX: x, DY: y, Flags: mouseMove | mouseAbsolute | mouseVirtualDesk}, ok
}

// WinButtons are the events of a click, pressed and let go, times over, where the pointer is.
func WinButtons(b Button, times int) []WinEvent {
	f, ok := buttonFlags[b]
	if !ok {
		return nil
	}
	var out []WinEvent
	for i := 0; i < times; i++ {
		out = append(out, WinEvent{Mouse: true, Flags: f[0]}, WinEvent{Mouse: true, Flags: f[1]})
	}
	return out
}

// buttonFlags are the flags that press and let go of each button.
var buttonFlags = map[Button][2]uint32{Left: {mouseLeftDown, mouseLeftUp}, Middle: {mouseMiddleDown, mouseMiddleUp}, Right: {mouseRightDown, mouseRightUp}}

// WinWheel are the events that turn the wheel amount clicks a way: up and right are a positive turn, down and left a
// negative one (the wheel's data is a signed number in an unsigned field).
func WinWheel(dir string, amount int) ([]WinEvent, bool) {
	flags, delta := uint32(mouseWheel), int32(wheelDelta)
	switch dir {
	case "up":
	case "down":
		delta = -delta
	case "right":
		flags = mouseHWheel
	case "left":
		flags, delta = mouseHWheel, -delta
	default:
		return nil, false
	}
	out := make([]WinEvent, amount)
	for i := range out {
		out[i] = WinEvent{Mouse: true, Flags: flags, MouseData: uint32(delta)}
	}
	return out, true
}

// pressed is a key pressed and let go.
func pressed(vk uint16) []WinEvent { return []WinEvent{{VK: vk}, {VK: vk, Flags: keyUp}} }

// WinText gives the events that type a text, one group a character: each UTF-16 unit of it pressed and let go with
// KEYEVENTF_UNICODE, so that the character arrives as it is whatever the keyboard's layout and whatever Caps Lock says;
// a line break (CR LF too) as the Return key and a tab as the Tab key, which boxes take as keys, not characters. The two
// units of a character beyond the first plane are in one group: the client checks where the keys go between groups,
// never between the halves of one character. Text with a control character is refused, as on Linux.
func WinText(text string) ([][]WinEvent, error) {
	syms, err := Syms(text) // the same characters are typed, and refused, as on Linux
	if err != nil {
		return nil, err
	}
	out := make([][]WinEvent, 0, len(syms))
	for _, s := range syms {
		switch s {
		case 0xff0d:
			out = append(out, pressed(vkReturn))
			continue
		case 0xff09:
			out = append(out, pressed(vkTab))
			continue
		}
		r := rune(s)
		if s >= 0x1000000 {
			r = rune(s - 0x1000000)
		}
		var g []WinEvent
		for _, u := range utf16.Encode([]rune{r}) {
			g = append(g, WinEvent{Scan: u, Flags: keyUnicode}, WinEvent{Scan: u, Flags: keyUnicode | keyUp})
		}
		out = append(out, g)
	}
	return out, nil
}

// A VKey is how Windows presses a keysym: its virtual-key code, whether it is an extended key (the arrows and the
// block above them, the right-hand Ctrl and Alt, the Windows keys, the media keys: their scan code starts with E0),
// and whether it needs Shift (a capital); or, for a character whose key differs from layout to layout, the character,
// whose key the client asks Windows' layout for when it presses it (VkKeyScanW).
type VKey struct {
	VK         uint16
	Ext, Shift bool
	Char       rune
}

// The keysyms Windows has a virtual key for, by their X names' values (input.go). A key it has none for (F25 to F35,
// Hyper, Undo, the brightness keys …) is no key here: the key action fails before anything is pressed.
var winKeys = map[uint32]VKey{
	0xff08: {VK: 0x08}, 0xff09: {VK: 0x09}, 0xff0b: {VK: 0x0c}, 0xff0d: {VK: 0x0d}, 0xff13: {VK: 0x13}, 0xff14: {VK: 0x91},
	0xff1b: {VK: 0x1b}, 0xffff: {VK: 0x2e, Ext: true}, 0xff50: {VK: 0x24, Ext: true}, 0xff51: {VK: 0x25, Ext: true},
	0xff52: {VK: 0x26, Ext: true}, 0xff53: {VK: 0x27, Ext: true}, 0xff54: {VK: 0x28, Ext: true}, 0xff55: {VK: 0x21, Ext: true},
	0xff56: {VK: 0x22, Ext: true}, 0xff57: {VK: 0x23, Ext: true}, 0xff58: {VK: 0x0c}, 0xff60: {VK: 0x29}, 0xff61: {VK: 0x2c, Ext: true},
	0xff62: {VK: 0x2b}, 0xff63: {VK: 0x2d, Ext: true}, 0xff67: {VK: 0x5d, Ext: true}, 0xff69: {VK: 0x03, Ext: true},
	0xff6a: {VK: 0x2f}, 0xff6b: {VK: 0x03, Ext: true}, 0xff7f: {VK: 0x90, Ext: true}, 0xfe20: {VK: 0x09, Shift: true},
	// The keypad: with Num Lock off its keys are the arrows and the block, not extended (their own scan codes).
	0xff80: {VK: 0x20}, 0xff89: {VK: 0x09}, 0xff8d: {VK: 0x0d, Ext: true}, 0xff95: {VK: 0x24}, 0xff96: {VK: 0x25}, 0xff97: {VK: 0x26},
	0xff98: {VK: 0x27}, 0xff99: {VK: 0x28}, 0xff9a: {VK: 0x21}, 0xff9b: {VK: 0x22}, 0xff9c: {VK: 0x23}, 0xff9d: {VK: 0x0c},
	0xff9e: {VK: 0x2d}, 0xff9f: {VK: 0x2e}, 0xffaa: {VK: 0x6a}, 0xffab: {VK: 0x6b}, 0xffac: {VK: 0x6c}, 0xffad: {VK: 0x6d},
	0xffae: {VK: 0x6e}, 0xffaf: {VK: 0x6f, Ext: true},
	// The keys held with others: left and right apart, Meta as Alt (what it is on a PC keyboard), AltGr as the right Alt.
	SymShift: {VK: 0xa0}, 0xffe2: {VK: 0xa1}, SymControl: {VK: 0xa2}, 0xffe4: {VK: 0xa3, Ext: true}, 0xffe5: {VK: 0x14},
	SymMeta: {VK: 0xa4}, 0xffe8: {VK: 0xa5, Ext: true}, SymAlt: {VK: 0xa4}, 0xffea: {VK: 0xa5, Ext: true},
	SymSuper: {VK: 0x5b, Ext: true}, 0xffec: {VK: 0x5c, Ext: true}, SymLevel3: {VK: 0xa5, Ext: true},
	' ': {VK: 0x20},
	// The keys of the media and the browser.
	0x1008ff11: {VK: 0xae, Ext: true}, 0x1008ff12: {VK: 0xad, Ext: true}, 0x1008ff13: {VK: 0xaf, Ext: true},
	0x1008ff14: {VK: 0xb3, Ext: true}, 0x1008ff15: {VK: 0xb2, Ext: true}, 0x1008ff16: {VK: 0xb1, Ext: true},
	0x1008ff17: {VK: 0xb0, Ext: true}, 0x1008ff18: {VK: 0xac, Ext: true}, 0x1008ff19: {VK: 0xb4, Ext: true},
	0x1008ff1b: {VK: 0xaa, Ext: true}, 0x1008ff1d: {VK: 0xb7, Ext: true}, 0x1008ff26: {VK: 0xa6, Ext: true},
	0x1008ff27: {VK: 0xa7, Ext: true}, 0x1008ff29: {VK: 0xa8, Ext: true}, 0x1008ff2e: {VK: 0xac, Ext: true},
	0x1008ff2f: {VK: 0x5f}, 0x1008ff31: {VK: 0xb3, Ext: true},
}

// WinKey is how Windows presses a keysym: a named key by its virtual key; a letter or a digit by its own key (VK_A to
// VK_Z follow the layout's letters, a capital with Shift); F1 to F24; a key of the keypad's digits; any other character
// by the layout (Char). A keysym Windows has no key for is false.
func WinKey(sym uint32) (VKey, bool) {
	if k, ok := winKeys[sym]; ok {
		return k, true
	}
	switch {
	case sym >= 'a' && sym <= 'z':
		return VKey{VK: uint16(sym - 'a' + 'A')}, true
	case sym >= 'A' && sym <= 'Z':
		return VKey{VK: uint16(sym), Shift: true}, true
	case sym >= '0' && sym <= '9':
		return VKey{VK: uint16(sym)}, true
	case sym >= 0xffbe && sym <= 0xffbe+23: // F1 to F24
		return VKey{VK: uint16(0x70 + sym - 0xffbe)}, true
	case sym >= 0xffb0 && sym <= 0xffb9: // the keypad's digits
		return VKey{VK: uint16(0x60 + sym - 0xffb0)}, true
	case sym > ' ' && sym < 0x7f, sym >= 0xa0 && sym < 0x100:
		return VKey{Char: rune(sym)}, true
	case sym >= 0x1000100 && sym <= 0x110ffff:
		return VKey{Char: rune(sym - 0x1000000)}, true
	}
	return VKey{}, false
}

func extOf(k VKey) uint32 {
	if k.Ext {
		return keyExtended
	}
	return 0
}

// WinChord gives the events of keys pressed together: each down in order (with Shift first for a key that needs it,
// unless Shift is down already), then each up in the other order. Every key is a virtual key by now (the layout gave
// one for a character).
func WinChord(keys []VKey) []WinEvent {
	var down []WinEvent
	shifted := slices.ContainsFunc(keys, func(k VKey) bool { return k.VK == vkShift || k.VK == 0xa1 })
	for _, k := range keys {
		if k.Shift && !shifted {
			down = append(down, WinEvent{VK: vkShift})
			shifted = true
		}
		down = append(down, WinEvent{VK: k.VK, Flags: extOf(k)})
	}
	return append(down, HeldBy(down)...)
}

// HeldBy is what lets go of what a run of events left down: each key and button pressed and not let go again, the last
// first. It is how a key action ends, and how Release ends a step that stopped half way.
func HeldBy(events []WinEvent) []WinEvent {
	var held []WinEvent
	for _, e := range events {
		switch {
		case e.Mouse:
			for _, b := range []Button{Left, Right, Middle} {
				b := buttonFlags[b]
				if e.Flags&b[0] != 0 {
					held = append(held, WinEvent{Mouse: true, Flags: b[1]})
				}
				if e.Flags&b[1] != 0 {
					held = slices.DeleteFunc(held, func(h WinEvent) bool { return h.Mouse && h.Flags == b[1] })
				}
			}
		case e.Flags&keyUnicode != 0:
			// A character typed is pressed and let go in one group; Release lets go of it too should a group stop.
			if e.Flags&keyUp == 0 {
				held = append(held, WinEvent{Scan: e.Scan, Flags: keyUnicode | keyUp})
			} else {
				held = slices.DeleteFunc(held, func(h WinEvent) bool { return !h.Mouse && h.Flags&keyUnicode != 0 && h.Scan == e.Scan })
			}
		case e.Flags&keyUp == 0:
			held = append(held, WinEvent{VK: e.VK, Flags: e.Flags | keyUp})
		default:
			held = slices.DeleteFunc(held, func(h WinEvent) bool { return !h.Mouse && h.Flags&keyUnicode == 0 && h.VK == e.VK })
		}
	}
	slices.Reverse(held)
	return held
}
