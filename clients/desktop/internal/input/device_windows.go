// The mouse and keyboard of a Windows desktop (DESIGN device-control §6.3): SendInput, as any program of the person's
// can use it, with the events winevents.go makes: the pointer by MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK over
// every monitor, text by KEYEVENTF_UNICODE, keys by their virtual-key codes. Each character and each key goes only to
// the window the step was decided for: the window in front is checked before each. What it holds down, it lets go of
// again, also when a step ends half way. No program is started for any of it.
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"slices"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/show"
)

var (
	user32               = windows.NewLazySystemDLL("user32.dll")
	procSendInput        = user32.NewProc("SendInput")
	procGetCursorPos     = user32.NewProc("GetCursorPos")
	procGetSystemMetrics = user32.NewProc("GetSystemMetrics")
	procVkKeyScanW       = user32.NewProc("VkKeyScanW")
)

// The INPUT structure: its type, then a MOUSEINPUT or a KEYBDINPUT in the same place (the union is as large as a
// MOUSEINPUT, the larger of the two).
type mouseInput struct {
	dx, dy                 int32
	mouseData, flags, time uint32
	extra                  uintptr
}

type keybdInput struct {
	vk, scan    uint16
	flags, time uint32
	extra       uintptr
}

type winInput struct {
	typ uint32
	mi  mouseInput
}

const (
	inputMouse    = 0
	inputKeyboard = 1
)

// How long Windows' apps get between two characters, and how many moves a drag makes on its way.
const (
	winTypePause = 2 * time.Millisecond
	winDragSteps = 12
)

// Win is the mouse and keyboard of this Windows desktop.
type Win struct {
	mu      sync.Mutex
	pending []WinEvent // what was sent since the last time nothing was held, for Release
}

// OpenWindows opens the mouse and keyboard of this desktop.
func OpenWindows() (*Win, error) {
	if err := procSendInput.Find(); err != nil {
		return nil, err
	}
	return &Win{}, nil
}

func desk() image.Rectangle {
	m := func(i uintptr) int { v, _, _ := procGetSystemMetrics.Call(i); return int(int32(v)) }
	x, y := m(76), m(77) // SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN
	return image.Rect(x, y, x+m(78), y+m(79))
}

// errNotTaken: Windows took fewer events than it was given. It drops input to a window that runs above the client
// (UIPI) and input while its secure desktop is up, without saying which; the client refuses both before it sends, so
// this means one came up just now.
var errNotTaken = errors.New("Windows did not take the input: a window that runs as administrator, or a security prompt, may have come up just now")

// send gives SendInput a run of events at once, so that no other program's input comes between them.
func (w *Win) send(evs []WinEvent) error {
	if len(evs) == 0 {
		return nil
	}
	in := make([]winInput, len(evs))
	for i, e := range evs {
		if e.Mouse {
			in[i] = winInput{typ: inputMouse, mi: mouseInput{dx: e.DX, dy: e.DY, mouseData: e.MouseData, flags: e.Flags}}
			continue
		}
		in[i].typ = inputKeyboard
		*(*keybdInput)(unsafe.Pointer(&in[i].mi)) = keybdInput{vk: e.VK, scan: e.Scan, flags: e.Flags}
	}
	n, _, _ := procSendInput.Call(uintptr(len(in)), uintptr(unsafe.Pointer(&in[0])), unsafe.Sizeof(in[0]))
	w.pending = append(w.pending, evs[:n]...)
	if len(HeldBy(w.pending)) == 0 {
		w.pending = nil
	}
	if int(n) != len(in) {
		return errNotTaken
	}
	return nil
}

// with presses the keys held during a click, a drag or a scroll around what it does, and lets them go after.
func (w *Win) with(mods []uint32, inner func() error) error {
	keys, err := w.vkeys(mods)
	if err != nil {
		return err
	}
	var down []WinEvent
	for _, k := range keys {
		down = append(down, WinEvent{VK: k.VK, Flags: extOf(k)})
	}
	if err := w.send(down); err != nil {
		return err
	}
	err = inner()
	if e := w.send(HeldBy(down)); err == nil {
		err = e
	}
	return err
}

// Move puts the pointer at a point of the virtual desktop.
func (w *Win) Move(p image.Point) error {
	ev, ok := WinMove(p, desk())
	if !ok {
		return fmt.Errorf("%d, %d is on no monitor of this computer", p.X, p.Y)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.send([]WinEvent{ev})
}

// Click clicks a button where the pointer is once, twice or three times, with modifiers held.
func (w *Win) Click(b Button, times int, mods []uint32) error {
	if b < Left || b > Right || times < 1 || times > 3 {
		return errors.New("no such click")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.with(mods, func() error { return w.send(WinButtons(b, times)) })
}

// Drag presses the left button at one point, moves to the other in steps, and lets go there.
func (w *Win) Drag(from, to image.Point, mods []uint32) error {
	d := desk()
	start, ok := WinMove(from, d)
	if _, ok2 := WinMove(to, d); !ok || !ok2 {
		return errors.New("a drag that starts or ends on no monitor of this computer")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if err := w.send([]WinEvent{start}); err != nil {
		return err
	}
	return w.with(mods, func() error {
		if err := w.send(WinButtons(Left, 1)[:1]); err != nil {
			return err
		}
		for i := 1; i <= winDragSteps; i++ {
			ev, _ := WinMove(from.Add(to.Sub(from).Mul(i).Div(winDragSteps)), d)
			if err := w.send([]WinEvent{ev}); err != nil {
				return err
			}
			time.Sleep(5 * time.Millisecond)
		}
		return w.send(WinButtons(Left, 1)[1:])
	})
}

// Scroll turns the wheel where the pointer is, amount clicks of it, with modifiers held.
func (w *Win) Scroll(dir string, amount int, mods []uint32) error {
	evs, ok := WinWheel(dir, amount)
	if !ok || amount < 1 || amount > 20 {
		return errors.New("no such scroll")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.with(mods, func() error { return w.send(evs) })
}

// toWindow sends one group of events, after it saw that the window in front is still into (0: none). Windows gives a
// program no way to hold the others still between the look and the keys, so the look is the last thing before them.
func (w *Win) toWindow(into uint32, evs []WinEvent) error {
	if uint32(windows.GetForegroundWindow()) != into {
		return ErrFocusMoved
	}
	return w.send(evs)
}

// Type types a text into the window into, which is in front, a character at a time; it stops with ErrFocusMoved as soon
// as another window is in front, and when ctx ends.
func (w *Win) Type(ctx context.Context, text string, into uint32) error {
	groups, err := WinText(text)
	if err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, g := range groups {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := w.toWindow(into, g); err != nil {
			return err
		}
		time.Sleep(winTypePause)
	}
	return nil
}

// vkeys finds the virtual key of each keysym; a character whose key the layout decides is asked of the layout of the
// keyboard now (VkKeyScanW: its key, and the Shift, Ctrl and Alt it needs; AltGr is Ctrl and Alt on Windows).
func (w *Win) vkeys(syms []uint32) ([]VKey, error) {
	var out []VKey
	for _, s := range syms {
		k, ok := WinKey(s)
		if !ok {
			return nil, fmt.Errorf("Windows has no key %s.", keyName(s))
		}
		if k.Char != 0 {
			if k.Char > 0xffff {
				return nil, fmt.Errorf("“%s” is on no key of this keyboard; type it instead.", show.Show(string(k.Char)).Text)
			}
			r, _, _ := procVkKeyScanW.Call(uintptr(k.Char))
			if int16(r) == -1 {
				return nil, fmt.Errorf("“%s” is on no key of this keyboard; type it instead.", show.Show(string(k.Char)).Text)
			}
			state := (r >> 8) & 0xff
			if state&2 != 0 {
				out = append(out, VKey{VK: 0xa2}) // Ctrl
			}
			if state&4 != 0 {
				out = append(out, VKey{VK: 0xa4}) // Alt
			}
			k = VKey{VK: uint16(r & 0xff), Shift: state&1 != 0}
		}
		out = append(out, k)
	}
	return out, nil
}

// keyName is the name a keysym has among the names of input.go, for the text of a key Windows does not have.
func keyName(s uint32) string {
	for n, v := range names {
		if v == s {
			return n
		}
	}
	if s >= 0xffbe && s <= 0xffe0 {
		return fmt.Sprintf("F%d", s-0xffbe+1)
	}
	return fmt.Sprintf("%#x", s)
}

// Keys presses keys together, each list in turn, repeat times over, into the window into, which is in front; it stops
// with ErrFocusMoved as soon as another window is in front, and when ctx ends.
func (w *Win) Keys(ctx context.Context, groups [][]uint32, repeat int, into uint32) error {
	if repeat < 1 || len(groups)*repeat > maxPresses {
		return errors.New("a key can be repeated at most 100 times in one action")
	}
	chords := make([][]WinEvent, len(groups))
	for i, g := range groups {
		keys, err := w.vkeys(g)
		if err != nil {
			return err
		}
		chords[i] = WinChord(keys)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	for r := 0; r < repeat; r++ {
		for _, c := range chords {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := w.toWindow(into, c); err != nil {
				return err
			}
			time.Sleep(winTypePause)
		}
	}
	return nil
}

// Pointer is where the pointer is on the virtual desktop.
func (w *Win) Pointer() (image.Point, error) {
	var p struct{ X, Y int32 }
	if ok, _, err := procGetCursorPos.Call(uintptr(unsafe.Pointer(&p))); ok == 0 {
		return image.Point{}, err
	}
	return image.Pt(int(p.X), int(p.Y)), nil
}

// Release lets go of every key and button this device holds down: the stop key, and a step that ended half way.
func (w *Win) Release() {
	w.mu.Lock()
	defer w.mu.Unlock()
	held := slices.Clone(HeldBy(w.pending))
	w.pending = nil
	w.send(held)
}
