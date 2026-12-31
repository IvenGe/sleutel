//go:build linux

// The mouse and keyboard of an X server (DESIGN device-control §6.2): XTEST's FakeInput, as any program of the
// person's can send it; keysyms are found on the keyboard map (GetKeyboardMapping), and a character the map lacks is
// put on a key that makes nothing, for the moment of its typing, and taken off again, as xdotool does. No program is
// started to do any of it: the client asks the X server itself. What it holds down, it lets go of again, also when a
// step ends half way.
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"os"
	"sync"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"
)

// How long a key that was put on the map waits before it is pressed, and after the last of them before the map is put
// back: an app reads the map anew when the server says it changed, and reads it again for the key that follows; one
// that reads it after the map is back would see no character.
const (
	remapSettle = 40 * time.Millisecond
	remapLinger = 150 * time.Millisecond
	dragSteps   = 12
	// typePause is the time between two characters: an app gets them in order, but some drop keys that come faster
	// than a hand types.
	typePause = 2 * time.Millisecond
)

// X11 is the mouse and keyboard of the X server of DISPLAY, on a connection of their own.
type X11 struct {
	c    *xgb.Conn
	root xproto.Window
	min  xproto.Keycode
	max  xproto.Keycode
	w, h int

	mu      sync.Mutex // one action at a time
	held    sync.Mutex // keys and buttons held, for Release
	keys    map[xproto.Keycode]bool
	buttons map[Button]bool
}

// OpenX11 connects to the X server of DISPLAY and its XTEST extension.
func OpenX11() (*X11, error) {
	if os.Getenv("DISPLAY") == "" {
		return nil, errors.New("no X display")
	}
	c, err := xgb.NewConn()
	if err != nil {
		return nil, err
	}
	if err := xtest.Init(c); err != nil {
		c.Close()
		return nil, fmt.Errorf("this X server has no XTEST extension, so the client cannot use the mouse and keyboard: %v", err)
	}
	if _, err := xtest.GetVersion(c, 2, 2).Reply(); err != nil {
		c.Close()
		return nil, err
	}
	setup := xproto.Setup(c)
	s := setup.DefaultScreen(c)
	return &X11{c: c, root: s.Root, min: setup.MinKeycode, max: setup.MaxKeycode, w: int(s.WidthInPixels), h: int(s.HeightInPixels),
		keys: map[xproto.Keycode]bool{}, buttons: map[Button]bool{}}, nil
}

func (x *X11) Close() {
	x.Release()
	x.c.Close()
}

// sync waits until the server has done every request so far.
func (x *X11) sync() error {
	_, err := xproto.GetInputFocus(x.c).Reply()
	return err
}

func (x *X11) keymap() (Keymap, error) {
	n := int(x.max) - int(x.min) + 1
	r, err := xproto.GetKeyboardMapping(x.c, x.min, byte(n)).Reply()
	if err != nil {
		return Keymap{}, err
	}
	syms := make([]uint32, len(r.Keysyms))
	for i, s := range r.Keysyms {
		syms[i] = uint32(s)
	}
	return Keymap{Min: uint8(x.min), Per: int(r.KeysymsPerKeycode), Syms: syms}, nil
}

func (x *X11) key(code xproto.Keycode, down bool) {
	typ := byte(xproto.KeyRelease)
	if down {
		typ = xproto.KeyPress
	}
	x.held.Lock()
	if down {
		x.keys[code] = true
	} else {
		delete(x.keys, code)
	}
	x.held.Unlock()
	xtest.FakeInput(x.c, typ, byte(code), 0, x.root, 0, 0, 0)
}

func (x *X11) button(b Button, down bool) {
	typ := byte(xproto.ButtonRelease)
	if down {
		typ = xproto.ButtonPress
	}
	x.held.Lock()
	if down {
		x.buttons[b] = true
	} else {
		delete(x.buttons, b)
	}
	x.held.Unlock()
	xtest.FakeInput(x.c, typ, byte(b), 0, x.root, 0, 0, 0)
}

func (x *X11) move(p image.Point) {
	xtest.FakeInput(x.c, xproto.MotionNotify, 0, 0, x.root, int16(p.X), int16(p.Y), 0)
}

func (x *X11) inside(p image.Point) error {
	if !p.In(image.Rect(0, 0, x.w, x.h)) {
		return fmt.Errorf("%d, %d is outside the screen", p.X, p.Y)
	}
	return nil
}

// Move puts the pointer at a point of the screen.
func (x *X11) Move(p image.Point) error {
	if err := x.inside(p); err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	x.move(p)
	return x.sync()
}

// press finds the keys of keysyms on the map; those it lacks are put on spare keys for the moment (put back by the
// function it gives). A keysym that needs Shift says so.
type found struct {
	code  xproto.Keycode
	shift bool
}

func (x *X11) find(syms []uint32) (map[uint32]found, func(), error) {
	m, err := x.keymap()
	if err != nil {
		return nil, nil, err
	}
	out := map[uint32]found{}
	var missing []uint32
	for _, s := range syms {
		if _, ok := out[s]; ok {
			continue
		}
		if code, shift, ok := m.Find(s); ok {
			out[s] = found{xproto.Keycode(code), shift}
		} else if !contains(missing, s) {
			missing = append(missing, s)
		}
	}
	if len(missing) == 0 {
		return out, func() {}, nil
	}
	spare := m.Spare(len(missing))
	if len(spare) < len(missing) {
		return nil, nil, errors.New("the keyboard map has no free key to type a character it lacks")
	}
	put := func(code uint8, sym uint32) {
		syms := make([]xproto.Keysym, m.Per)
		for i := range syms {
			if i < 2 {
				syms[i] = xproto.Keysym(sym)
			}
		}
		xproto.ChangeKeyboardMapping(x.c, 1, xproto.Keycode(code), byte(m.Per), syms)
	}
	for i, s := range missing {
		put(spare[i], s)
		out[s] = found{xproto.Keycode(spare[i]), false}
	}
	x.sync()
	time.Sleep(remapSettle)
	back := func() {
		x.sync()
		time.Sleep(remapLinger)
		for i := range missing {
			put(spare[i], 0)
		}
		x.sync()
	}
	return out, back, nil
}

func contains(list []uint32, s uint32) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// hold presses modifiers in order and gives what lets them go in the other order.
func (x *X11) hold(mods []uint32, keys map[uint32]found) func() {
	var down []xproto.Keycode
	for _, s := range mods {
		k := keys[s]
		x.key(k.code, true)
		down = append(down, k.code)
	}
	return func() {
		for i := len(down) - 1; i >= 0; i-- {
			x.key(down[i], false)
		}
	}
}

func withShift(syms []uint32) []uint32 { return append(append([]uint32{}, syms...), SymShift) }

// Click clicks a button at the pointer once, twice or three times, with modifiers held.
func (x *X11) Click(b Button, times int, mods []uint32) error {
	if b < Left || b > Right || times < 1 || times > 3 {
		return errors.New("no such click")
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	keys, back, err := x.find(mods)
	if err != nil {
		return err
	}
	defer back()
	let := x.hold(mods, keys)
	for i := 0; i < times; i++ {
		x.button(b, true)
		x.button(b, false)
	}
	let()
	return x.sync()
}

// Drag presses the left button at one point, moves to the other in steps, and lets go there.
func (x *X11) Drag(from, to image.Point, mods []uint32) error {
	if err := x.inside(from); err != nil {
		return err
	}
	if err := x.inside(to); err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	keys, back, err := x.find(mods)
	if err != nil {
		return err
	}
	defer back()
	x.move(from)
	x.sync()
	let := x.hold(mods, keys)
	x.button(Left, true)
	x.sync()
	for i := 1; i <= dragSteps; i++ {
		x.move(from.Add(to.Sub(from).Mul(i).Div(dragSteps)))
		x.sync()
		time.Sleep(5 * time.Millisecond)
	}
	x.button(Left, false)
	let()
	return x.sync()
}

// Scroll turns the wheel at the pointer, amount clicks of it, with modifiers held.
func (x *X11) Scroll(dir string, amount int, mods []uint32) error {
	w, ok := WheelOf(dir)
	if !ok || amount < 1 || amount > 20 {
		return errors.New("no such scroll")
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	keys, back, err := x.find(mods)
	if err != nil {
		return err
	}
	defer back()
	let := x.hold(mods, keys)
	for i := 0; i < amount; i++ {
		x.button(Button(w), true)
		x.button(Button(w), false)
	}
	let()
	return x.sync()
}

// Type types a text into what has the keyboard, character by character; it stops when ctx ends.
func (x *X11) Type(ctx context.Context, text string) error {
	syms, err := Syms(text)
	if err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	keys, back, err := x.find(withShift(syms))
	if err != nil {
		return err
	}
	defer back()
	shift := keys[SymShift].code
	for i, s := range syms {
		if err := ctx.Err(); err != nil {
			return err
		}
		k := keys[s]
		if k.shift {
			x.key(shift, true)
		}
		x.key(k.code, true)
		x.key(k.code, false)
		if k.shift {
			x.key(shift, false)
		}
		if i%16 == 15 {
			x.sync()
		}
		time.Sleep(typePause)
	}
	return x.sync()
}

// Keys presses keys together, each list in turn, repeat times over; it stops when ctx ends.
func (x *X11) Keys(ctx context.Context, groups [][]uint32, repeat int) error {
	if repeat < 1 || repeat > 100 {
		return errors.New("a key can be repeated at most 100 times in one action")
	}
	var all []uint32
	for _, g := range groups {
		all = append(all, g...)
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	keys, back, err := x.find(withShift(all))
	if err != nil {
		return err
	}
	defer back()
	for r := 0; r < repeat; r++ {
		for _, g := range groups {
			if err := ctx.Err(); err != nil {
				return err
			}
			// A key that needs Shift (a capital, !) gets it, unless Shift is held already.
			var down []xproto.Keycode
			shifted := contains(g, SymShift) || contains(g, 0xffe2)
			for _, s := range g {
				k := keys[s]
				if k.shift && !shifted {
					x.key(keys[SymShift].code, true)
					down = append(down, keys[SymShift].code)
					shifted = true
				}
				x.key(k.code, true)
				down = append(down, k.code)
			}
			for i := len(down) - 1; i >= 0; i-- {
				x.key(down[i], false)
			}
			x.sync()
			time.Sleep(typePause)
		}
	}
	return x.sync()
}

// Pointer is where the pointer is on the screen.
func (x *X11) Pointer() (image.Point, error) {
	r, err := xproto.QueryPointer(x.c, x.root).Reply()
	if err != nil {
		return image.Point{}, err
	}
	return image.Pt(int(r.RootX), int(r.RootY)), nil
}

// Release lets go of every key and button this device holds down.
func (x *X11) Release() {
	x.held.Lock()
	keys, buttons := x.keys, x.buttons
	x.keys, x.buttons = map[xproto.Keycode]bool{}, map[Button]bool{}
	x.held.Unlock()
	for b := range buttons {
		xtest.FakeInput(x.c, xproto.ButtonRelease, byte(b), 0, x.root, 0, 0, 0)
	}
	for k := range keys {
		xtest.FakeInput(x.c, xproto.KeyRelease, byte(k), 0, x.root, 0, 0, 0)
	}
	x.sync()
}
