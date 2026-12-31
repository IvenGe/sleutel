// The client's own windows on Windows, and what it hears of the person (DESIGN device-control §1.8, §2.8, §6.1, §6.3).
// One thread of its own makes every window and installs the low-level hooks, as Windows wants: a hook's events come to
// the thread that installed it, through that thread's message loop. The question and the confirmation are windows the
// client draws itself, the same picture as on X11 (x11.Draw): they hold no button control, so a BM_CLICK, a WM_COMMAND
// or UI Automation's Invoke finds nothing to press, and the window acts only on what the hooks saw (gate.go). Every
// window of the client's is kept out of captures (SetWindowDisplayAffinity), and black in Sleutel's screenshots anyway
// (screen.Private). The frame is four topmost layered windows round each monitor that let every click through, and a
// label. The stop key is a hot key (RegisterHotKey); the lock comes from the session's notifications.
package win

import (
	"context"
	"errors"
	"fmt"
	"image"
	"os"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/x11"
)

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	gdi32    = windows.NewLazySystemDLL("gdi32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")
	wtsapi32 = windows.NewLazySystemDLL("wtsapi32.dll")

	procGetModuleHandleW            = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW            = user32.NewProc("RegisterClassExW")
	procCreateWindowExW             = user32.NewProc("CreateWindowExW")
	procDestroyWindow               = user32.NewProc("DestroyWindow")
	procDefWindowProcW              = user32.NewProc("DefWindowProcW")
	procGetMessageW                 = user32.NewProc("GetMessageW")
	procTranslateMessage            = user32.NewProc("TranslateMessage")
	procDispatchMessageW            = user32.NewProc("DispatchMessageW")
	procPostMessageW                = user32.NewProc("PostMessageW")
	procPostQuitMessage             = user32.NewProc("PostQuitMessage")
	procShowWindow                  = user32.NewProc("ShowWindow")
	procSetWindowPos                = user32.NewProc("SetWindowPos")
	procInvalidateRect              = user32.NewProc("InvalidateRect")
	procBeginPaint                  = user32.NewProc("BeginPaint")
	procEndPaint                    = user32.NewProc("EndPaint")
	procSetTimer                    = user32.NewProc("SetTimer")
	procKillTimer                   = user32.NewProc("KillTimer")
	procSetWindowsHookExW           = user32.NewProc("SetWindowsHookExW")
	procUnhookWindowsHookEx         = user32.NewProc("UnhookWindowsHookEx")
	procCallNextHookEx              = user32.NewProc("CallNextHookEx")
	procRegisterHotKey              = user32.NewProc("RegisterHotKey")
	procUnregisterHotKey            = user32.NewProc("UnregisterHotKey")
	procSetLayeredWindowAttributes  = user32.NewProc("SetLayeredWindowAttributes")
	procSetWindowDisplayAffinity    = user32.NewProc("SetWindowDisplayAffinity")
	procGetWindowRect               = user32.NewProc("GetWindowRect")
	procClientToScreen              = user32.NewProc("ClientToScreen")
	procAdjustWindowRectEx          = user32.NewProc("AdjustWindowRectEx")
	procGetSystemMetrics            = user32.NewProc("GetSystemMetrics")
	procSetForegroundWindow         = user32.NewProc("SetForegroundWindow")
	procGetWindow                   = user32.NewProc("GetWindow")
	procGetWindowLongW              = user32.NewProc("GetWindowLongW")
	procLoadCursorW                 = user32.NewProc("LoadCursorW")
	procGetDpiForSystem             = user32.NewProc("GetDpiForSystem")
	procEnumDisplayMonitors         = user32.NewProc("EnumDisplayMonitors")
	procFillRect                    = user32.NewProc("FillRect")
	procDrawTextW                   = user32.NewProc("DrawTextW")
	procWindowFromPoint             = user32.NewProc("WindowFromPoint")
	procGetAncestor                 = user32.NewProc("GetAncestor")
	procGetClientRect               = user32.NewProc("GetClientRect")
	procGetDC                       = user32.NewProc("GetDC")
	procReleaseDC                   = user32.NewProc("ReleaseDC")
	procCreateCompatibleDC          = gdi32.NewProc("CreateCompatibleDC")
	procDeleteDC                    = gdi32.NewProc("DeleteDC")
	procBitBlt                      = gdi32.NewProc("BitBlt")
	procStretchDIBits               = gdi32.NewProc("StretchDIBits")
	procCreateSolidBrush            = gdi32.NewProc("CreateSolidBrush")
	procSetBkMode                   = gdi32.NewProc("SetBkMode")
	procSetTextColor                = gdi32.NewProc("SetTextColor")
	procGetStockObject              = gdi32.NewProc("GetStockObject")
	procSelectObject                = gdi32.NewProc("SelectObject")
	procWTSRegisterSessionNotif     = wtsapi32.NewProc("WTSRegisterSessionNotification")
	procWTSUnRegisterSessionNotif   = wtsapi32.NewProc("WTSUnRegisterSessionNotification")
	procWTSQuerySessionInformationW = wtsapi32.NewProc("WTSQuerySessionInformationW")
)

// The numbers of winuser.h and wtsapi32.h this file uses.
const (
	wmDestroy            = 0x0002
	wmMove               = 0x0003
	wmPaint              = 0x000f
	wmClose              = 0x0010
	wmEraseBkgnd         = 0x0014
	wmMouseActivate      = 0x0021
	wmTimer              = 0x0113
	wmHotKey             = 0x0312
	wmWTSSessionChange   = 0x02b1
	wmApp                = 0x8000
	wmHeard              = 0x8001
	maNoActivate         = 3
	wsPopup              = 0x80000000
	wsCaption            = 0x00c00000
	wsSysMenu            = 0x00080000
	wsExDlgModalFrame    = 0x00000001
	wsExTopmost          = 0x00000008
	wsExToolWindow       = 0x00000080
	wsExTransparent      = 0x00000020
	wsExLayered          = 0x00080000
	wsExNoActivate       = 0x08000000
	swHide               = 0
	swShowNoActivate     = 4
	swShow               = 5
	swpNoSize            = 0x0001
	swpNoMove            = 0x0002
	swpNoActivate        = 0x0010
	gwHwndPrev           = 3
	gaRoot               = 2
	whKeyboardLL         = 13
	whMouseLL            = 14
	lwaAlpha             = 2
	wdaMonitor           = 0x01
	wdaExcludeFromCapure = 0x11
	idcArrow             = 32512
	dtCenter             = 0x01
	dtVCenter            = 0x04
	dtSingleLine         = 0x20
	bkTransparent        = 1
	defaultGUIFont       = 17
	wtsSessionInfoEx     = 25
	hotKeyStop           = 1
	timerDialog          = 1
	timerFrame           = 2
	frameWidth           = 4
)

// hwndTopmost is HWND_TOPMOST, (HWND)-1; gwlExStyle is GWL_EXSTYLE, a negative index: variables, so that each
// converts to the register's value.
var (
	hwndTopmost       = ^uintptr(0)
	gwlExStyle  int32 = -20
)

type wndClassEx struct {
	size, style                        uint32
	wndProc                            uintptr
	clsExtra, wndExtra                 int32
	instance, icon, cursor, background uintptr
	menuName, className                *uint16
	iconSm                             uintptr
}

type msg struct {
	hwnd           uintptr
	message        uint32
	wParam, lParam uintptr
	time           uint32
	pt             struct{ x, y int32 }
	private        uint32
}

type paintStruct struct {
	hdc                uintptr
	erase              int32
	paint              windows.Rect
	restore, incUpdate int32
	reserved           [32]byte
}

type msllHook struct {
	x, y                   int32
	mouseData, flags, time uint32
	extra                  uintptr
}

type kbdllHook struct {
	vk, scan, flags, time uint32
	extra                 uintptr
}

type bitmapInfo struct {
	size                         uint32
	width, height                int32
	planes, bitCount             uint16
	compression, sizeImage       uint32
	xPelsPerMeter, yPelsPerMeter int32
	clrUsed, clrImportant        uint32
}

// A Place is a button of one of the client's windows, where it is on the screen.
type Place struct {
	Label      string
	X, Y, W, H int
}

// Shown says that a window of the client's own is up: its handle, title, buttons and the word that allows with the
// keyboard, for the test hook.
type Shown struct {
	Window  uint32
	Title   string
	Buttons []Place
	Word    string
}

// A Display is the client's own thread of windows on this desktop: its question and confirmation windows, the frame,
// the stop key, the take-over watch and the lock.
type Display struct {
	// OnShown is told of every window when it is up (the test hook only).
	OnShown func(Shown)

	calls chan func()
	done  chan struct{}
	inst  uintptr
	msgW  uintptr
	lock  atomic.Int32
	self  uint32

	// Read and written on the thread of windows only.
	hookUsers          int
	mouseHook, keyHook uintptr
	dialogs            map[uintptr]*dialog
	watchers           map[chan struct{}]bool
	frame              *Frame
	tray               *Tray
	stop               func()
	closed             bool
	heardQueue         []heardEvent

	ending  chan struct{} // closed when Windows ends the session (sign-out, shutdown)
	endOnce sync.Once
}

// A heardEvent is an event of the hooks and when it came.
type heardEvent struct {
	e  Event
	at time.Time
}

var (
	theDisplay *Display
	openOnce   sync.Once
	openErr    error
	callbacks  struct {
		wndProc, mouse, key, monitors uintptr
	}
	classes struct{ msg, dialog, frame *uint16 }
)

// Open starts the thread of the client's own windows. A process has one: a second Open gives the same.
func Open() (*Display, error) {
	openOnce.Do(func() {
		d := &Display{calls: make(chan func(), 64), done: make(chan struct{}), ending: make(chan struct{}), dialogs: map[uintptr]*dialog{}, watchers: map[chan struct{}]bool{}, self: uint32(os.Getpid())}
		d.lock.Store(int32(screen.LockUnknown))
		ready := make(chan error, 1)
		go d.loop(ready)
		if openErr = <-ready; openErr == nil {
			theDisplay = d
		} else {
			theDisplay = nil
		}
	})
	return theDisplay, openErr
}

func registerClass(name string, background uintptr) (*uint16, error) {
	n, _ := windows.UTF16PtrFromString(name)
	cursor, _, _ := procLoadCursorW.Call(0, idcArrow)
	wc := wndClassEx{wndProc: callbacks.wndProc, instance: theInst(), cursor: cursor, background: background, className: n}
	wc.size = uint32(unsafe.Sizeof(wc))
	if r, _, err := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc))); r == 0 {
		return nil, err
	}
	return n, nil
}

func theInst() uintptr {
	h, _, _ := procGetModuleHandleW.Call(0)
	return h
}

// loop is the thread of windows: it registers the classes, makes the hidden window that gets the hot key, the session's
// notifications and the calls of other goroutines, and runs the message loop until Close.
func (d *Display) loop(ready chan<- error) {
	runtime.LockOSThread() // never let go: the windows and the hooks belong to this thread
	callbacks.wndProc = windows.NewCallback(wndProc)
	callbacks.mouse = windows.NewCallback(mouseProc)
	callbacks.key = windows.NewCallback(keyProc)
	callbacks.monitors = windows.NewCallback(monitorProc)
	d.inst = theInst()
	red, _, _ := procCreateSolidBrush.Call(0x002020d0) // COLORREF is 0x00BBGGRR: a red of 208, 32, 32
	var err error
	if classes.msg, err = registerClass("SleutelClientMessages", 0); err != nil {
		ready <- err
		return
	}
	if classes.dialog, err = registerClass("SleutelClientWindow", 0); err != nil {
		ready <- err
		return
	}
	if classes.frame, err = registerClass("SleutelClientFrame", red); err != nil {
		ready <- err
		return
	}
	title, _ := windows.UTF16PtrFromString("Sleutel client: messages")
	theDisplay = d // the window procedure finds the display here from the first message on
	d.msgW, _, err = procCreateWindowExW.Call(wsExToolWindow, uintptr(unsafe.Pointer(classes.msg)), uintptr(unsafe.Pointer(title)), wsPopup, 0, 0, 0, 0, 0, 0, d.inst, 0)
	if d.msgW == 0 {
		ready <- err
		return
	}
	// The lock: what the session is now, then each change Windows tells.
	d.lock.Store(int32(LockOf(sessionFlags())))
	procWTSRegisterSessionNotif.Call(d.msgW, 0) // NOTIFY_FOR_THIS_SESSION
	ready <- nil
	for {
		var m msg
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
	close(d.done)
}

// sessionFlags asks the session whether it is locked (WTSINFOEX, level 1: its SessionFlags at byte 16).
func sessionFlags() (uint32, error) {
	var buf *byte
	var n uint32
	r, _, err := procWTSQuerySessionInformationW.Call(0, 0xffffffff, wtsSessionInfoEx, uintptr(unsafe.Pointer(&buf)), uintptr(unsafe.Pointer(&n)))
	if r == 0 || buf == nil {
		return 0, err
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(buf)))
	if n < 20 {
		return 0, errors.New("the session's information is too short")
	}
	b := unsafe.Slice(buf, n)
	return uint32(b[16]) | uint32(b[17])<<8 | uint32(b[18])<<16 | uint32(b[19])<<24, nil
}

// do runs f on the thread of windows and waits until it is done; after Close it runs nothing.
func (d *Display) do(f func()) {
	done := make(chan struct{})
	select {
	case d.calls <- func() { f(); close(done) }:
	case <-d.done:
		return
	}
	procPostMessageW.Call(d.msgW, wmApp, 0, 0)
	select {
	case <-done:
	case <-d.done:
	}
}

// Done is closed when the thread of windows has ended.
func (d *Display) Done() <-chan struct{} { return d.done }

// Ending is closed when Windows ends the session (the person signs out, or the computer shuts down): the client then
// ends as Quit ends it, before Windows ends it without a word.
func (d *Display) Ending() <-chan struct{} { return d.ending }

func (d *Display) end() { d.endOnce.Do(func() { close(d.ending) }) }

// Close ends every window, the hooks, the stop key and the thread.
func (d *Display) Close() {
	d.do(func() {
		if d.closed {
			return
		}
		d.closed = true
		for _, dg := range d.dialogs {
			dg.finish(-1)
		}
		if d.frame != nil {
			d.frame.destroy()
		}
		if d.tray != nil {
			d.tray.remove()
		}
		d.hookUsers = 1
		d.useHooks(-1)
		procUnregisterHotKey.Call(d.msgW, hotKeyStop)
		procWTSUnRegisterSessionNotif.Call(d.msgW)
		procDestroyWindow.Call(d.msgW)
		procPostQuitMessage.Call(0)
	})
}

// useHooks counts who needs the low-level hooks (an open window of the client's, a take-over watch): they are installed
// while anyone does, and removed after, since every mouse and keyboard event of the desktop passes through them.
func (d *Display) useHooks(n int) {
	d.hookUsers += n
	switch {
	case d.hookUsers > 0:
		// Each one that is not in place yet: one that Windows refused before is asked for again.
		if d.mouseHook == 0 {
			d.mouseHook, _, _ = procSetWindowsHookExW.Call(whMouseLL, callbacks.mouse, d.inst, 0)
		}
		if d.keyHook == 0 {
			d.keyHook, _, _ = procSetWindowsHookExW.Call(whKeyboardLL, callbacks.key, d.inst, 0)
		}
	case d.hookUsers <= 0:
		d.hookUsers = 0
		if d.mouseHook != 0 {
			procUnhookWindowsHookEx.Call(d.mouseHook)
			d.mouseHook = 0
		}
		if d.keyHook != 0 {
			procUnhookWindowsHookEx.Call(d.keyHook)
			d.keyHook = 0
		}
	}
}

// hooked says whether both hooks are in place: the take-over is heard only then, and the client's windows hear a press
// only then.
func (d *Display) hooked() bool { return d.mouseHook != 0 && d.keyHook != 0 }

func mouseProc(code, wParam, lParam uintptr) uintptr {
	if d := theDisplay; d != nil && int32(code) >= 0 {
		h := *(**msllHook)(unsafe.Pointer(&lParam))
		d.queue(Event{Mouse: true, Msg: uint32(wParam), X: int(h.x), Y: int(h.y), Flags: h.flags})
	}
	r, _, _ := procCallNextHookEx.Call(0, code, wParam, lParam)
	return r
}

func keyProc(code, wParam, lParam uintptr) uintptr {
	if d := theDisplay; d != nil && int32(code) >= 0 {
		h := *(**kbdllHook)(unsafe.Pointer(&lParam))
		d.queue(Event{Msg: uint32(wParam), VK: h.vk, Flags: h.flags})
	}
	r, _, _ := procCallNextHookEx.Call(0, code, wParam, lParam)
	return r
}

// queue keeps an event of the hooks for the window procedure, which reads it as soon as the hook has returned: a hook
// must return at once, or Windows passes the event on without it and, after a few such, removes the hook without a
// word, and then neither the take-over nor a press on the client's window would be heard.
func (d *Display) queue(e Event) {
	if len(d.heardQueue) >= 4096 {
		return
	}
	d.heardQueue = append(d.heardQueue, heardEvent{e: e, at: time.Now()})
	if len(d.heardQueue) == 1 {
		procPostMessageW.Call(d.msgW, wmHeard, 0, 0)
	}
}

// heard takes one event of the hooks, on the thread of windows. Every open window of the client's hears it; a press
// of the mouse reaches only the window on top at its point (Over).
func (d *Display) heard(e Event, now time.Time) {
	if TakesOver(e) {
		for ch := range d.watchers {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	}
	var top uintptr
	if e.Mouse && len(d.dialogs) > 0 {
		top = rootAt(e.X, e.Y)
	}
	for _, dg := range d.dialogs {
		dg.heard(e, top, now)
	}
}

// rootAt is the top-level window at a point of the screen, as Windows would send a click there: WindowFromPoint
// passes over windows that let every click through, hidden and disabled ones, and its root is the window itself.
func rootAt(x, y int) uintptr {
	// A POINT goes by value, in one register: x in the low half, y in the high one.
	h, _, _ := procWindowFromPoint.Call(uintptr(uint32(int32(x))) | uintptr(uint32(int32(y)))<<32)
	if h == 0 {
		return 0
	}
	r, _, _ := procGetAncestor.Call(h, gaRoot)
	return r
}

// Watch starts hearing the person take over: person gets a value at the first key or button they press, the wheel they
// turn or the move of the pointer they make, from now on; stop ends the watch (more than once does no harm). Where
// Windows does not let the hooks in (or the windows are closed), person is nil: nothing would be heard, and the agent
// then does not use the mouse and keyboard.
func (d *Display) Watch() (person <-chan struct{}, stop func()) {
	ch := make(chan struct{}, 1)
	hears := false
	d.do(func() {
		d.watchers[ch] = true
		d.useHooks(1)
		hears = d.hooked()
	})
	var once sync.Once
	stop = func() {
		once.Do(func() {
			d.do(func() {
				delete(d.watchers, ch)
				d.useHooks(-1)
			})
		})
	}
	if !hears {
		return nil, stop
	}
	return ch, stop
}

// State is the lock of this session (screen.Lock).
func (d *Display) State() screen.LockState { return screen.LockState(d.lock.Load()) }

// GrabStopKey makes Ctrl+Alt+Shift+Esc the stop key: stop runs on a goroutine of its own when it is pressed, wherever
// the keyboard is (a hot key, which another program cannot send to the client's window by a message).
func (d *Display) GrabStopKey(stop func()) error {
	var err error
	d.do(func() {
		d.stop = stop
		mods, vk := StopKey()
		if r, _, e := procRegisterHotKey.Call(d.msgW, hotKeyStop, uintptr(mods), uintptr(vk)); r == 0 {
			err = fmt.Errorf("another program holds Ctrl+Alt+Shift+Esc (%v)", e)
		}
	})
	return err
}

// wndProc is the window procedure of every window of the client's.
func wndProc(hwnd, m, wParam, lParam uintptr) uintptr {
	d := theDisplay
	if d == nil {
		r, _, _ := procDefWindowProcW.Call(hwnd, m, wParam, lParam)
		return r
	}
	switch {
	case hwnd == d.msgW:
		if taskbarCreated != 0 && uint32(m) == taskbarCreated && d.tray != nil {
			d.tray.added = false
			d.tray.add() // Explorer started again: the notification area is new, and empty
			return 0
		}
		switch m {
		case wmTray:
			if d.tray != nil {
				d.tray.event(lParam)
			}
			return 0
		case wmQueryEndSess:
			d.end()
			return 1
		case wmEndSession:
			if wParam != 0 {
				d.end()
			}
			return 0
		case wmApp:
			for drained := false; !drained; {
				select {
				case f := <-d.calls:
					f()
				default:
					drained = true
				}
			}
			return 0
		case wmHeard:
			q := d.heardQueue
			d.heardQueue = nil
			for _, h := range q {
				d.heard(h.e, h.at)
			}
			return 0
		case wmHotKey:
			if wParam == hotKeyStop && d.stop != nil {
				go d.stop()
			}
			return 0
		case wmWTSSessionChange:
			d.lock.Store(int32(LockAfter(screen.LockState(d.lock.Load()), uint32(wParam))))
			return 0
		case wmTimer:
			if wParam == timerFrame && d.frame != nil {
				d.frame.raise()
			}
			return 0
		}
	case d.dialogs[hwnd] != nil:
		if r, ok := d.dialogs[hwnd].proc(m, wParam, lParam); ok {
			return r
		}
	case d.frame != nil && d.frame.has(hwnd):
		switch m {
		case wmMouseActivate:
			return maNoActivate
		case wmPaint:
			if hwnd == d.frame.label {
				d.frame.paintLabel(hwnd)
				return 0
			}
		}
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, m, wParam, lParam)
	return r
}

func rectOf(hwnd uintptr) image.Rectangle {
	var rc windows.Rect
	procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	return image.Rect(int(rc.Left), int(rc.Top), int(rc.Right), int(rc.Bottom))
}

func metric(i uintptr) int {
	v, _, _ := procGetSystemMetrics.Call(i)
	return int(int32(v))
}

// A dialog is one window of the client's own that asks.
type dialog struct {
	d        *Display
	hwnd     uintptr
	dl       x11.Dialog
	keys     *x11.Keys
	word     string
	gate     *Gate
	drawn    x11.Drawn
	scroll   int
	pressed  int
	scale    int
	origin   image.Point // the top left of the picture on the screen
	end      time.Time   // the question's time, for the countdown
	result   chan int
	ready    bool
	overlaid bool // another program's window that lets every click through lies over this one
	bgra     []byte
}

func (dg *dialog) left() int {
	if dg.end.IsZero() {
		return -1
	}
	return max(0, int(time.Until(dg.end).Round(time.Second)/time.Second))
}

func (dg *dialog) finish(choice int) {
	select {
	case dg.result <- choice:
	default:
	}
}

// draw draws the picture anew and has Windows paint it.
func (dg *dialog) draw(now time.Time) {
	dg.ready = dg.gate.ready(now)
	if drawn, err := x11.Draw(dg.dl, dg.keys, dg.pressed, dg.scroll, dg.left(), dg.ready); err == nil {
		dg.drawn = drawn
		px := drawn.Img.Pix
		if len(dg.bgra) != len(px) {
			dg.bgra = make([]byte, len(px))
		}
		for i := 0; i < len(px); i += 4 {
			dg.bgra[i], dg.bgra[i+1], dg.bgra[i+2], dg.bgra[i+3] = px[i+2], px[i+1], px[i], 0
		}
	}
	if dg.hwnd != 0 {
		procInvalidateRect.Call(dg.hwnd, 0, 0)
	}
}

// at is the button under a point of the screen, -1 for none.
func (dg *dialog) at(x, y int) int {
	b := dg.drawn.Img.Bounds()
	p := image.Pt((x-dg.origin.X)/dg.scale, (y-dg.origin.Y)/dg.scale)
	if x < dg.origin.X || y < dg.origin.Y || !p.In(b) {
		return -1
	}
	for i, r := range dg.drawn.Buttons {
		if p.In(r) {
			return i
		}
	}
	return -1
}

// heard takes an event of the hooks for this window; top is the window on top at a mouse event's point.
func (dg *dialog) heard(e Event, top uintptr, now time.Time) {
	if e.Mouse {
		over := Over(dg.hwnd, top, dg.at(e.X, e.Y))
		pressed := dg.pressed
		if e.Msg == wmLButtonDown {
			pressed = -1
			if !e.Injected() && dg.gate.ready(now) {
				pressed = over
			}
		} else if e.Msg == wmLButtonUp {
			pressed = -1
		}
		if c := dg.gate.Mouse(e, over, now); c >= 0 {
			dg.pressed = -1
			dg.choose(c, true, now)
			return
		}
		if pressed != dg.pressed {
			dg.pressed = pressed
			dg.draw(now)
		}
		return
	}
	front := uintptr(windows.GetForegroundWindow()) == dg.hwnd
	if sym, ok := dg.gate.Key(e, front, now); ok {
		c := dg.keys.Key(dg.dl, sym)
		dg.draw(now)
		if c >= 0 {
			dg.choose(c, false, now)
		}
	}
}

// choose takes the person's choice of a button, by the mouse or by the keyboard, as it stands now. The default only
// narrows and always counts. Another counts only while nothing covers the window, while no other program's window that
// lets clicks through lies over it for a click (such a window may show anything over the buttons), and while the window
// shows what the client drew (any program may draw on another's window); else the window takes no input for its first
// second again, and the word starts again.
func (dg *dialog) choose(c int, mouse bool, now time.Time) {
	if c == dg.dl.Default {
		dg.finish(c)
		return
	}
	covered, overlaid := dg.coverage()
	dg.setOverlaid(overlaid)
	if !covered && MayChoose(c, dg.dl.Default, mouse && overlaid, dg.asDrawn()) {
		dg.finish(c)
		return
	}
	dg.gate.Visible(false, now)
	dg.gate.Visible(!covered, now)
	dg.keys.Reset()
	dg.draw(now)
}

// setOverlaid notes whether another program's click-through window lies over this one, and the window says what that
// means for a click (x11.MouseOffNote).
func (dg *dialog) setOverlaid(on bool) bool {
	if on == dg.overlaid {
		return false
	}
	dg.overlaid = on
	dg.keys.MouseOff(on)
	return true
}

// asDrawn says whether the window shows what the client painted there: its client area read back (GetDC on the window
// itself, which DWM keeps whole whatever lies over it) against the picture, as far as the client area shows it (a
// window larger than its monitor's work area is cut there). Where Windows gives nothing to compare, the window cannot
// be told apart and the choice stands: the hooks have heard the person's own press, and the window was not covered.
func (dg *dialog) asDrawn() bool {
	img := dg.drawn.Img
	if img == nil || len(dg.bgra) == 0 {
		return false
	}
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	var rc windows.Rect
	procGetClientRect.Call(dg.hwnd, uintptr(unsafe.Pointer(&rc)))
	if cw, ch := int(rc.Right-rc.Left)/dg.scale, int(rc.Bottom-rc.Top)/dg.scale; cw > 0 && ch > 0 && (cw < w || ch < h) {
		// Only the part of the picture the client area holds: its rows cut to the width that shows.
		vw, vh := min(w, cw), min(h, ch)
		part := make([]byte, vw*vh*4)
		for y := 0; y < vh; y++ {
			copy(part[y*vw*4:(y+1)*vw*4], dg.bgra[y*w*4:])
		}
		return dg.readsAs(part, vw, vh)
	}
	return dg.readsAs(dg.bgra, w, h)
}

// readsAs reads back the top left w×h of the picture's place at the window's scale and compares it with bgra.
func (dg *dialog) readsAs(bgra []byte, w, h int) bool {
	W, H := w*dg.scale, h*dg.scale
	hdc, _, _ := procGetDC.Call(dg.hwnd)
	if hdc == 0 {
		return true
	}
	defer procReleaseDC.Call(dg.hwnd, hdc)
	mem, _, _ := procCreateCompatibleDC.Call(hdc)
	if mem == 0 {
		return true
	}
	defer procDeleteDC.Call(mem)
	bi := bitmapInfo{width: int32(W), height: -int32(H), planes: 1, bitCount: 32}
	bi.size = uint32(unsafe.Sizeof(bi))
	var bits unsafe.Pointer
	bmp, _, _ := procCreateDIBSection.Call(mem, uintptr(unsafe.Pointer(&bi)), dibRGBColors, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 || bits == nil {
		return true
	}
	defer deleteObject(bmp)
	old, _, _ := procSelectObject.Call(mem, bmp)
	defer procSelectObject.Call(mem, old)
	if ok, _, _ := procBitBlt.Call(mem, 0, 0, uintptr(W), uintptr(H), hdc, 0, 0, srcCopy); ok == 0 {
		return true
	}
	same, readable := ShowsAsDrawn(unsafe.Slice((*byte)(bits), W*H*4), W*4, bgra, w, h, dg.scale)
	return same || !readable
}

// coverage reads the windows above this one in the order of windows (Coverage decides): whether one covers it, so
// that the person may not see what they press (another program's, or another window of the client's, such as its tray
// hint), and whether another program's window that lets every click through lies over it. A window that does not
// show, or that DWM cloaks, is none. A window of the client's that does not show counts as covered.
func (dg *dialog) coverage() (covered, overlaid bool) {
	if !windows.IsWindowVisible(windows.HWND(dg.hwnd)) {
		return true, false
	}
	var above []Above
	for h, _, _ := procGetWindow.Call(dg.hwnd, gwHwndPrev); h != 0; h, _, _ = procGetWindow.Call(h, gwHwndPrev) {
		a := Above{Shows: windows.IsWindowVisible(windows.HWND(h))}
		if !a.Shows {
			continue
		}
		var cloaked uint32
		if windows.DwmGetWindowAttribute(windows.HWND(h), 14, unsafe.Pointer(&cloaked), 4) == nil && cloaked != 0 { // DWMWA_CLOAKED
			continue
		}
		ex, _, _ := procGetWindowLongW.Call(h, uintptr(gwlExStyle))
		a.ExStyle = uint32(ex)
		windows.GetWindowThreadProcessId(windows.HWND(h), &a.PID)
		a.Frame = a.PID == dg.d.self && dg.d.frame != nil && dg.d.frame.has(h)
		a.Rect = rectOf(h)
		above = append(above, a)
	}
	return Coverage(rectOf(dg.hwnd), dg.d.self, above)
}

// look reads where the window is and what lies over it; a window that moved or was covered takes no input for its
// first second again. It paints the window anew each time (every 200 ms), so that what another program drew on it does
// not stay there.
func (dg *dialog) look(now time.Time) {
	var p struct{ x, y int32 }
	procClientToScreen.Call(dg.hwnd, uintptr(unsafe.Pointer(&p)))
	if o := image.Pt(int(p.x), int(p.y)); o != dg.origin {
		dg.origin = o
		dg.gate.Visible(false, now)
	}
	covered, overlaid := dg.coverage()
	dg.gate.Visible(!covered, now)
	if dg.setOverlaid(overlaid) || dg.gate.ready(now) != dg.ready || !dg.end.IsZero() {
		dg.draw(now)
		return
	}
	procInvalidateRect.Call(dg.hwnd, 0, 0)
}

// proc handles a message of this window; false leaves it to Windows.
func (dg *dialog) proc(m, wParam, lParam uintptr) (uintptr, bool) {
	switch m {
	case wmPaint:
		var ps paintStruct
		hdc, _, _ := procBeginPaint.Call(dg.hwnd, uintptr(unsafe.Pointer(&ps)))
		if b := dg.drawn.Img; b != nil && len(dg.bgra) > 0 {
			w, h := b.Bounds().Dx(), b.Bounds().Dy()
			bi := bitmapInfo{width: int32(w), height: -int32(h), planes: 1, bitCount: 32}
			bi.size = uint32(unsafe.Sizeof(bi))
			procStretchDIBits.Call(hdc, 0, 0, uintptr(w*dg.scale), uintptr(h*dg.scale), 0, 0, uintptr(w), uintptr(h),
				uintptr(unsafe.Pointer(&dg.bgra[0])), uintptr(unsafe.Pointer(&bi)), 0, srcCopy)
		}
		procEndPaint.Call(dg.hwnd, uintptr(unsafe.Pointer(&ps)))
		return 0, true
	case wmEraseBkgnd:
		return 1, true
	case wmTimer:
		dg.look(time.Now())
		return 0, true
	case wmMove:
		dg.look(time.Now())
		return 0, false
	case wmMouseWheel:
		// The wheel only moves the box; it chooses nothing, so it may come from anywhere.
		step := -3
		if int16(wParam>>16) < 0 {
			step = 3
		}
		dg.scroll = x11.ScrollBy(dg.scroll, step, dg.drawn)
		dg.draw(time.Now())
		return 0, true
	case wmClose:
		// Closing the window, by its button or by a message from any program, is the default: No.
		dg.finish(-1)
		return 0, true
	case wmDestroy:
		return 0, true
	}
	return 0, false
}

const srcCopy = 0x00cc0020

// show runs one window until a button is chosen (its index), the window is closed (-1) or ctx ends (-1).
func (d *Display) show(ctx context.Context, title string, dl x11.Dialog, timeout time.Duration) int {
	word := x11.NewWord()
	dg := &dialog{d: d, dl: dl, keys: x11.NewKeys(dl, word), word: word, gate: NewGate(), pressed: -1, result: make(chan int, 1), scale: 1}
	if timeout > 0 {
		dg.end = time.Now().Add(timeout)
	}
	var err error
	d.do(func() { err = d.open(dg, title) })
	if err != nil {
		return -1
	}
	choice := -1
	select {
	case choice = <-dg.result:
	case <-ctx.Done():
	case <-d.done:
		return -1
	}
	d.do(func() {
		procKillTimer.Call(dg.hwnd, timerDialog)
		delete(d.dialogs, dg.hwnd)
		procDestroyWindow.Call(dg.hwnd)
		d.useHooks(-1)
	})
	return choice
}

// open makes the window of a dialog, on the thread of windows.
func (d *Display) open(dg *dialog, title string) error {
	if d.closed {
		return errors.New("the client's windows are closed")
	}
	dg.draw(time.Now())
	if dg.drawn.Img == nil {
		return errors.New("the client cannot draw its window")
	}
	style, ex := uintptr(wsPopup|wsCaption|wsSysMenu), uintptr(wsExTopmost|wsExDlgModalFrame)
	// On the monitor the pointer is on, at its DPI and Windows' text size, in the middle of its work area (layout.go).
	work, dpi := pointerMonitor()
	l := LayoutFor(dg.drawn.Img.Bounds().Size(), dpi, textScale(), windowBorder(style, ex, dpi), work)
	dg.scale = l.Scale
	t, _ := windows.UTF16PtrFromString(title)
	hwnd, _, err := procCreateWindowExW.Call(ex, uintptr(unsafe.Pointer(classes.dialog)), uintptr(unsafe.Pointer(t)), style,
		uintptr(int32(l.Window.Min.X)), uintptr(int32(l.Window.Min.Y)), uintptr(l.Window.Dx()), uintptr(l.Window.Dy()), 0, 0, d.inst, 0)
	if hwnd == 0 {
		return err
	}
	dg.hwnd = hwnd
	d.dialogs[hwnd] = dg
	excludeFromCapture(hwnd)
	d.useHooks(1)
	procShowWindow.Call(hwnd, swShow)
	procSetForegroundWindow.Call(hwnd)
	procSetTimer.Call(hwnd, timerDialog, 200, 0)
	dg.look(time.Now())
	if d.OnShown != nil {
		s := Shown{Window: uint32(hwnd), Title: dg.dl.Title, Word: dg.word}
		for i, r := range dg.drawn.Buttons {
			s.Buttons = append(s.Buttons, Place{Label: dg.dl.Buttons[i], X: dg.origin.X + r.Min.X*dg.scale, Y: dg.origin.Y + r.Min.Y*dg.scale, W: r.Dx() * dg.scale, H: r.Dy() * dg.scale})
		}
		go d.OnShown(s)
	}
	return nil
}

// excludeFromCapture keeps a window out of every capture (Windows 10 2004 and later), else black in captures; it says
// whether the window is out of them. Before 2004 the call for WDA_EXCLUDEFROMCAPTURE succeeds and acts as WDA_MONITOR
// (ExcludesFromCapture), so the build decides: there the window is set to WDA_MONITOR and said to be in captures, black,
// and the frame is hidden for the moment of each screenshot.
func excludeFromCapture(hwnd uintptr) bool {
	build := windows.RtlGetVersion().BuildNumber
	if ExcludesFromCapture(build, true) {
		if r, _, _ := procSetWindowDisplayAffinity.Call(hwnd, wdaExcludeFromCapure); ExcludesFromCapture(build, r != 0) {
			return true
		}
	}
	procSetWindowDisplayAffinity.Call(hwnd, wdaMonitor)
	return false
}

// Ask shows the question about a command or a batch and gives the person's answer; No when ctx ends first (Stop in the
// page, or the question's time: the caller tells which).
func (d *Display) Ask(ctx context.Context, q ui.Question) terms.Answer {
	switch d.show(ctx, "Sleutel client: question", x11.AskDialog(q), q.Timeout) {
	case 0:
		return terms.Once
	case 1:
		if len(q.Buttons) == 3 {
			return terms.Chat
		}
	}
	return terms.No
}

// Confirm shows a yes-or-no window; Yes counts only from the person's own press.
func (d *Display) Confirm(ctx context.Context, c ui.Confirmation) bool {
	return d.show(ctx, "Sleutel client: confirm", x11.ConfirmDialog(c), 0) == 0
}

// The monitors EnumDisplayMonitors lists, gathered by one callback.
var monitorList []image.Rectangle

func monitorProc(_, _, rc, _ uintptr) uintptr {
	r := *(**windows.Rect)(unsafe.Pointer(&rc))
	monitorList = append(monitorList, image.Rect(int(r.Left), int(r.Top), int(r.Right), int(r.Bottom)))
	return 1
}

// A Frame is the red frame round every monitor while Sleutel acts, with its label (§1.8).
type Frame struct {
	d        *Display
	wins     []uintptr
	label    uintptr
	shown    bool
	excluded bool // every window of it is out of captures
}

// Frame is the display's frame.
func (d *Display) Frame() *Frame {
	var f *Frame
	d.do(func() {
		if d.frame == nil {
			d.frame = &Frame{d: d}
		}
		f = d.frame
	})
	if f == nil {
		return &Frame{d: d}
	}
	return f
}

func (f *Frame) has(hwnd uintptr) bool {
	for _, w := range f.wins {
		if w == hwnd {
			return true
		}
	}
	return false
}

// make makes the frame's windows for the monitors there are now.
func (f *Frame) make() error {
	f.destroy()
	monitorList = nil
	procEnumDisplayMonitors.Call(0, 0, callbacks.monitors, 0)
	if len(monitorList) == 0 {
		monitorList = []image.Rectangle{image.Rect(0, 0, metric(0), metric(1))}
	}
	t, _ := windows.UTF16PtrFromString("Sleutel client: frame")
	ex := uintptr(wsExLayered | wsExTransparent | wsExToolWindow | wsExNoActivate | wsExTopmost)
	add := func(r image.Rectangle) (uintptr, error) {
		h, _, err := procCreateWindowExW.Call(ex, uintptr(unsafe.Pointer(classes.frame)), uintptr(unsafe.Pointer(t)), wsPopup,
			uintptr(int32(r.Min.X)), uintptr(int32(r.Min.Y)), uintptr(r.Dx()), uintptr(r.Dy()), 0, 0, f.d.inst, 0)
		if h == 0 {
			return 0, err
		}
		procSetLayeredWindowAttributes.Call(h, 0, 255, lwaAlpha)
		f.wins = append(f.wins, h)
		return h, nil
	}
	f.excluded = true
	for _, m := range monitorList {
		for _, r := range []image.Rectangle{
			image.Rect(m.Min.X, m.Min.Y, m.Max.X, m.Min.Y+frameWidth), image.Rect(m.Min.X, m.Max.Y-frameWidth, m.Max.X, m.Max.Y),
			image.Rect(m.Min.X, m.Min.Y, m.Min.X+frameWidth, m.Max.Y), image.Rect(m.Max.X-frameWidth, m.Min.Y, m.Max.X, m.Max.Y),
		} {
			if _, err := add(r); err != nil {
				return err
			}
		}
	}
	// The label, in the top right corner of the main monitor (the one at 0, 0).
	main := monitorList[0]
	for _, m := range monitorList {
		if image.Pt(0, 0).In(m) {
			main = m
		}
	}
	h, err := add(image.Rect(main.Max.X-frameWidth-470, main.Min.Y+frameWidth, main.Max.X-frameWidth, main.Min.Y+frameWidth+24))
	if err != nil {
		return err
	}
	f.label = h
	for _, w := range f.wins {
		if !excludeFromCapture(w) {
			f.excluded = false
		}
	}
	return nil
}

func (f *Frame) paintLabel(hwnd uintptr) {
	var ps paintStruct
	hdc, _, _ := procBeginPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
	var rc windows.Rect
	r := rectOf(hwnd)
	rc.Right, rc.Bottom = int32(r.Dx()), int32(r.Dy())
	red, _, _ := procCreateSolidBrush.Call(0x002020d0)
	procFillRect.Call(hdc, uintptr(unsafe.Pointer(&rc)), red)
	deleteObject(red)
	font, _, _ := procGetStockObject.Call(defaultGUIFont)
	procSelectObject.Call(hdc, font)
	procSetBkMode.Call(hdc, bkTransparent)
	procSetTextColor.Call(hdc, 0x00ffffff)
	text, _ := windows.UTF16FromString(FrameLabel)
	procDrawTextW.Call(hdc, uintptr(unsafe.Pointer(&text[0])), uintptr(len(text)-1), uintptr(unsafe.Pointer(&rc)), dtCenter|dtVCenter|dtSingleLine)
	procEndPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
}

var procDeleteObject = gdi32.NewProc("DeleteObject")

func deleteObject(h uintptr) { procDeleteObject.Call(h) }

func (f *Frame) showWins() {
	for _, w := range f.wins {
		procShowWindow.Call(w, swShowNoActivate)
	}
	f.raise()
}

func (f *Frame) hideWins() {
	for _, w := range f.wins {
		procShowWindow.Call(w, swHide)
	}
}

// raise keeps the frame above other topmost windows that came after it.
func (f *Frame) raise() {
	for _, w := range f.wins {
		procSetWindowPos.Call(w, hwndTopmost, 0, 0, 0, 0, swpNoMove|swpNoSize|swpNoActivate)
	}
}

func (f *Frame) destroy() {
	procKillTimer.Call(f.d.msgW, timerFrame)
	for _, w := range f.wins {
		procDestroyWindow.Call(w)
	}
	f.wins, f.label, f.shown = nil, 0, false
}

// Show shows the frame, made anew for the monitors there are now, and keeps it above.
func (f *Frame) Show() error {
	var err error
	f.d.do(func() {
		if f.shown {
			return
		}
		if err = f.make(); err != nil {
			f.destroy()
			return
		}
		f.shown = true
		f.showWins()
		procSetTimer.Call(f.d.msgW, timerFrame, 300, 0)
	})
	return err
}

// Hide takes the frame away.
func (f *Frame) Hide() { f.d.do(f.destroy) }

// Hidden hides the frame for the moment of a capture where Windows cannot keep it out of captures, and gives what shows
// it again; where Windows keeps it out, it does nothing.
func (f *Frame) Hidden() (restore func()) {
	hid := false
	f.d.do(func() {
		if f.shown && !f.excluded {
			f.hideWins()
			hid = true
		}
	})
	if !hid {
		return func() {}
	}
	return func() {
		f.d.do(func() {
			if f.shown {
				f.showWins()
			}
		})
	}
}

// Shown says whether the frame shows now.
func (f *Frame) Shown() bool {
	var on bool
	f.d.do(func() { on = f.shown })
	return on
}
