// Command xtest sends input to the X server of DISPLAY the way any program can, for test/client/linux-commands.test.js:
// through XTEST, and with SendEvent. It is a tool of the tests and is never released.
//
//	xtest click <x> <y>               move the pointer there and click, through XTEST
//	xtest sendclick <window> <x> <y>  a press and a release sent straight to a window with SendEvent
//	xtest keys <keysym>...            press the keys together and let them go (hex keysyms, e.g. ffe3 ffe9 ffe1 ff1b)
//	xtest window <x> <y> <w> <h> <rrggbb> [<instance> <class> [listen]]
//	                                  a window of one colour, there until the program ends (WM_CLASS when named);
//	                                  with listen it takes the keyboard and prints what it gets, as an app reads it:
//	                                  "click <x> <y> <button>" and "key <keysym in hex>"
//	xtest personkey <keycode>         a key of the X server's own keyboard, as a person's hand presses it: not through
//	                                  the XTEST devices (internal/testx)
package main

import (
	"fmt"
	"os"
	"strconv"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/testx"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "xtest click <x> <y> | sendclick <window> <x> <y> | keys <keysym>... | window <x> <y> <w> <h> <rrggbb> [<instance> <class>]")
		os.Exit(2)
	}
	c, err := xgb.NewConn()
	must(err)
	defer c.Close()
	must(xtest.Init(c))
	setup := xproto.Setup(c)
	root := setup.DefaultScreen(c).Root
	n := func(i int) int {
		v, err := strconv.Atoi(os.Args[i])
		must(err)
		return v
	}
	switch os.Args[1] {
	case "click":
		xtest.FakeInput(c, xproto.MotionNotify, 0, 0, root, int16(n(2)), int16(n(3)), 0)
		xtest.FakeInput(c, xproto.ButtonPress, 1, 0, root, 0, 0, 0)
		xtest.FakeInput(c, xproto.ButtonRelease, 1, 0, root, 0, 0, 0)
	case "sendclick":
		win := xproto.Window(n(2))
		for _, typ := range []byte{xproto.ButtonPress, xproto.ButtonRelease} {
			ev := xproto.ButtonPressEvent{Detail: 1, Root: root, Event: win, RootX: int16(n(3)), RootY: int16(n(4)), EventX: 10, EventY: 10, SameScreen: true}
			b := ev.Bytes()
			b[0] = typ
			xproto.SendEvent(c, false, win, xproto.EventMaskButtonPress|xproto.EventMaskButtonRelease, string(b))
		}
	case "keys":
		count := int(setup.MaxKeycode) - int(setup.MinKeycode) + 1
		r, err := xproto.GetKeyboardMapping(c, setup.MinKeycode, byte(count)).Reply()
		must(err)
		code := map[uint32]byte{}
		for i := 0; i < count; i++ {
			sym := uint32(r.Keysyms[i*int(r.KeysymsPerKeycode)])
			if _, ok := code[sym]; !ok {
				code[sym] = byte(int(setup.MinKeycode) + i)
			}
		}
		var keys []byte
		for _, a := range os.Args[2:] {
			sym, err := strconv.ParseUint(a, 16, 32)
			must(err)
			keys = append(keys, code[uint32(sym)])
		}
		for _, k := range keys {
			xtest.FakeInput(c, xproto.KeyPress, k, 0, root, 0, 0, 0)
		}
		for i := len(keys) - 1; i >= 0; i-- {
			xtest.FakeInput(c, xproto.KeyRelease, keys[i], 0, root, 0, 0, 0)
		}
	case "personkey":
		h, err := testx.Open(c)
		must(err)
		must(h.Key(byte(n(2))))
	case "window":
		w, err := xproto.NewWindowId(c)
		must(err)
		rgb, err := strconv.ParseUint(os.Args[6], 16, 32)
		must(err)
		s := setup.DefaultScreen(c)
		must(xproto.CreateWindowChecked(c, s.RootDepth, w, root, int16(n(2)), int16(n(3)), uint16(n(4)), uint16(n(5)), 0,
			xproto.WindowClassInputOutput, s.RootVisual, xproto.CwBackPixel, []uint32{uint32(rgb)}).Check())
		if len(os.Args) > 8 {
			class := os.Args[7] + "\x00" + os.Args[8] + "\x00"
			xproto.ChangeProperty(c, xproto.PropModeReplace, w, xproto.AtomWmClass, xproto.AtomString, 8, uint32(len(class)), []byte(class))
		}
		listen := len(os.Args) > 9 && os.Args[9] == "listen"
		if listen {
			xproto.ChangeWindowAttributes(c, w, xproto.CwEventMask, []uint32{xproto.EventMaskButtonPress | xproto.EventMaskKeyPress})
		}
		xproto.MapWindow(c, w)
		xproto.ConfigureWindow(c, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
		xproto.GetInputFocus(c).Reply()
		if listen {
			xproto.SetInputFocus(c, xproto.InputFocusPointerRoot, w, xproto.TimeCurrentTime)
			xproto.GetInputFocus(c).Reply()
		}
		fmt.Println("shown")
		if !listen {
			select {} // until the test ends it
		}
		// The keyboard map as it is when a key comes, read again when the server says it changed.
		count := int(setup.MaxKeycode) - int(setup.MinKeycode) + 1
		keymap := func() *xproto.GetKeyboardMappingReply {
			r, err := xproto.GetKeyboardMapping(c, setup.MinKeycode, byte(count)).Reply()
			must(err)
			return r
		}
		m := keymap()
		for {
			ev, err := c.WaitForEvent()
			if ev == nil && err == nil {
				return
			}
			switch e := ev.(type) {
			case xproto.MappingNotifyEvent:
				m = keymap()
			case xproto.ButtonPressEvent:
				fmt.Printf("click %d %d %d\n", e.RootX, e.RootY, e.Detail)
			case xproto.KeyPressEvent:
				per := int(m.KeysymsPerKeycode)
				i := (int(e.Detail) - int(setup.MinKeycode)) * per
				sym := m.Keysyms[i]
				if e.State&xproto.ModMaskShift != 0 && per > 1 && m.Keysyms[i+1] != 0 {
					sym = m.Keysyms[i+1]
				}
				fmt.Printf("key %x\n", uint32(sym))
			}
		}
	default:
		fmt.Fprintln(os.Stderr, "unknown:", os.Args[1])
		os.Exit(2)
	}
	c.Sync()
}

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
