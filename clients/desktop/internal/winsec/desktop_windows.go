// The desktop that takes the input now, read for SecureDesktop (winsec.go): OpenInputDesktop and its name. Windows
// shows UAC's prompt, Ctrl+Alt+Del and the lock screen on winlogon's own desktop, which a program of the person's cannot
// open.
package winsec

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32                       = windows.NewLazySystemDLL("user32.dll")
	procOpenInputDesktop         = user32.NewProc("OpenInputDesktop")
	procCloseDesktop             = user32.NewProc("CloseDesktop")
	procGetUserObjectInformation = user32.NewProc("GetUserObjectInformationW")
)

const (
	desktopReadObjects = 0x0001 // DESKTOP_READOBJECTS: enough to ask a desktop its name
	uoiName            = 2      // UOI_NAME
)

// InputDesktop gives the name of the desktop that takes the input now, or why it cannot be opened or named.
func InputDesktop() (string, error) {
	h, _, err := procOpenInputDesktop.Call(0, 0, desktopReadObjects)
	if h == 0 {
		return "", err
	}
	defer procCloseDesktop.Call(h)
	var buf [256]uint16
	var n uint32
	if ok, _, err := procGetUserObjectInformation.Call(h, uoiName, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)*2), uintptr(unsafe.Pointer(&n))); ok == 0 {
		return "", err
	}
	return windows.UTF16ToString(buf[:]), nil
}
