//go:build linux

// What the Linux client finds on its desktop (DESIGN device-control §6.2): the client's own windows on an X server, the
// screen and the mouse and keyboard on an X11 session, the screen through the portal on a Wayland desktop
// (wayland_linux.go), notifications and the tray over D-Bus, the browser by xdg-open.
package main

import (
	"os"
	"os/exec"
	"time"

	"sleutel/client/internal/input"
	"sleutel/client/internal/portal"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/store"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/tray"
	"sleutel/client/internal/ui/x11"
)

// realDesk finds what this desktop offers: the client's own window on an X server (XWayland too), else zenity on a
// desktop without one, else the terminal the client runs in, else nothing (every question is a No, and the Terms page
// says why); notifications and the tray over the session bus.
func realDesk(interactive bool) *desk {
	d := &desk{open: browser, close: func() {}, windows: "none"}
	disp, err := x11.Open()
	switch {
	case err == nil:
		d.asker, d.windows, d.x11 = disp, "own", true
		d.onShown = func(fn func(any)) { disp.OnShown = func(s x11.Shown) { fn(s) } }
		d.gone = disp.Done()
		d.stopKey = disp.GrabStopKey
		d.close = disp.Close
		// Screenshots on a connection of their own, with the frame hidden for the moment of each capture; on an X11
		// session only: on a Wayland desktop XWayland shows and takes only the windows of X programs, so the screen
		// and the mouse and keyboard wait for the desktop's own portals there (§6.2).
		if os.Getenv("WAYLAND_DISPLAY") != "" {
			break
		}
		if src, err := screen.OpenX11(); err == nil {
			d.shooter = &screen.Shooter{Src: src, Hide: disp.Frame().Hidden}
			d.frame = disp.Frame()
			d.takeover = disp // the raw events of XInput2 its windows read already tell the person's hands
			// The lock of the session, asked over D-Bus at each screenshot and each step (nothing is started for it).
			lock := screen.OpenLock()
			d.lock = lock
			d.close = func() { lock.Close(); src.Close(); disp.Close() }
			// The mouse and keyboard, on a connection of their own; only where the client also sees where windows are.
			if in, err := input.OpenX11(); err == nil {
				d.hands = in
				d.close = func() { in.Close(); lock.Close(); src.Close(); disp.Close() }
			}
		}
	case os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") != "" && fallback.HasZenity():
		d.asker, d.windows = fallback.Zenity{}, "zenity"
	case interactive && fallback.IsTerminal(os.Stdin):
		d.asker, d.windows = fallback.NewTerminal(os.Stdin, os.Stdout), "terminal"
	default:
		d.asker = ui.None{}
	}
	// A Wayland desktop: the screen through its Screenshot portal on GNOME, KDE, Sway and Hyprland (step P9), the
	// client's own windows (XWayland) taken away for the moment of each capture; commands only on any other.
	if env := portal.EnvOf(os.Getenv); env.Wayland != "" {
		var hide func() func()
		if err == nil {
			hide = disp.Hidden
		}
		w := openWayland(env, sessionDial, ownDesktopFile, hide)
		d.notes, d.notesOf, d.noStopKey = w.notes, w.lines, true
		if w.shooter != nil {
			d.shooter, d.lock = w.shooter, w.lock
			before := d.close
			d.close = func() { w.close(); before() }
		}
		// The mouse and keyboard through the desktop's RemoteDesktop portal (GNOME, KDE); the desktop's end of a
		// session, the person's stop in its sharing mark, is the only take-over it tells of.
		if w.hands != nil {
			d.hands, d.takeover = w.hands, w.hands
			// The desktop types only what the layout the person is in has, and counts its screens: its XWayland server
			// says both. Without one, only plain letters, digits and signs are typed, and the screens are not counted.
			if err == nil {
				w.hands.Desk = input.ReadXDesk
				w.hands.Screens = func() (int, error) { x, err := input.ReadXDesk(); return x.Screens, err }
			}
		}
		d.noInput = w.noInput
		// The stop key as a shortcut the desktop binds (its GlobalShortcuts portal); where it does not, the X key grab
		// as before, which reaches the client only while one of its own windows has the keyboard.
		if w.bindStop != nil {
			grab := d.stopKey
			d.stopKey = func(stop func()) error {
				if w.bindStop(stop) || grab == nil {
					return nil
				}
				return grab(stop)
			}
			// The key the desktop bound, as it names it now: its dialog, its settings or a restart of its portal can
			// change it or take it away.
			d.stopKeyNow = func() (string, bool) { t := w.stopKey(); return t, t != "" }
		}
	}
	d.notify = stderrNotes{}
	if os.Getenv("DBUS_SESSION_BUS_ADDRESS") != "" || os.Getenv("XDG_RUNTIME_DIR") != "" {
		if conn, err := store.SessionBus(); err == nil {
			if n := tray.NewNotifier(conn); n != nil {
				d.notify = n
			}
			d.tray = func(menu func() []ui.MenuItem, activate func()) (trayLine, error) {
				t, err := tray.Start(conn, menu, activate)
				if err != nil {
					return nil, err
				}
				return t, nil
			}
		}
	}
	return d
}

// browser opens an address in the person's browser, or writes it to the terminal where none can be opened. The
// Terms page's address holds its one-use token, and a program's arguments can be read by every user of the computer
// (/proc/<pid>/cmdline): the browser is given a page of this person's alone (0600, in a folder of their own) that
// leads it there, and that page is removed a minute later.
func browser(address string) error {
	if _, err := exec.LookPath("xdg-open"); err != nil {
		return printAddress(address)
	}
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		dir = os.TempDir()
	}
	f, err := os.CreateTemp(dir, "sleutel-client-terms-*.html") // 0600
	if err != nil {
		return printAddress(address)
	}
	f.WriteString(redirectPage(address))
	f.Close()
	time.AfterFunc(time.Minute, func() { os.Remove(f.Name()) })
	cmd := exec.Command("xdg-open", "file://"+f.Name())
	cmd.Stdout, cmd.Stderr = nil, nil
	if err := cmd.Start(); err != nil {
		os.Remove(f.Name())
		return printAddress(address)
	}
	go cmd.Wait()
	return nil
}
