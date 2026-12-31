// The screen of a Windows desktop (DESIGN device-control §6.3): a GDI BitBlt of the virtual screen, every monitor in
// it, at negative coordinates where a monitor is left of or above the main one; the top-level windows with their
// programs and integrity levels (made into the screen's windows by winlist.go); the window in front, which has the
// keyboard; and whether the desktop that takes the input is the person's own. The client is per-monitor DPI aware
// (cmd/sleutel-client sets it first), so every coordinate is a physical pixel. Nothing is started to take the picture:
// the client asks GDI itself, as any program of the person's can.
package screen

import (
	"errors"
	"image"
	"os"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/winsec"
)

var (
	user32                       = windows.NewLazySystemDLL("user32.dll")
	gdi32                        = windows.NewLazySystemDLL("gdi32.dll")
	procGetSystemMetrics         = user32.NewProc("GetSystemMetrics")
	procGetDC                    = user32.NewProc("GetDC")
	procReleaseDC                = user32.NewProc("ReleaseDC")
	procGetWindowRect            = user32.NewProc("GetWindowRect")
	procIsIconic                 = user32.NewProc("IsIconic")
	procGetWindowLongW           = user32.NewProc("GetWindowLongW")
	procInternalGetWindowText    = user32.NewProc("InternalGetWindowText")
	procGetWindowDisplayAffinity = user32.NewProc("GetWindowDisplayAffinity")
	procCreateCompatibleDC       = gdi32.NewProc("CreateCompatibleDC")
	procCreateDIBSection         = gdi32.NewProc("CreateDIBSection")
	procSelectObject             = gdi32.NewProc("SelectObject")
	procBitBlt                   = gdi32.NewProc("BitBlt")
	procDeleteObject             = gdi32.NewProc("DeleteObject")
	procDeleteDC                 = gdi32.NewProc("DeleteDC")
)

const (
	smXVirtualScreen  = 76
	smYVirtualScreen  = 77
	smCXVirtualScreen = 78
	smCYVirtualScreen = 79

	srcCopy    = 0x00cc0020
	captureBlt = 0x40000000 // layered windows too: many apps' menus, tooltips and popups are

	dwmwaCloaked          = 14
	wdaExcludeFromCapture = 0x11
)

// gwlExStyle is GWL_EXSTYLE, a negative index: a variable, so that it converts to the register's value.
var gwlExStyle int32 = -20

// Win is the screen of the Windows desktop the client runs on.
type Win struct {
	self int
	own  uint32
}

// OpenWindows opens the screen of this desktop. own is the client's integrity level, against which every window's
// process is read.
func OpenWindows() (*Win, error) {
	if err := procBitBlt.Find(); err != nil {
		return nil, err
	}
	return &Win{self: os.Getpid(), own: winsec.OwnIntegrity()}, nil
}

func metric(i uintptr) int {
	v, _, _ := procGetSystemMetrics.Call(i)
	return int(int32(v))
}

// Bounds is the virtual screen: the rectangle round every monitor.
func (w *Win) Bounds() image.Rectangle {
	x, y := metric(smXVirtualScreen), metric(smYVirtualScreen)
	return image.Rect(x, y, x+metric(smCXVirtualScreen), y+metric(smCYVirtualScreen))
}

// The windows EnumWindows lists, gathered by one callback: Windows allows a program only so many callbacks, so the
// one is made once and the lists it fills take turns.
var (
	enumMu   sync.Mutex
	enumList []windows.HWND
	enumOnce sync.Once
	enumCB   uintptr
)

func topWindows() ([]windows.HWND, error) {
	enumOnce.Do(func() {
		enumCB = windows.NewCallback(func(h windows.HWND, _ uintptr) uintptr {
			enumList = append(enumList, h)
			return 1
		})
	})
	enumMu.Lock()
	defer enumMu.Unlock()
	enumList = nil
	if err := windows.EnumWindows(enumCB, nil); err != nil {
		return nil, err
	}
	return enumList, nil
}

// process is what the client read of a window's process: its program's file name and its integrity level.
type process struct {
	image     string
	integrity winsec.Process
}

func readProcess(pid uint32) process {
	p := process{integrity: winsec.ProcessIntegrity(pid)}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return p
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n := uint32(len(buf))
	if windows.QueryFullProcessImageName(h, 0, &buf[0], &n) == nil {
		path := windows.UTF16ToString(buf[:n])
		p.image = path[strings.LastIndexAny(path, `\/`)+1:]
	}
	return p
}

func windowText(h windows.HWND) string {
	// InternalGetWindowText reads the title Windows keeps: GetWindowText would send WM_GETTEXT to a window of this
	// process, and wait on its thread.
	buf := make([]uint16, 512)
	n, _, _ := procInternalGetWindowText.Call(uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return windows.UTF16ToString(buf[:n])
}

// Raw reads what WinWindows needs of every top-level window, top first.
func (w *Win) Raw() ([]WinWindow, error) {
	hs, err := topWindows()
	if err != nil {
		return nil, err
	}
	procs := map[uint32]process{}
	out := make([]WinWindow, 0, len(hs))
	for _, h := range hs {
		var ww WinWindow
		ww.Handle = uint32(h)
		ww.Visible = windows.IsWindowVisible(h)
		if !ww.Visible {
			continue
		}
		if r, _, _ := procIsIconic.Call(uintptr(h)); r != 0 {
			ww.Iconic = true
		}
		var cloaked uint32
		if windows.DwmGetWindowAttribute(h, dwmwaCloaked, unsafe.Pointer(&cloaked), 4) == nil && cloaked != 0 {
			ww.Cloaked = true
		}
		var rc windows.Rect
		if ok, _, _ := procGetWindowRect.Call(uintptr(h), uintptr(unsafe.Pointer(&rc))); ok == 0 {
			continue
		}
		ww.Rect = image.Rect(int(rc.Left), int(rc.Top), int(rc.Right), int(rc.Bottom))
		ex, _, _ := procGetWindowLongW.Call(uintptr(h), uintptr(gwlExStyle))
		ww.ExStyle = uint32(ex)
		var aff uint32
		if ok, _, _ := procGetWindowDisplayAffinity.Call(uintptr(h), uintptr(unsafe.Pointer(&aff))); ok != 0 && aff == wdaExcludeFromCapture {
			ww.Excluded = true
		}
		var pid uint32
		windows.GetWindowThreadProcessId(h, &pid)
		ww.PID = int(pid)
		p, ok := procs[pid]
		if !ok {
			p = readProcess(pid)
			procs[pid] = p
		}
		ww.Image, ww.Integrity, ww.IntegrityErr = p.image, p.integrity.Integrity, p.integrity.Err
		cls := make([]uint16, 256)
		if n, err := windows.GetClassName(h, &cls[0], int32(len(cls))); err == nil {
			ww.Class = windows.UTF16ToString(cls[:n])
		}
		ww.Title = windowText(h)
		out = append(out, ww)
	}
	return out, nil
}

// Windows are the screen's windows from the bottom up (winlist.go).
func (w *Win) Windows() ([]Window, error) {
	raw, err := w.Raw()
	if err != nil {
		return nil, err
	}
	return WinWindows(raw, w.self, w.own), nil
}

// Focus is the window in front, which has the keyboard (0 for none: the secure desktop, or nothing in front).
func (w *Win) Focus() (uint32, error) { return uint32(windows.GetForegroundWindow()), nil }

// Secure says whether the desktop that takes the input now is not the person's own.
func (w *Win) Secure() bool {
	name, err := winsec.InputDesktop()
	return winsec.SecureDesktop(name, err)
}

// bitmapInfo is BITMAPINFOHEADER: a picture of 32 bits a pixel, its rows from the top down (a negative height).
type bitmapInfo struct {
	Size                         uint32
	Width, Height                int32
	Planes, BitCount             uint16
	Compression, SizeImage       uint32
	XPelsPerMeter, YPelsPerMeter int32
	ClrUsed, ClrImportant        uint32
}

// Grab copies a part of the virtual screen with BitBlt: the windows the client keeps out of captures are not in it, and
// what a window shows black to captures (DRM video, a window with WDA_MONITOR) is black.
func (w *Win) Grab(r image.Rectangle) (*image.RGBA, error) {
	if r.Empty() {
		return nil, errors.New("that part is outside the screen")
	}
	screenDC, _, _ := procGetDC.Call(0)
	if screenDC == 0 {
		return nil, errors.New("Windows gave no picture of the screen (GetDC)")
	}
	defer procReleaseDC.Call(0, screenDC)
	mem, _, _ := procCreateCompatibleDC.Call(screenDC)
	if mem == 0 {
		return nil, errors.New("Windows gave no picture of the screen (CreateCompatibleDC)")
	}
	defer procDeleteDC.Call(mem)
	bi := bitmapInfo{Size: uint32(unsafe.Sizeof(bitmapInfo{})), Width: int32(r.Dx()), Height: -int32(r.Dy()), Planes: 1, BitCount: 32}
	var bits unsafe.Pointer
	bmp, _, _ := procCreateDIBSection.Call(mem, uintptr(unsafe.Pointer(&bi)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 || bits == nil {
		return nil, errors.New("Windows gave no picture of the screen (CreateDIBSection)")
	}
	defer procDeleteObject.Call(bmp)
	old, _, _ := procSelectObject.Call(mem, bmp)
	defer procSelectObject.Call(mem, old)
	if ok, _, err := procBitBlt.Call(mem, 0, 0, uintptr(r.Dx()), uintptr(r.Dy()), screenDC, uintptr(int32(r.Min.X)), uintptr(int32(r.Min.Y)), srcCopy|captureBlt); ok == 0 {
		return nil, errors.New("Windows gave no picture of the screen: " + err.Error())
	}
	img := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	src := unsafe.Slice((*byte)(bits), r.Dx()*r.Dy()*4)
	for i := 0; i < len(src); i += 4 { // B, G, R and a byte that is no colour
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = src[i+2], src[i+1], src[i], 0xff
	}
	return img, nil
}
