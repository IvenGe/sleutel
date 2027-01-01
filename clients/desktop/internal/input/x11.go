//go:build linux

// The mouse and keyboard of an X server (DESIGN device-control §6.2): XTEST's FakeInput, as any program of the
// person's can send it; keysyms are found on the keyboard map (GetKeyboardMapping) in the layout the person is in (the
// XKB group), and a character the map lacks is put on a key that makes nothing, for the moment of its typing, and taken
// off again, as xdotool does; a text with more such characters than the map has free keys is typed in parts. Each key
// goes only where the step was decided for: the server is held while the client sees that the keyboard is still there
// and sends the key. No program is started to do any of it: the client asks the X server itself. What it holds down, it
// lets go of again, also when a step ends half way.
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
	"github.com/jezek/xgb/randr"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/xconn"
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
	xkb  byte // the major opcode of XKEYBOARD, 0 where the server has none
	root xproto.Window
	min  xproto.Keycode
	max  xproto.Keycode
	w, h int // the size when the connection was made, for a moment the server does not say it

	mu      sync.Mutex // one action at a time
	held    sync.Mutex // keys and buttons held, for Release
	keys    map[xproto.Keycode]bool
	buttons map[Button]bool
	capsOff bool           // a type step turned the person's Caps Lock off, and it is not back on yet
	capsKey xproto.Keycode // the key it turned it off with, where the server has no XKB (0: with XKB, no key)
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
	go xconn.Drain(c) // events this connection never asked for still come, and unread they stop its replies
	setup := xproto.Setup(c)
	s := setup.DefaultScreen(c)
	return &X11{c: c, xkb: useXKB(c), root: s.Root, min: setup.MinKeycode, max: setup.MaxKeycode, w: int(s.WidthInPixels), h: int(s.HeightInPixels),
		keys: map[xproto.Keycode]bool{}, buttons: map[Button]bool{}}, nil
}

// useXKB turns on XKEYBOARD for the connection (XkbUseExtension 1.0, a request of eight bytes: xgb has no package of
// it), so that the client can ask which layout the person is in; it gives the extension's opcode, 0 without it.
func useXKB(c *xgb.Conn) byte {
	q, err := xproto.QueryExtension(c, uint16(len("XKEYBOARD")), "XKEYBOARD").Reply()
	if err != nil || !q.Present {
		return 0
	}
	ck := c.NewCookie(true, true)
	c.NewRequest([]byte{q.MajorOpcode, 0, 2, 0, 1, 0, 0, 0}, ck)
	if r, err := ck.Reply(); err != nil || len(r) < 2 || r[1] != 1 {
		return 0
	}
	return q.MajorOpcode
}

// group is the XKB group the core keyboard is in now (XkbGetState: byte 12 of the reply): the layout the person chose
// of the ones they have, 0 for the first.
func (x *X11) group() int {
	if x.xkb == 0 {
		return 0
	}
	ck := x.c.NewCookie(true, true)
	x.c.NewRequest([]byte{x.xkb, 4, 2, 0, 0x00, 0x01, 0, 0}, ck) // XkbGetState of XkbUseCoreKbd (0x100)
	r, err := ck.Reply()
	if err != nil || len(r) < 13 {
		return 0
	}
	return int(r[12] & 3)
}

func (x *X11) Close() {
	x.Release()
	x.c.Close()
}

// ReadXDesk asks the X server of DISPLAY, on a connection of its own for the moment, what a Wayland desktop's XWayland
// says of it: its screens (RandR's monitors), the keyboard map with the layout the person is in (the XKB group), and
// whether Caps Lock is on. XWayland mirrors the desktop's keymap; the Wayland mouse and keyboard read it at each
// session and each type step (TypeSyms, PlaceOn).
func ReadXDesk() (XDesk, error) {
	if os.Getenv("DISPLAY") == "" {
		return XDesk{}, errors.New("no X display")
	}
	c, err := xgb.NewConn()
	if err != nil {
		return XDesk{}, err
	}
	defer c.Close()
	setup := xproto.Setup(c)
	root := setup.DefaultScreen(c).Root
	x := &X11{c: c, xkb: useXKB(c), root: root, min: setup.MinKeycode, max: setup.MaxKeycode}
	m, err := x.keymap()
	if err != nil {
		return XDesk{}, err
	}
	d := XDesk{Map: m, Caps: x.capsLock()}
	// RANDR without xgb's shared tables (xconn.Extension): its replies are all this asks for.
	if xconn.Extension(c, "RANDR") {
		if _, err := randr.QueryVersion(c, 1, 5).Reply(); err == nil {
			if r, err := randr.GetMonitors(c, root, true).Reply(); err == nil {
				d.Screens = len(r.Monitors)
			}
		}
	}
	return d, nil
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
	return Keymap{Min: uint8(x.min), Per: int(r.KeysymsPerKeycode), Syms: syms, Group: x.group()}, nil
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

// inside says whether a point is on the screen as it is now: a monitor plugged in or out, or another resolution, changes
// the root window while the client runs.
func (x *X11) inside(p image.Point) error {
	w, h := x.w, x.h
	if g, err := xproto.GetGeometry(x.c, xproto.Drawable(x.root)).Reply(); err == nil {
		w, h = int(g.Width), int(g.Height)
	}
	if !p.In(image.Rect(0, 0, w, h)) {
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

// toWindow sends the events of one key, or of one group of keys pressed together, while the server is held: first it
// sees on this same connection that keys still go to the top-level window into (0: nowhere), so that no other
// program's request (a terminal that opens and takes the keyboard, a window manager that moves it) comes between that
// and the key. A check without holding the server lets a key through now and then.
func (x *X11) toWindow(into uint32, send func()) error {
	xproto.GrabServer(x.c)
	defer xproto.UngrabServer(x.c)
	w, err := xconn.Focus(x.c, x.root)
	if err != nil {
		return err
	}
	if uint32(w) != into {
		return ErrFocusMoved
	}
	send()
	return nil
}

// capsLock says whether the person left Caps Lock on: an app then turns the case of every letter it gets.
func (x *X11) capsLock() bool {
	q, err := xproto.QueryPointer(x.c, x.root).Reply()
	return err == nil && q.Mask&xproto.ModMaskLock != 0
}

// symCapsLock is the keysym of the Caps Lock key.
const symCapsLock uint32 = 0xffe5

// clearCapsLock turns the person's Caps Lock off for the text a type step types, as xdotool's --clearmodifiers does:
// with it on, an app turns the case of every letter it gets, also of a letter on a key put on the map for the moment
// and of letters past Latin-1, which Shift the other way round does not put right. It does so while the server is held
// for the first key. Where the server has XKB it unlocks Caps Lock without a key (lockCaps): a Caps Lock key that the
// person's map gives another meaning first (one that switches the layout, grp:caps_toggle, has Caps_Lock only with
// Shift) would do that instead. Else it presses and lets go of the Caps Lock key of the map (code; 0 where the map has
// none). It says whether Caps Lock is on still (no XKB and no such key, or the key did not turn it).
func (x *X11) clearCapsLock(code xproto.Keycode) bool {
	if !x.capsLock() {
		return false
	}
	switch {
	case x.lockCaps(false):
		code = 0
	case code == 0:
		return true
	default:
		x.key(code, true)
		x.key(code, false)
	}
	x.held.Lock()
	x.capsOff, x.capsKey = true, code
	x.held.Unlock()
	return x.capsLock()
}

// restoreCapsLock puts Caps Lock back on, as the person left it, once a type step that turned it off ends or is let go
// of (Release), whichever comes first; also when another window took the keyboard meanwhile, as the person's Caps Lock
// is theirs. Where the server has XKB it locks Caps Lock again without a key (lockCaps): the window that has the
// keyboard gets none (a virtual machine's or a remote desktop's window would pass it on), and nothing holds or lets go
// of the server, which Release, on another goroutine, would do in the middle of a type step's hold. Else the server is
// held, and the key is pressed only while Caps Lock is off, so that it is never turned twice.
func (x *X11) restoreCapsLock() {
	x.held.Lock()
	off, code := x.capsOff, x.capsKey
	x.capsOff, x.capsKey = false, 0
	x.held.Unlock()
	if !off {
		return
	}
	if x.lockCaps(true) {
		x.sync()
		return
	}
	xproto.GrabServer(x.c)
	if !x.capsLock() {
		x.key(code, true)
		x.key(code, false)
	}
	xproto.UngrabServer(x.c)
	x.sync()
}

// lockCaps locks Caps Lock on the core keyboard, or unlocks it, as its key does, but without a key event to any window
// (XkbLatchLockState of XkbUseCoreKbd, a request of sixteen bytes: affect the Lock modifier, lock it or not; no latch,
// no group). False where the server has no XKB.
func (x *X11) lockCaps(on bool) bool {
	if x.xkb == 0 {
		return false
	}
	lock, to := byte(xproto.ModMaskLock), byte(0)
	if on {
		to = lock
	}
	x.c.NewRequest([]byte{x.xkb, 5, 4, 0, 0x00, 0x01, lock, to, 0, 0, 0, 0, 0, 0, 0, 0}, x.c.NewCookie(false, false))
	return true
}

// errNoFreeKey: not even one character the map lacks can be put on it.
var errNoFreeKey = errors.New("the keyboard map has no free key to type a character it lacks")

// part is how many keysyms, from the first, one keyboard map can type: those it has, and as many it lacks as it has
// free keys for (Shift among them, when it lacks that too).
func (x *X11) part(syms []uint32) (int, error) {
	m, err := x.keymap()
	if err != nil {
		return 0, err
	}
	free := len(m.Spare(256))
	var missing []uint32
	if _, _, ok := m.Find(SymShift); !ok {
		missing = append(missing, SymShift)
	}
	for i, s := range syms {
		if _, _, ok := m.Find(s); ok || contains(missing, s) {
			continue
		}
		if len(missing) >= free {
			if i == 0 {
				return 0, errNoFreeKey
			}
			return i, nil
		}
		missing = append(missing, s)
	}
	return len(syms), nil
}

// capsState is what a type step did with Caps Lock: the key that turns it, whether the step looked yet (at its first
// key, with the server held) and whether it is on still.
type capsState struct {
	code    xproto.Keycode
	checked bool
	on      bool
}

// Type types a text, character by character, into the top-level window into, which has the keyboard; it stops with
// ErrFocusMoved as soon as another window has it, and when ctx ends. A text whose characters the keyboard map lacks
// more of than it has free keys for (a sentence in another script) is typed in parts, the map put back after each.
// Caps Lock is off while it types, and as the person left it after.
func (x *X11) Type(ctx context.Context, text string, into uint32) error {
	syms, err := Syms(text)
	if err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	m, err := x.keymap()
	if err != nil {
		return err
	}
	lock := &capsState{}
	if code, _, ok := m.Find(symCapsLock); ok {
		lock.code = xproto.Keycode(code)
	}
	defer x.restoreCapsLock()
	for len(syms) > 0 {
		n, err := x.part(syms)
		if err != nil {
			return err
		}
		if err := x.typeSyms(ctx, syms[:n], into, lock); err != nil {
			return err
		}
		syms = syms[n:]
	}
	return x.sync()
}

// typeSyms types keysyms one keyboard map can type, with the keys it lacks put on it for the moment.
func (x *X11) typeSyms(ctx context.Context, syms []uint32, into uint32, lock *capsState) error {
	keys, back, err := x.find(withShift(syms))
	if err != nil {
		return err
	}
	defer back()
	shift := keys[SymShift].code
	for _, s := range syms {
		if err := ctx.Err(); err != nil {
			return err
		}
		k := keys[s]
		if err := x.toWindow(into, func() {
			if !lock.checked {
				lock.checked, lock.on = true, x.clearCapsLock(lock.code)
			}
			// Caps Lock on still (the map has no key for it): an app turns the case of a letter, so the letter is
			// typed with Shift the other way round, which reads right for the letters of the map.
			if lock.on && (lowerOf(s) != 0 || upperOf(s) != 0) {
				k.shift = !k.shift
			}
			if k.shift {
				x.key(shift, true)
			}
			x.key(k.code, true)
			x.key(k.code, false)
			if k.shift {
				x.key(shift, false)
			}
		}); err != nil {
			return err
		}
		time.Sleep(typePause)
	}
	return nil
}

// Keys presses keys together, each list in turn, repeat times over, into the top-level window into, which has the
// keyboard; it stops with ErrFocusMoved as soon as another window has it, and when ctx ends.
func (x *X11) Keys(ctx context.Context, groups [][]uint32, repeat int, into uint32) error {
	if repeat < 1 || len(groups)*repeat > maxPresses {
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
			if err := x.toWindow(into, func() {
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
			}); err != nil {
				return err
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

// Release lets go of every key and button this device holds down, and puts Caps Lock back on when a type step turned
// it off.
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
	x.restoreCapsLock()
}
