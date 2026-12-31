//go:build darwin

// What the Mac client shows and uses (DESIGN device-control §1.8, §6.4). Where the main thread runs AppKit's event loop
// (internal/ui/mac Main): the client's own windows (NSAlert, answered only by the person's own click), the menu-bar
// item with its line and menu, macOS's notifications, the screen (screencapture of each display), the mouse and
// keyboard (CGEventPost), the lock of the session, the frame, the take-over watch (an active event tap only while
// Sleutel acts) and the stop key Control+Option+Shift+Esc. Without that loop (a subcommand in a terminal): questions in
// the terminal it was started from, else none (every question is a No, and the Terms page says why). macOS's own
// grants are checked, never worked round: without them the agent refuses as refused-by-os and says which is missing.
// The person's browser opens the Terms page by /usr/bin/open.
package main

import (
	"os"
	"os/exec"
	"time"

	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/mac"
)

func realDesk(interactive bool) *desk {
	d := &desk{open: browser, openSystem: openSystem, close: func() {}, windows: "none", notify: stderrNotes{}}
	if !mac.Running() { // no event loop on the main thread: no window, no frame and no stop key, so neither screen nor input
		if interactive && fallback.IsTerminal(os.Stdin) {
			d.asker, d.windows = fallback.NewTerminal(os.Stdin, os.Stdout), "terminal"
		} else {
			d.asker = ui.None{}
		}
		return d
	}
	asker := mac.NewAsker()
	d.asker, d.windows = asker, "own"
	d.onShown = func(fn func(any)) { asker.OnShown = func(s mac.Shown) { fn(s) } }
	d.notify = mac.NewNotes(stderrNotes{})
	d.tray = func(menu func() []ui.MenuItem, activate func()) (trayLine, error) {
		b, err := mac.StartMenuBar(menu, activate)
		if err != nil {
			return nil, err
		}
		return b, nil
	}
	d.stopKey = mac.StopKey
	src, err := screen.OpenMac(mac.ScreenPermitted)
	if err != nil {
		return d
	}
	frame := mac.NewFrame()
	src.SetFrame(frame.Has)
	d.shooter = &screen.Shooter{Src: src, Hide: frame.Hidden}
	d.frame = frame
	d.lock = screen.MacSession{}
	d.takeover = mac.Watcher{}
	// The mouse and keyboard, only where the client also sees where the windows are.
	if in, err := input.OpenMac(screen.MacDisplays, src.Focus, mac.Layout, mac.InputPermitted); err == nil {
		d.hands = in
	}
	return d
}

// openSystem opens a page of System Settings (an x-apple.systempreferences: address) or an address, as macOS opens it.
func openSystem(uri string) error {
	cmd := exec.Command("/usr/bin/open", uri)
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

// browser opens an address in the person's browser. The Terms page's address holds its one-use token, and a
// program's arguments can be read by every user of this Mac (ps): /usr/bin/open is given a page of this person's alone
// (0600, in their own temporary folder) that leads the browser there, and that page is removed a minute later.
func browser(address string) error {
	f, err := os.CreateTemp("", "sleutel-client-terms-*.html") // $TMPDIR: the person's own folder, 0700
	if err != nil {
		return printAddress(address)
	}
	f.WriteString(redirectPage(address))
	f.Close()
	time.AfterFunc(time.Minute, func() { os.Remove(f.Name()) })
	cmd := exec.Command("/usr/bin/open", f.Name())
	if err := cmd.Start(); err != nil {
		os.Remove(f.Name())
		return printAddress(address)
	}
	go cmd.Wait()
	return nil
}
