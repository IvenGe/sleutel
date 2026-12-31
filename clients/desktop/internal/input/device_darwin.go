//go:build darwin

// The mouse and keyboard of a Mac (DESIGN device-control §6.4): CGEventCreateMouseEvent, CGEventCreateKeyboardEvent
// (with CGEventKeyboardSetUnicodeString for typed text) and CGEventCreateScrollWheelEvent2, posted to the HID event tap
// as any program the person allowed under Accessibility can, with the events macevents.go makes. Points of the space
// are Quartz's points (screen.MacQuartz). Each character and each key goes only to the window the step was decided
// for: the window that has the keyboard is checked before each. What it holds down, it lets go of again, also when a
// step ends half way. No program is started for any of it.
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"sync"
	"time"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/macos"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/show"
)

var (
	macOnce sync.Once
	macErr  error

	cgEventCreate                   func(src uintptr) macos.Ref
	cgEventGetLocation              func(ev macos.Ref) cgPoint
	cgEventCreateMouseEvent         func(src uintptr, typ uint32, at cgPoint, button uint32) macos.Ref
	cgEventCreateKeyboardEvent      func(src uintptr, code uint16, down bool) macos.Ref
	cgEventKeyboardSetUnicodeString func(ev macos.Ref, n uintptr, text *uint16)
	cgEventCreateScrollWheelEvent2  func(src uintptr, units uint32, count uint32, w1, w2, w3 int32) macos.Ref
	cgEventSetFlags                 func(ev macos.Ref, flags uint64)
	cgEventSetIntegerValueField     func(ev macos.Ref, field uint32, v int64)
	cgEventPost                     func(tap uint32, ev macos.Ref)
)

// cgPoint is a CGPoint: Quartz's global points.
type cgPoint struct{ X, Y float64 }

const (
	cgHIDEventTap          = 0
	cgScrollEventUnitLine  = 1
	cgMouseEventClickState = 1 // kCGMouseEventClickState
	cgLeftDown, cgLeftUp   = 1, 2
)

func loadMac() error {
	macOnce.Do(func() {
		if macErr = macos.Load(); macErr != nil {
			return
		}
		cg, err := macos.Framework("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
		if err != nil {
			macErr = err
			return
		}
		for name, f := range map[string]any{
			"CGEventCreate": &cgEventCreate, "CGEventGetLocation": &cgEventGetLocation,
			"CGEventCreateMouseEvent": &cgEventCreateMouseEvent, "CGEventCreateKeyboardEvent": &cgEventCreateKeyboardEvent,
			"CGEventKeyboardSetUnicodeString": &cgEventKeyboardSetUnicodeString, "CGEventCreateScrollWheelEvent2": &cgEventCreateScrollWheelEvent2,
			"CGEventSetFlags": &cgEventSetFlags, "CGEventSetIntegerValueField": &cgEventSetIntegerValueField, "CGEventPost": &cgEventPost,
		} {
			if macos.Symbol(cg, name) == 0 {
				macErr = errors.New(name + " is not in this macOS")
				return
			}
			purego.RegisterLibFunc(f, cg, name)
		}
	})
	return macErr
}

// How long a Mac's apps get between two characters, and how many moves a drag makes on its way.
const (
	macTypePause = 3 * time.Millisecond
	macDragSteps = 12
)

// Mac is the mouse and keyboard of this Mac.
type Mac struct {
	displays  func() ([]screen.MacDisplay, error)
	focus     func() (uint32, error)
	layout    func() map[rune]MacVKey
	permitted func() string

	mu       sync.Mutex
	pending  []MacKeyEvent // what was sent since the last time nothing was held, for Release
	dragging bool          // the left button is down for a drag
}

// OpenMac opens the mouse and keyboard of this Mac. displays gives the displays now (screen.MacDisplays); focus the
// window that has the keyboard (the screen's Focus); layout which key types each character on the keyboard's layout now
// (internal/ui/mac reads it on the main thread, where macOS wants it read); permitted what macOS does not let the client
// do with them.
func OpenMac(displays func() ([]screen.MacDisplay, error), focus func() (uint32, error), layout func() map[rune]MacVKey, permitted func() string) (*Mac, error) {
	if err := loadMac(); err != nil {
		return nil, err
	}
	return &Mac{displays: displays, focus: focus, layout: layout, permitted: permitted}, nil
}

// Permitted is what macOS does not let the client do with the mouse and keyboard (Accessibility, and Screen Recording
// to see whose windows they are).
func (m *Mac) Permitted() string {
	if m.permitted == nil {
		return ""
	}
	return m.permitted()
}

// post makes one event the last thing before it, and lets it go.
func post(ev macos.Ref) {
	if ev == 0 {
		return
	}
	cgEventPost(cgHIDEventTap, ev)
	macos.Release(ev)
}

// sendKeys posts keyboard events in their order.
func (m *Mac) sendKeys(evs []MacKeyEvent) error {
	for _, e := range evs {
		ev := cgEventCreateKeyboardEvent(0, e.Code, e.Down)
		if ev == 0 {
			return errors.New("macOS made no keyboard event")
		}
		if len(e.Text) > 0 {
			cgEventKeyboardSetUnicodeString(ev, uintptr(len(e.Text)), &e.Text[0])
		}
		cgEventSetFlags(ev, e.Flags)
		post(ev)
		m.pending = append(m.pending, e)
	}
	if len(MacHeldBy(m.pending)) == 0 {
		m.pending = nil
	}
	return nil
}

// here is where the pointer is now, in Quartz's points.
func here() cgPoint {
	ev := cgEventCreate(0)
	if ev == 0 {
		return cgPoint{}
	}
	defer macos.Release(ev)
	return cgEventGetLocation(ev)
}

// quartz is the point of the space p is, on a display.
func (m *Mac) quartz(p image.Point) (cgPoint, error) {
	ds, err := m.displays()
	if err != nil {
		return cgPoint{}, err
	}
	x, y, _, ok := screen.MacQuartz(p, ds)
	if !ok {
		return cgPoint{}, fmt.Errorf("%d, %d is on no display of this Mac", p.X, p.Y)
	}
	return cgPoint{x, y}, nil
}

// mouse posts one mouse event at a point with the modifiers' flags.
func mouse(typ uint32, at cgPoint, button uint32, count int64, flags uint64) {
	ev := cgEventCreateMouseEvent(0, typ, at, button)
	if ev == 0 {
		return
	}
	if count > 0 {
		cgEventSetIntegerValueField(ev, cgMouseEventClickState, count)
	}
	cgEventSetFlags(ev, flags)
	post(ev)
}

// with presses the keys held during a click, a drag or a scroll around what it does, and lets them go after; inner gets
// their flags.
func (m *Mac) with(mods []uint32, inner func(flags uint64) error) error {
	var keys []MacVKey
	for _, s := range mods {
		k, ok := MacKey(s)
		if !ok || k.Mod == 0 {
			return fmt.Errorf("macOS has no key %s to hold.", keyName(s))
		}
		keys = append(keys, k)
	}
	down := MacChord(keys)[:len(keys)]
	if err := m.sendKeys(down); err != nil {
		return err
	}
	var flags uint64
	if len(down) > 0 {
		flags = down[len(down)-1].Flags
	}
	err := inner(flags)
	if e := m.sendKeys(MacHeldBy(down)); err == nil {
		err = e
	}
	return err
}

// Move puts the pointer at a point of the space.
func (m *Mac) Move(p image.Point) error {
	at, err := m.quartz(p)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	mouse(MacMoveType(m.dragging), at, 0, 0, 0)
	return nil
}

// Click clicks a button where the pointer is once, twice or three times, with modifiers held.
func (m *Mac) Click(b Button, times int, mods []uint32) error {
	evs := MacClicks(b, times)
	if evs == nil || times < 1 || times > 3 {
		return errors.New("no such click")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	at := here()
	return m.with(mods, func(flags uint64) error {
		for _, e := range evs {
			mouse(e.Type, at, e.Button, e.Count, flags)
		}
		return nil
	})
}

// Drag presses the left button at one point, moves to the other in steps, and lets go there.
func (m *Mac) Drag(from, to image.Point, mods []uint32) error {
	start, err := m.quartz(from)
	if err != nil {
		return err
	}
	if _, err := m.quartz(to); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	mouse(MacMoveType(false), start, 0, 0, 0)
	return m.with(mods, func(flags uint64) error {
		mouse(cgLeftDown, start, 0, 1, flags)
		m.dragging = true
		var at cgPoint
		for i := 1; i <= macDragSteps; i++ {
			if at, err = m.quartz(from.Add(to.Sub(from).Mul(i).Div(macDragSteps))); err != nil {
				at = start
			}
			mouse(MacMoveType(true), at, 0, 0, flags)
			time.Sleep(5 * time.Millisecond)
		}
		mouse(cgLeftUp, at, 0, 1, flags)
		m.dragging = false
		return nil
	})
}

// Scroll turns the wheel where the pointer is, amount clicks of it, with modifiers held.
func (m *Mac) Scroll(dir string, amount int, mods []uint32) error {
	v, h, ok := MacWheel(dir)
	if !ok || amount < 1 || amount > 20 {
		return errors.New("no such scroll")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.with(mods, func(flags uint64) error {
		for i := 0; i < amount; i++ {
			ev := cgEventCreateScrollWheelEvent2(0, cgScrollEventUnitLine, 2, v, h, 0)
			if ev == 0 {
				return errors.New("macOS made no scroll event")
			}
			cgEventSetFlags(ev, flags)
			post(ev)
			time.Sleep(macTypePause)
		}
		return nil
	})
}

// toWindow sends one group of key events, after it saw that the window that has the keyboard is still into. macOS
// gives a program no way to hold the others still between the look and the keys, so the look is the last thing before
// them.
func (m *Mac) toWindow(into uint32, evs []MacKeyEvent) error {
	id, err := m.focus()
	if err != nil || id != into {
		return ErrFocusMoved
	}
	return m.sendKeys(evs)
}

// Type types a text into the window into a character at a time; it stops with ErrFocusMoved as soon as another
// window has the keyboard, and when ctx ends.
func (m *Mac) Type(ctx context.Context, text string, into uint32) error {
	groups, err := MacText(text)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, g := range groups {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := m.toWindow(into, g); err != nil {
			return err
		}
		time.Sleep(macTypePause)
	}
	return nil
}

// vkeys finds the key of each keysym: a named key by its code, a character on the layout of the keyboard now.
func (m *Mac) vkeys(syms []uint32) ([]MacVKey, error) {
	var layout map[rune]MacVKey
	var out []MacVKey
	for _, s := range syms {
		k, ok := MacKey(s)
		if !ok {
			return nil, fmt.Errorf("macOS has no key %s.", keyName(s))
		}
		if k.Char != 0 {
			if layout == nil && m.layout != nil {
				layout = m.layout()
			}
			lk, ok := layout[k.Char]
			if !ok {
				return nil, fmt.Errorf("“%s” is on no key of this keyboard; type it instead.", show.Show(string(k.Char)).Text)
			}
			k = lk
		}
		out = append(out, k)
	}
	return out, nil
}

// Keys presses keys together, each list in turn, repeat times over, into the window into; it stops with ErrFocusMoved
// as soon as another window has the keyboard, and when ctx ends.
func (m *Mac) Keys(ctx context.Context, groups [][]uint32, repeat int, into uint32) error {
	if repeat < 1 || len(groups)*repeat > maxPresses {
		return errors.New("a key can be repeated at most 100 times in one action")
	}
	chords := make([][]MacKeyEvent, len(groups))
	for i, g := range groups {
		keys, err := m.vkeys(g)
		if err != nil {
			return err
		}
		chords[i] = MacChord(keys)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for r := 0; r < repeat; r++ {
		for _, c := range chords {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := m.toWindow(into, c); err != nil {
				return err
			}
			time.Sleep(macTypePause)
		}
	}
	return nil
}

// Pointer is where the pointer is, in the space's pixels.
func (m *Mac) Pointer() (image.Point, error) {
	ds, err := m.displays()
	if err != nil {
		return image.Point{}, err
	}
	p := here()
	return screen.MacPixel(p.X, p.Y, ds), nil
}

// Release lets go of every key and button this device holds down: the stop key, and a step that ended half way.
func (m *Mac) Release() {
	m.mu.Lock()
	defer m.mu.Unlock()
	held := MacHeldBy(m.pending)
	m.pending = nil
	m.sendKeys(held)
	m.pending = nil
	if m.dragging {
		mouse(cgLeftUp, here(), 0, 1, 0)
		m.dragging = false
	}
}
