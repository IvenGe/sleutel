//go:build linux

// The desk of the Linux client on a Wayland desktop (DESIGN device-control §6.2, step P9), against a pretend portal on a
// private dbus-daemon: on GNOME, KDE, Sway and Hyprland it writes its .desktop file and registers its app id before it
// asks the portal anything, then sees the screen through the Screenshot portal, with the lock of the session and the
// Terms page's lines of that desktop; every other Wayland desktop, and one without a portal, keeps commands only.
package main

import (
	"errors"
	"image"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/app"
	"sleutel/client/internal/portal"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/store"
	"sleutel/client/internal/testbus"
)

// waylandBus is a private bus with a pretend portal of the given interfaces (nil: none at all), whose registry finds
// .desktop files only in the test's own applications folder.
func waylandBus(t *testing.T, versions map[string]uint32, withPortal bool) (string, *testbus.Portal, string) {
	t.Helper()
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Stop)
	apps := filepath.Join(t.TempDir(), "applications")
	if !withPortal {
		return b.Addr, nil, apps
	}
	fake, err := testbus.ServePortal(b.Addr, versions, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	fake.Set(func(p *testbus.Portal) { p.DesktopDirs = []string{apps} })
	t.Cleanup(fake.Close)
	return b.Addr, fake, apps
}

func dialer(addr string) func() (*dbus.Conn, error) {
	return func() (*dbus.Conn, error) { return dbus.Connect(addr) }
}

func writerIn(apps string) func() error {
	return func() error {
		return store.WriteDesktopFile(store.Paths{DesktopFile: filepath.Join(apps, app.AppID+".desktop")}, "/opt/sleutel-client")
	}
}

func TestOnGNOMEWaylandTheClientDeskSeesTheScreenThroughThePortal(t *testing.T) {
	addr, fake, _ := waylandBus(t, nil, true)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_DATA_HOME", filepath.Join(home, "share"))
	t.Setenv("DISPLAY", "")
	t.Setenv("WAYLAND_DISPLAY", "wayland-0")
	t.Setenv("XDG_CURRENT_DESKTOP", "GNOME")
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", addr)
	fake.Set(func(p *testbus.Portal) { p.DesktopDirs = []string{filepath.Join(home, "share", "applications")} })
	d := realDesk(false)
	defer d.close()
	if d.shooter == nil || d.lock == nil || d.hands == nil || d.takeover == nil || !d.noStopKey {
		t.Fatalf("GNOME on Wayland: screen %v lock %v hands %v take-over %v no stop key %v", d.shooter != nil, d.lock != nil, d.hands != nil, d.takeover != nil, d.noStopKey)
	}
	if !slices.Contains(d.notes, portal.AsksText) || !slices.Contains(d.notes, portal.NoBlankText) {
		t.Errorf("notes %q", d.notes)
	}
	if m := fake.Methods(); len(m) == 0 || m[0] != testbus.RegistryIface+".Register" {
		t.Errorf("Register comes first: %v", m)
	}
	if _, err := os.Stat(filepath.Join(home, "share", "applications", app.AppID+".desktop")); err != nil {
		t.Errorf("the .desktop file: %v", err)
	}
	img, err := d.shooter.Take(image.Rectangle{}, screen.Private{PID: os.Getpid()})
	if err != nil || img.Bounds() != fake.Picture.Bounds() {
		t.Fatalf("screenshot %v, %v", img, err)
	}
}

func TestWhatTheClientFindsOnEachWaylandDesktop(t *testing.T) {
	for _, c := range []struct {
		what     string
		env      portal.Env
		versions map[string]uint32
		portal   bool
		screen   bool
		line     string
		calls    bool
		hands    bool
	}{
		{"GNOME", portal.Env{Wayland: "wayland-0", Display: ":0", CurrentDesktop: "GNOME"}, nil, true, true, portal.AsksText, true, true},
		{"KDE", portal.Env{Wayland: "wayland-0", Display: ":1", CurrentDesktop: "KDE"}, nil, true, true, portal.CommandsText, true, true},
		{"KDE with an older RemoteDesktop", portal.Env{Wayland: "wayland-0", CurrentDesktop: "KDE"}, map[string]uint32{testbus.RegistryIface: 1, testbus.ScreenshotIf: 2, testbus.RemoteIface: 1, testbus.ScreenCastIf: 4}, true, true, portal.NoRemoteText, true, false},
		{"Sway", portal.Env{Wayland: "wayland-1", CurrentDesktop: "sway"}, map[string]uint32{testbus.RegistryIface: 1, testbus.ScreenshotIf: 2}, true, true, portal.WLRootsText, true, false},
		{"Hyprland", portal.Env{Wayland: "wayland-1", Hyprland: "x"}, map[string]uint32{testbus.RegistryIface: 1, testbus.ScreenshotIf: 2, testbus.ShortcutsIface: 1}, true, true, portal.WLRootsText, true, false},
		{"GNOME without a portal", portal.Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, nil, false, false, portal.NoPortalText("xdg-desktop-portal"), false, false},
		{"GNOME whose portal has no Screenshot", portal.Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, map[string]uint32{testbus.RegistryIface: 1, testbus.RemoteIface: 2}, true, false, portal.NoPortalText("xdg-desktop-portal"), true, false},
		{"another Wayland desktop", portal.Env{Wayland: "wayland-1", CurrentDesktop: "COSMIC"}, nil, true, false, portal.OtherText, false, false},
	} {
		t.Run(c.what, func(t *testing.T) {
			addr, fake, apps := waylandBus(t, c.versions, c.portal)
			var hidden int
			w := openWayland(c.env, dialer(addr), writerIn(apps), func() func() { hidden++; return func() {} })
			defer w.close()
			if (w.shooter != nil) != c.screen || (c.screen && w.lock == nil) || (w.hands != nil) != c.hands {
				t.Fatalf("screen %v lock %v hands %v", w.shooter != nil, w.lock != nil, w.hands != nil)
			}
			if !slices.Contains(w.notes, c.line) {
				t.Errorf("notes %q, want %q", w.notes, c.line)
			}
			if fake == nil {
				return
			}
			calls := fake.Methods()
			if c.calls != (len(calls) > 0) {
				t.Errorf("calls %v", calls)
			}
			if !c.calls {
				return
			}
			if calls[0] != testbus.RegistryIface+".Register" {
				t.Errorf("Register first: %v", calls)
			}
			if c.screen {
				if _, err := w.shooter.Take(image.Rectangle{}, screen.Private{}); err != nil || hidden != 1 {
					t.Errorf("a screenshot: %v, own windows hidden %d times", err, hidden)
				}
			}
		})
	}
}

func TestWithAnOlderPortalTheClientStartsItselfInAScopeOfItsAppIDThenAsks(t *testing.T) {
	versions := testbus.DefaultVersions()
	delete(versions, testbus.RegistryIface)
	addr, fake, apps := waylandBus(t, versions, true)
	sd, err := testbus.ServeSystemd(addr)
	if err != nil {
		t.Fatal(err)
	}
	defer sd.Close()
	defer func(w time.Duration) { scopeWait = w }(scopeWait)
	scopeWait = 100 * time.Millisecond // the pretend user manager moves nobody: the client says so and goes on
	w := openWayland(portal.Env{Wayland: "wayland-0", CurrentDesktop: "KDE"}, dialer(addr), writerIn(apps), nil)
	defer w.close()
	units := sd.Units()
	if len(units) != 1 || units[0].Name != portal.ScopeUnit(app.AppID, os.Getpid()) {
		t.Fatalf("units %v", units)
	}
	if w.shooter == nil || !slices.Contains(w.notes, noScopeText) {
		t.Errorf("screen %v notes %q", w.shooter != nil, w.notes)
	}
	// The first connection only tried to register (an older portal has no registry to hear it); every call the portal
	// had came after the scope, on a connection of its own.
	senders := map[string]bool{}
	for _, c := range fake.Calls() {
		senders[c.Sender] = true
		if c.Method == testbus.RegistryIface+".Register" {
			t.Errorf("an older portal has no registry: %v", fake.Methods())
		}
	}
	if len(senders) != 1 || len(fake.Calls()) == 0 {
		t.Errorf("connections %v, calls %v", senders, fake.Methods())
	}
}

func TestAPortalThatDoesNotAcceptTheAppIDLeavesCommandsOnly(t *testing.T) {
	addr, _, _ := waylandBus(t, nil, true)
	// No .desktop file is written where the pretend registry looks: it refuses the app id.
	w := openWayland(portal.Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, dialer(addr), func() error { return nil }, nil)
	defer w.close()
	if w.shooter != nil || len(w.notes) == 0 || !strings.HasPrefix(w.notes[len(w.notes)-1], registerFailedText) {
		t.Errorf("screen %v notes %q", w.shooter != nil, w.notes)
	}
}
