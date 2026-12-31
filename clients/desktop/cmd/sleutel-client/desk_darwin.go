//go:build darwin

// What the Mac client shows and uses (DESIGN device-control §6.4): questions in the terminal it was started from, else
// none (every question is a No, and the Terms page says why), notifications in that terminal, the person's browser for
// the Terms page by /usr/bin/open; and, where the main thread runs AppKit's event loop (internal/ui/mac Main), the
// screen (screencapture of each display) and the lock of the session. macOS's own grants are checked, never worked
// round: without them the agent refuses as refused-by-os and says which is missing. The mouse and keyboard come with
// the frame, the stop key and the take-over watch; the client's own windows and the menu-bar item after them.
package main

import (
	"os"
	"os/exec"
	"time"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/mac"
)

func realDesk(interactive bool) *desk {
	d := &desk{open: browser, openSystem: openSystem, close: func() {}, windows: "none", notify: stderrNotes{}}
	if interactive && fallback.IsTerminal(os.Stdin) {
		d.asker, d.windows = fallback.NewTerminal(os.Stdin, os.Stdout), "terminal"
	} else {
		d.asker = ui.None{}
	}
	if !mac.Running() { // no event loop on the main thread: no frame and no stop key, so neither screen nor input
		return d
	}
	src, err := screen.OpenMac(mac.ScreenPermitted)
	if err != nil {
		return d
	}
	d.shooter = &screen.Shooter{Src: src}
	d.lock = screen.MacSession{}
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
