//go:build linux

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"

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
	windows string // which of the client's windows ask: own, zenity, terminal or none
	x11     bool
	close   func()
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
		d.stopKey = disp.GrabStopKey
		d.close = disp.Close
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

// browser opens an address in the person's browser, or writes it to the terminal where none can be opened.
func browser(address string) error {
	if _, err := exec.LookPath("xdg-open"); err != nil {
		return printAddress(address)
	}
	cmd := exec.Command("xdg-open", address)
	cmd.Stdout, cmd.Stderr = nil, nil
	if err := cmd.Start(); err != nil {
		return printAddress(address)
	}
	go cmd.Wait()
	return nil
}

var errNoTray = tray.ErrNoTray

func isNoTray(err error) bool { return errors.Is(err, errNoTray) }
