//go:build windows && wintest

// The test windows (doc.go): each on a thread of its own with its own message loop, as a window of another program
// would be, topmost so that nothing else on the runner's desktop covers it.
package wintest

import (
	"image"
	"runtime"
	"sync"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32                            = windows.NewLazySystemDLL("user32.dll")
	gdi32                             = windows.NewLazySystemDLL("gdi32.dll")
	kernel32                          = windows.NewLazySystemDLL("kernel32.dll")
	procGetModuleHandleW              = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW              = user32.NewProc("RegisterClassExW")
	procCreateWindowExW               = user32.NewProc("CreateWindowExW")
	procDestroyWindow                 = user32.NewProc("DestroyWindow")
	procDefWindowProcW                = user32.NewProc("DefWindowProcW")
	procGetMessageW                   = user32.NewProc("GetMessageW")
	procTranslateMessage              = user32.NewProc("TranslateMessage")
	procDispatchMessageW              = user32.NewProc("DispatchMessageW")
	procPostMessageW                  = user32.NewProc("PostMessageW")
	procPostQuitMessage               = user32.NewProc("PostQuitMessage")
	procSetForegroundWindow           = user32.NewProc("SetForegroundWindow")
	procSendInput                     = user32.NewProc("SendInput")
	procCreateSolidBrush              = gdi32.NewProc("CreateSolidBrush")
	procSetProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
)

// The tests read physical pixels, as the client does (it sets this at its start).
func init() {
	if procSetProcessDpiAwarenessContext.Find() == nil {
		procSetProcessDpiAwarenessContext.Call(^uintptr(3)) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, (HANDLE)-4
	}
}

const (
	wmDestroy     = 0x0002
	wmClose       = 0x0010
	wmEraseBkgnd  = 0x0014
	wmKeyDown     = 0x0100
	wmChar        = 0x0102
	wmLButtonDown = 0x0201
	wsPopup       = 0x80000000
	wsVisible     = 0x10000000
	wsExTopmost   = 0x00000008
	wsExLayered   = 0x00080000
	wsExTransp    = 0x00000020
	wsExToolWin   = 0x00000080
	lwaAlpha      = 0x2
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

// A Window is a test window: where it is, and what it got.
type Window struct {
	HWND uintptr
	Rect image.Rectangle

	brush uintptr // its colour, which it paints itself (windows of one class share the class's background)

	mu     sync.Mutex
	clicks []image.Point // where the left button went down, on the screen
	chars  []uint16      // the UTF-16 units of WM_CHAR
	keys   []uint32      // the virtual keys of WM_KEYDOWN
	done   chan struct{}
}

var (
	classOnce sync.Once
	className *uint16
	wins      sync.Map // HWND → *Window
)

func wndProc(hwnd, m, wParam, lParam uintptr) uintptr {
	if v, ok := wins.Load(hwnd); ok {
		w := v.(*Window)
		if m == wmEraseBkgnd {
			var rc windows.Rect
			procGetClientRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
			procFillRect.Call(wParam, uintptr(unsafe.Pointer(&rc)), w.brush)
			return 1
		}
		w.mu.Lock()
		switch m {
		case wmLButtonDown:
			x, y := int(int16(lParam&0xffff)), int(int16(lParam>>16&0xffff))
			w.clicks = append(w.clicks, image.Pt(w.Rect.Min.X+x, w.Rect.Min.Y+y))
		case wmChar:
			w.chars = append(w.chars, uint16(wParam))
		case wmKeyDown:
			w.keys = append(w.keys, uint32(wParam))
		}
		w.mu.Unlock()
		if m == wmClose {
			procDestroyWindow.Call(hwnd)
			return 0
		}
		if m == wmDestroy {
			procPostQuitMessage.Call(0)
			return 0
		}
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, m, wParam, lParam)
	return r
}

// Open shows a test window of one colour (a COLORREF, 0x00BBGGRR) at r of the screen, until the test ends.
func Open(t *testing.T, title string, r image.Rectangle, colour uint32) *Window {
	t.Helper()
	return open(t, title, r, colour, wsExTopmost)
}

// OpenOverlay shows a window as the overlays of graphics drivers, game bars and recorders are: topmost, half
// transparent, and letting every click through to the window below it.
func OpenOverlay(t *testing.T, title string, r image.Rectangle, colour uint32) *Window {
	t.Helper()
	return open(t, title, r, colour, wsExTopmost|wsExLayered|wsExTransp|wsExToolWin)
}

func open(t *testing.T, title string, r image.Rectangle, colour, ex uint32) *Window {
	t.Helper()
	w := &Window{Rect: r, done: make(chan struct{})}
	made := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer close(w.done)
		inst, _, _ := procGetModuleHandleW.Call(0)
		classOnce.Do(func() {
			className, _ = windows.UTF16PtrFromString("SleutelTestWindow")
			wc := wndClassEx{wndProc: windows.NewCallback(wndProc), instance: inst, className: className}
			wc.size = uint32(unsafe.Sizeof(wc))
			procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
		})
		w.brush, _, _ = procCreateSolidBrush.Call(uintptr(colour))
		tt, _ := windows.UTF16PtrFromString(title)
		h, _, err := procCreateWindowExW.Call(uintptr(ex), uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(tt)), wsPopup|wsVisible,
			uintptr(int32(r.Min.X)), uintptr(int32(r.Min.Y)), uintptr(r.Dx()), uintptr(r.Dy()), 0, 0, inst, 0)
		if h == 0 {
			made <- err
			return
		}
		w.HWND = h
		if ex&wsExLayered != 0 {
			procSetLayeredWindowAttributes.Call(h, 0, 128, lwaAlpha)
		}
		wins.Store(h, w)
		procInvalidateRect.Call(h, 0, 1)
		made <- nil
		for {
			var m msg
			if r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0); int32(r) <= 0 {
				return
			}
			procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
			procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
		}
	}()
	if err := <-made; err != nil {
		t.Fatalf("the test window: %v", err)
	}
	t.Cleanup(w.Close)
	time.Sleep(300 * time.Millisecond) // the desktop's compositor draws it
	return w
}

var (
	procSetLayeredWindowAttributes = user32.NewProc("SetLayeredWindowAttributes")
	procInvalidateRect             = user32.NewProc("InvalidateRect")
	procGetClientRect              = user32.NewProc("GetClientRect")
	procFillRect                   = user32.NewProc("FillRect")
)

// Close closes the window and ends its thread.
func (w *Window) Close() {
	procPostMessageW.Call(w.HWND, wmClose, 0, 0)
	select {
	case <-w.done:
	case <-time.After(5 * time.Second):
	}
}

// Front brings the window to the front, so that it has the keyboard. Windows lets a program do that only when it sent
// the last input: a press of Alt, which no window takes as anything, comes first.
func (w *Window) Front(t *testing.T) {
	t.Helper()
	Front(t, w.HWND)
}

// Front brings any window of this process to the front, as the method does (the client's own question, for one).
func Front(t *testing.T, hwnd uintptr) {
	t.Helper()
	type keybd struct {
		typ         uint32
		vk, scan    uint16
		flags, time uint32
		extra       uintptr
		_           [8]byte // the INPUT union is as large as a MOUSEINPUT
	}
	alt := []keybd{{typ: 1, vk: 0x12}, {typ: 1, vk: 0x12, flags: 2}}
	procSendInput.Call(2, uintptr(unsafe.Pointer(&alt[0])), unsafe.Sizeof(alt[0]))
	procSetForegroundWindow.Call(hwnd)
	for end := time.Now().Add(2 * time.Second); uintptr(windows.GetForegroundWindow()) != hwnd; time.Sleep(20 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("the window did not come to the front")
		}
	}
}

// Clicks are where the left button went down in the window, on the screen.
func (w *Window) Clicks() []image.Point {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]image.Point{}, w.clicks...)
}

// Text is what the window got as characters.
func (w *Window) Text() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return windows.UTF16ToString(append(append([]uint16{}, w.chars...), 0))
}

// Keys are the virtual keys the window got pressed.
func (w *Window) Keys() []uint32 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]uint32{}, w.keys...)
}

// Wait waits up to two seconds for a test of what the window got to hold.
func Wait(ok func() bool) bool {
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return true
		}
	}
	return ok()
}
