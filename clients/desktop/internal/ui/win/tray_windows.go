// The tray icon of the Windows client (DESIGN device-control §1.8, §6.3): Shell_NotifyIconW on the hidden message
// window of the client's thread of windows, its tooltip the client's line, its picture the state's (tray.go draws it),
// its menu on a right click and the Terms page on a left click, and the client's notifications as its balloons (which
// Windows 10 and 11 show as notifications). A menu can be chosen by any program, so its items only narrow or open the
// client's own window, as on Linux. When Explorer starts again (it crashed, or the person restarted it), the icon is
// added again.
package win

import (
	"errors"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/ui"
)

var (
	shell32                    = windows.NewLazySystemDLL("shell32.dll")
	procShellNotifyIconW       = shell32.NewProc("Shell_NotifyIconW")
	procCreatePopupMenu        = user32.NewProc("CreatePopupMenu")
	procAppendMenuW            = user32.NewProc("AppendMenuW")
	procTrackPopupMenuEx       = user32.NewProc("TrackPopupMenuEx")
	procDestroyMenu            = user32.NewProc("DestroyMenu")
	procRegisterWindowMessageW = user32.NewProc("RegisterWindowMessageW")
	procCreateIconIndirect     = user32.NewProc("CreateIconIndirect")
	procDestroyIcon            = user32.NewProc("DestroyIcon")
	procGetCursorPos           = user32.NewProc("GetCursorPos")
	procGetSystemMetricsForDpi = user32.NewProc("GetSystemMetricsForDpi")
	procCreateBitmap           = gdi32.NewProc("CreateBitmap")
	procCreateDIBSection       = gdi32.NewProc("CreateDIBSection")
	taskbarCreated             uint32 // RegisterWindowMessageW("TaskbarCreated"), on the thread of windows
)

// The numbers of shellapi.h and winuser.h the tray uses.
const (
	nimAdd           = 0
	nimModify        = 1
	nimDelete        = 2
	nimSetVersion    = 4
	nifMessage       = 0x01
	nifIcon          = 0x02
	nifTip           = 0x04
	nifInfo          = 0x10
	nifShowTip       = 0x80
	notifyVersion4   = 4
	niifNone         = 0
	wmTray           = wmApp + 2
	wmNull           = 0x0000
	mfString         = 0x0000
	mfPopup          = 0x0010
	tpmReturnCmd     = 0x0100
	tpmNoNotify      = 0x0080
	tpmRightButton   = 0x0002
	smCxSmIcon       = 49
	trayID           = 1
	wmQueryEndSess   = 0x0011
	wmEndSession     = 0x0016
	dibRGBColors     = 0
	biRGB            = 0
	iconPictureDepth = 32
)

type notifyIconData struct {
	size             uint32
	hwnd             uintptr
	id               uint32
	flags            uint32
	callbackMessage  uint32
	icon             uintptr
	tip              [128]uint16
	state, stateMask uint32
	info             [256]uint16
	version          uint32
	infoTitle        [64]uint16
	infoFlags        uint32
	guid             windows.GUID
	balloonIcon      uintptr
}

type iconInfo struct {
	icon               int32
	xHotspot, yHotspot uint32
	mask, color        uintptr
}

// A Tray is the client's icon in the notification area.
type Tray struct {
	d        *Display
	menu     func() []ui.MenuItem
	activate func()

	// Read and written on the thread of windows only.
	icons  map[ui.TrayState]uintptr
	state  ui.TrayState
	tip    string
	added  bool
	opened Activations // one Terms page for each click or Enter

	mu sync.Mutex
}

func copy16(dst []uint16, s string) {
	u, _ := windows.UTF16FromString(s)
	if len(u) > len(dst) {
		u = append(u[:len(dst)-1], 0)
	}
	copy(dst, u)
}

// StartTray shows the client's icon: menu gives the menu's items as they are when it opens, activate is a left click.
func (d *Display) StartTray(menu func() []ui.MenuItem, activate func()) (*Tray, error) {
	t := &Tray{d: d, menu: menu, activate: activate, icons: map[ui.TrayState]uintptr{}, state: ui.TrayOff}
	var err error
	d.do(func() {
		if taskbarCreated == 0 {
			name, _ := windows.UTF16PtrFromString("TaskbarCreated")
			r, _, _ := procRegisterWindowMessageW.Call(uintptr(unsafe.Pointer(name)))
			taskbarCreated = uint32(r)
		}
		for _, st := range []ui.TrayState{ui.TrayOff, ui.TrayIdle, ui.TrayAsking, ui.TrayActing} {
			t.icons[st] = makeIcon(st)
		}
		d.tray = t
		if !t.add() {
			err = errors.New("Windows did not show the Sleutel icon in the tray")
		}
	})
	return t, err
}

// iconSize is the size of a small icon at the system's DPI, as the notification area draws it.
func iconSize() int {
	if procGetSystemMetricsForDpi.Find() == nil && procGetDpiForSystem.Find() == nil {
		dpi, _, _ := procGetDpiForSystem.Call()
		if v, _, _ := procGetSystemMetricsForDpi.Call(smCxSmIcon, dpi); v > 0 {
			return int(v)
		}
	}
	if v := metric(smCxSmIcon); v > 0 {
		return v
	}
	return 16
}

// makeIcon makes the icon of a state from its picture: a 32-bit colour bitmap with straight alpha and an empty mask.
func makeIcon(st ui.TrayState) uintptr {
	size := iconSize()
	img := IconPicture(st, size)
	bi := bitmapInfo{width: int32(size), height: -int32(size), planes: 1, bitCount: iconPictureDepth, compression: biRGB}
	bi.size = uint32(unsafe.Sizeof(bi))
	var bits unsafe.Pointer
	color, _, _ := procCreateDIBSection.Call(0, uintptr(unsafe.Pointer(&bi)), dibRGBColors, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if color == 0 || bits == nil {
		return 0
	}
	px := unsafe.Slice((*byte)(bits), size*size*4)
	for i := 0; i < size*size; i++ {
		r, g, b, a := img.Pix[4*i], img.Pix[4*i+1], img.Pix[4*i+2], img.Pix[4*i+3]
		if a != 0 && a != 255 { // image.RGBA is premultiplied; an icon's alpha is straight
			r, g, b = byte(uint32(r)*255/uint32(a)), byte(uint32(g)*255/uint32(a)), byte(uint32(b)*255/uint32(a))
		}
		px[4*i], px[4*i+1], px[4*i+2], px[4*i+3] = b, g, r, a
	}
	mask, _, _ := procCreateBitmap.Call(uintptr(size), uintptr(size), 1, 1, 0)
	ii := iconInfo{icon: 1, mask: mask, color: color}
	h, _, _ := procCreateIconIndirect.Call(uintptr(unsafe.Pointer(&ii)))
	deleteObject(color)
	deleteObject(mask)
	return h
}

func (t *Tray) data(flags uint32) notifyIconData {
	nd := notifyIconData{hwnd: t.d.msgW, id: trayID, flags: flags}
	nd.size = uint32(unsafe.Sizeof(nd))
	return nd
}

// add puts the icon in the notification area, on the thread of windows.
func (t *Tray) add() bool {
	nd := t.data(nifMessage | nifIcon | nifTip | nifShowTip)
	nd.callbackMessage = wmTray
	nd.icon = t.icons[t.state]
	copy16(nd.tip[:], TipOf(t.tipOrName()))
	r, _, _ := procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&nd)))
	if r == 0 {
		return false
	}
	nd.version = notifyVersion4
	procShellNotifyIconW.Call(nimSetVersion, uintptr(unsafe.Pointer(&nd)))
	t.added = true
	return true
}

func (t *Tray) tipOrName() string {
	if t.tip == "" {
		return "Sleutel client"
	}
	return t.tip
}

// SetStatus shows the client's line as the tooltip and its state as the icon's picture.
func (t *Tray) SetStatus(text string, st ui.TrayState) {
	t.d.do(func() {
		t.tip, t.state = text, st
		if !t.added {
			return
		}
		nd := t.data(nifIcon | nifTip | nifShowTip)
		nd.icon = t.icons[st]
		copy16(nd.tip[:], TipOf(t.tipOrName()))
		procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nd)))
	})
}

// Notify shows a notification of the client's (ui.Notifier).
func (t *Tray) Notify(text string) {
	t.d.do(func() {
		if !t.added {
			return
		}
		title, body := BalloonOf(text)
		nd := t.data(nifInfo)
		copy16(nd.infoTitle[:], title)
		copy16(nd.info[:], body)
		nd.infoFlags = niifNone
		procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nd)))
	})
}

// Status is the tray's line, which SetStatus shows (ui.Notifier).
func (t *Tray) Status(string) {}

// Close takes the icon away.
func (t *Tray) Close() { t.d.do(t.remove) }

func (t *Tray) remove() {
	if t.added {
		nd := t.data(0)
		procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&nd)))
		t.added = false
	}
	for st, h := range t.icons {
		if h != 0 {
			procDestroyIcon.Call(h)
		}
		delete(t.icons, st)
	}
	if t.d.tray == t {
		t.d.tray = nil
	}
}

// event takes the icon's callback (NOTIFYICON_VERSION_4: the event in the low word of lParam), on the thread of windows
// (TrayActionOf decides; a left click comes as WM_LBUTTONUP and NIN_SELECT, and only the second opens the Terms page).
func (t *Tray) event(lParam uintptr) {
	t.eventAt(uint32(lParam&0xffff), time.Now())
}

func (t *Tray) eventAt(code uint32, now time.Time) {
	switch TrayActionOf(code) {
	case TrayMenu:
		t.popup()
	case TrayActivate:
		if t.activate != nil && t.opened.Take(now) {
			go t.activate()
		}
	}
}

// popup shows the menu where the pointer is and runs what was chosen on a goroutine of its own, so that the thread of
// windows goes on.
func (t *Tray) popup() {
	if t.menu == nil {
		return
	}
	entries, acts := MenuOf(t.menu())
	h := buildMenu(entries)
	if h == 0 {
		return
	}
	defer procDestroyMenu.Call(h)
	var pt struct{ x, y int32 }
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	// The menu closes when the person clicks elsewhere only if the window that owns it is in front (Windows' rule for
	// tray menus), and the message after it lets the menu go at once.
	procSetForegroundWindow.Call(t.d.msgW)
	id, _, _ := procTrackPopupMenuEx.Call(h, tpmReturnCmd|tpmNoNotify|tpmRightButton, uintptr(pt.x), uintptr(pt.y), t.d.msgW, 0)
	procPostMessageW.Call(t.d.msgW, wmNull, 0, 0)
	if f := acts[uint32(id)]; f != nil {
		go f()
	}
}

func buildMenu(entries []MenuEntry) uintptr {
	h, _, _ := procCreatePopupMenu.Call()
	if h == 0 {
		return 0
	}
	for _, e := range entries {
		label, _ := windows.UTF16PtrFromString(e.Label)
		if len(e.Sub) > 0 {
			sub := buildMenu(e.Sub)
			procAppendMenuW.Call(h, mfPopup, sub, uintptr(unsafe.Pointer(label)))
			continue
		}
		procAppendMenuW.Call(h, mfString, uintptr(e.ID), uintptr(unsafe.Pointer(label)))
	}
	return h
}
