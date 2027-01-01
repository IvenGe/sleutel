//go:build linux && x11test

// What an X server says of the desktop to the Wayland mouse and keyboard (the tag x11test, under xvfb-run, where Xvfb
// stands in for a desktop's XWayland): one screen, the keyboard map of the layout in use, and Caps Lock off.
package input

import "testing"

func TestTheXServerSaysItsScreensKeyboardMapAndCapsLock(t *testing.T) {
	d, err := ReadXDesk()
	if err != nil {
		t.Fatal(err)
	}
	if d.Screens != 1 || d.Caps {
		t.Errorf("screens %d, Caps Lock %v", d.Screens, d.Caps)
	}
	if _, err := TypeSyms("ls -la ~/Mail\n", &d); err != nil {
		t.Errorf("plain text on the test server's map: %v", err)
	}
	if _, err := TypeSyms("€", &d); err == nil {
		t.Error("the test server's US map has no €")
	}
}
