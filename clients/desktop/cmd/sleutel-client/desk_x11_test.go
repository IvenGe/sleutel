//go:build linux && x11test

// The desk the client finds on a real X server (the tag x11test, under xvfb-run): on an X11 session it sees the screen,
// uses the mouse and keyboard, and reads the lock and the take-over; on a Wayland desktop, whose XWayland shows and
// takes only the windows of X programs, it asks in its own windows there and does neither (DESIGN device-control §6.2:
// X11 is DISPLAY set and no WAYLAND_DISPLAY).
package main

import (
	"os"
	"testing"

	"sleutel/client/internal/screen/testwin"
)

func TestOnAnX11SessionTheClientSeesTheScreenAndOnAWaylandDesktopItDoesNotThroughXWayland(t *testing.T) {
	if os.Getenv("DISPLAY") == "" {
		t.Fatal("the tests of the tag x11test run under xvfb-run, with DISPLAY set")
	}
	// An X server starts again when its last client leaves, as between the two desks below: one that meets it half
	// done finds no X server. testwin keeps one connection to it open for the whole run.
	testwin.Dial(t)
	// No session bus of the person's: the desk finds no tray and no notifications here.
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "")
	t.Setenv("XDG_RUNTIME_DIR", "")
	t.Setenv("WAYLAND_DISPLAY", "")
	d := realDesk(false)
	if d.windows != "own" || d.shooter == nil || d.hands == nil || d.lock == nil {
		t.Errorf("an X11 session: windows %q, screen %v, hands %v, lock %v", d.windows, d.shooter != nil, d.hands != nil, d.lock != nil)
	}
	d.close()

	t.Setenv("WAYLAND_DISPLAY", "wayland-0")
	d = realDesk(false)
	defer d.close()
	if d.windows != "own" || d.shooter != nil || d.hands != nil || d.lock != nil {
		t.Errorf("a Wayland desktop: windows %q, screen %v, hands %v, lock %v", d.windows, d.shooter != nil, d.hands != nil, d.lock != nil)
	}
}
