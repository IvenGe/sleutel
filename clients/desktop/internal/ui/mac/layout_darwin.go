//go:build darwin

// The layout of a Mac's keyboard (DESIGN device-control §6.4): which key types each character now, for the key action
// of a character (ctrl+a, cmd+/), read from the layout the person chose (TISCopyCurrentKeyboardLayoutInputSource) with
// UCKeyTranslate; input.MacLayout decides from what each key types. macOS wants the text input sources read on the
// main thread; the layout's data is copied there and translated after.
package mac

import (
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/input"
	"sleutel/client/internal/macos"
)

var (
	layoutOnce sync.Once
	layoutErr  error

	tisCopyCurrentKeyboardLayoutInputSource func() macos.Ref
	tisCopyCurrentASCIICapableLayout        func() macos.Ref
	tisGetInputSourceProperty               func(src, key macos.Ref) macos.Ref
	lmGetKbdType                            func() uint8
	ucKeyTranslate                          func(layout unsafe.Pointer, code, action uint16, mods, kbd, options uint32, dead *uint32, max uintptr, n *uintptr, out *uint16) int32
	kTISPropertyUnicodeKeyLayoutData        macos.Ref
)

func loadLayout() error {
	layoutOnce.Do(func() {
		hi, err := macos.Framework("/System/Library/Frameworks/Carbon.framework/Frameworks/HIToolbox.framework/HIToolbox")
		if err != nil {
			layoutErr = err
			return
		}
		cs, err := macos.Framework("/System/Library/Frameworks/CoreServices.framework/CoreServices")
		if err != nil {
			layoutErr = err
			return
		}
		for _, f := range []struct {
			lib  uintptr
			name string
			fn   any
		}{
			{hi, "TISCopyCurrentKeyboardLayoutInputSource", &tisCopyCurrentKeyboardLayoutInputSource},
			{hi, "TISCopyCurrentASCIICapableKeyboardLayoutInputSource", &tisCopyCurrentASCIICapableLayout},
			{hi, "TISGetInputSourceProperty", &tisGetInputSourceProperty},
			{cs, "UCKeyTranslate", &ucKeyTranslate},
		} {
			if macos.Symbol(f.lib, f.name) == 0 {
				layoutErr = &missingFunc{f.name}
				return
			}
			purego.RegisterLibFunc(f.fn, f.lib, f.name)
		}
		if macos.Symbol(hi, "LMGetKbdType") != 0 {
			purego.RegisterLibFunc(&lmGetKbdType, hi, "LMGetKbdType")
		}
		kTISPropertyUnicodeKeyLayoutData, layoutErr = macos.Constant(hi, "kTISPropertyUnicodeKeyLayoutData")
	})
	return layoutErr
}

// layoutData copies the 'uchr' data of the keyboard's layout now, and the keyboard's type; on the main thread.
func layoutData() ([]byte, uint32) {
	var data []byte
	var kbd uint32
	Sync(func() {
		for _, src := range []func() macos.Ref{tisCopyCurrentKeyboardLayoutInputSource, tisCopyCurrentASCIICapableLayout} {
			s := src()
			if s == 0 {
				continue
			}
			d := tisGetInputSourceProperty(s, kTISPropertyUnicodeKeyLayoutData) // owned by the source: not released
			data = macos.Bytes(d)
			macos.Release(s)
			if len(data) > 0 {
				break
			}
		}
		if lmGetKbdType != nil {
			kbd = uint32(lmGetKbdType())
		}
	})
	return data, kbd
}

// The modifier state UCKeyTranslate takes: Carbon's modifiers shifted down by 8 (shiftKey, optionKey).
func carbonMods(flags uint64) uint32 {
	var m uint32
	if flags&0x00020000 != 0 {
		m |= 0x02
	}
	if flags&0x00080000 != 0 {
		m |= 0x08
	}
	return m
}

// Layout is which key types each character on the keyboard's layout now; empty where it cannot be read (a character's
// key action then fails, and the text can still be typed).
func Layout() map[rune]input.MacVKey {
	if loadLayout() != nil {
		return map[rune]input.MacVKey{}
	}
	data, kbd := layoutData()
	if len(data) == 0 {
		return map[rune]input.MacVKey{}
	}
	return input.MacLayout(func(code uint16, mods uint64) string {
		var dead uint32
		var n uintptr
		buf := make([]uint16, 4)
		if ucKeyTranslate(unsafe.Pointer(&data[0]), code, 0, carbonMods(mods), kbd, 0, &dead, uintptr(len(buf)), &n, &buf[0]) != 0 || dead != 0 || n == 0 {
			return ""
		}
		return string(utf16Runes(buf[:n]))
	})
}

// utf16Runes reads UTF-16 units as runes.
func utf16Runes(u []uint16) []rune {
	var out []rune
	for i := 0; i < len(u); i++ {
		r := rune(u[i])
		if r >= 0xd800 && r < 0xdc00 && i+1 < len(u) && u[i+1] >= 0xdc00 && u[i+1] < 0xe000 {
			r = (r-0xd800)<<10 + (rune(u[i+1]) - 0xdc00) + 0x10000
			i++
		}
		out = append(out, r)
	}
	return out
}
