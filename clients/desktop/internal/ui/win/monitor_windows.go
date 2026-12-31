// What Windows says of the monitor a window of the client's opens on (DESIGN device-control §6.1, §6.3): its work area,
// its DPI, the text size the person set, and the border Windows adds to a window at that DPI. layout.go decides from
// these.
package win

import (
	"image"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var (
	shcore                       = windows.NewLazySystemDLL("shcore.dll")
	procGetDpiForMonitor         = shcore.NewProc("GetDpiForMonitor")
	procMonitorFromPoint         = user32.NewProc("MonitorFromPoint")
	procGetMonitorInfoW          = user32.NewProc("GetMonitorInfoW")
	procAdjustWindowRectExForDpi = user32.NewProc("AdjustWindowRectExForDpi")
)

type monitorInfo struct {
	size    uint32
	monitor windows.Rect
	work    windows.Rect
	flags   uint32
}

// pointerMonitor gives the work area and the DPI of the monitor the pointer is on (the person looks there); the main
// monitor's at 96 dpi where Windows says nothing.
func pointerMonitor() (image.Rectangle, int) {
	work := image.Rect(0, 0, metric(0), metric(1))
	dpi := 96
	if procGetDpiForSystem.Find() == nil {
		if v, _, _ := procGetDpiForSystem.Call(); v > 0 {
			dpi = int(v)
		}
	}
	var pt struct{ x, y int32 }
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	// MonitorFromPoint takes the POINT by value: both halves in one register on amd64 and arm64.
	h, _, _ := procMonitorFromPoint.Call(uintptr(uint32(pt.x))|uintptr(uint32(pt.y))<<32, 2) // MONITOR_DEFAULTTONEAREST
	if h == 0 {
		return work, dpi
	}
	mi := monitorInfo{}
	mi.size = uint32(unsafe.Sizeof(mi))
	if r, _, _ := procGetMonitorInfoW.Call(h, uintptr(unsafe.Pointer(&mi))); r != 0 {
		work = image.Rect(int(mi.work.Left), int(mi.work.Top), int(mi.work.Right), int(mi.work.Bottom))
	}
	if procGetDpiForMonitor.Find() == nil {
		var x, y uint32
		if r, _, _ := procGetDpiForMonitor.Call(h, 0, uintptr(unsafe.Pointer(&x)), uintptr(unsafe.Pointer(&y))); r == 0 && x > 0 { // MDT_EFFECTIVE_DPI
			dpi = int(x)
		}
	}
	return work, dpi
}

// textScale is Settings › Accessibility › Text size, in percent (100 when it was never set).
func textScale() int {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Accessibility`, registry.QUERY_VALUE)
	if err != nil {
		return 100
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("TextScaleFactor")
	if err != nil {
		return 100
	}
	return int(v)
}

// windowBorder is what Windows adds round a client area of this style at this DPI: the frame and the caption.
func windowBorder(style, ex uintptr, dpi int) image.Point {
	var rc windows.Rect
	if procAdjustWindowRectExForDpi.Find() == nil {
		procAdjustWindowRectExForDpi.Call(uintptr(unsafe.Pointer(&rc)), style, 0, ex, uintptr(dpi))
	} else {
		procAdjustWindowRectEx.Call(uintptr(unsafe.Pointer(&rc)), style, 0, ex)
	}
	return image.Pt(int(rc.Right-rc.Left), int(rc.Bottom-rc.Top))
}
