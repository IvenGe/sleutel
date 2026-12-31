//go:build linux

package main

import (
	"errors"
	"fmt"
	"html"
	"os"
	"os/exec"
	"time"

	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/store"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/tray"
	"sleutel/client/internal/ui/x11"
)

// A desk is what the client shows on this computer.
type desk struct {
	asker   ui.Asker
	notify  ui.Notifier
	open    func(address string) error // the person's browser
	stopKey func(stop func()) error    // nil where there is no X server
	tray    func(menu func() []tray.Item, activate func()) (*tray.Tray, error)
	display *x11.Display
	shooter *screen.Shooter // screenshots, where the client sees the screen (an X server)
	hands   input.Device    // the mouse and keyboard, where it can use them (XTEST)
	lock    screen.Lock     // whether the screen is locked (logind, the screen saver), where the client sees it
	windows string          // which of the client's windows ask: own, zenity, terminal or none
	x11     bool
	// gone is closed when the X server the client's own windows are on has gone away (the person signed out); nil
	// where the client has none.
	gone  <-chan struct{}
	close func()
}

// noDesk is the desk of the command line when no client runs: it asks nothing and writes to the terminal.
func noDesk() *desk {
	n := ui.None{}
	return &desk{asker: n, notify: n, open: printAddress, windows: "none", close: func() {}}
}

func printAddress(address string) error {
	fmt.Fprintln(os.Stderr, "Open the Terms page of the Sleutel client in your browser: "+address)
	return nil
}

// stderrNotes writes notifications to the terminal, where the desktop has no notification server.
type stderrNotes struct{}

func (stderrNotes) Notify(text string) { fmt.Fprintln(os.Stderr, text) }
func (stderrNotes) Status(string)      {}

// realDesk finds what this desktop offers: the client's own window on an X server (XWayland too), else zenity on a
// desktop without one, else the terminal the client runs in, else nothing (every question is a No, and the Terms page
// says why); notifications and the tray over the session bus.
func realDesk(interactive bool) *desk {
	d := &desk{open: browser, close: func() {}, windows: "none"}
	switch disp, err := x11.Open(); {
	case err == nil:
		d.asker, d.display, d.windows, d.x11 = disp, disp, "own", true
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
	d.notify = stderrNotes{}
	if os.Getenv("DBUS_SESSION_BUS_ADDRESS") != "" || os.Getenv("XDG_RUNTIME_DIR") != "" {
		if conn, err := store.SessionBus(); err == nil {
			if n := tray.NewNotifier(conn); n != nil {
				d.notify = n
			}
			d.tray = func(menu func() []tray.Item, activate func()) (*tray.Tray, error) {
				return tray.Start(conn, menu, activate)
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
	a := html.EscapeString(address)
	fmt.Fprintf(f, "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0;url=%s\"><title>Sleutel client: terms</title><p><a href=\"%s\">Open the Terms page</a></p>\n", a, a)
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

var errNoTray = tray.ErrNoTray

func isNoTray(err error) bool { return errors.Is(err, errNoTray) }
