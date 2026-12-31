//go:build darwin

// What the Mac client shows and uses in this version (DESIGN device-control §6.4): questions in the terminal it was
// started from, else none (every question is a No, and the Terms page says why), notifications in that terminal, and
// the person's browser for the Terms page by /usr/bin/open. The client's own windows, the menu-bar item, the frame,
// the stop key, the screen and the mouse and keyboard fill the same desk fields in the steps that follow.
package main

import (
	"os"
	"os/exec"
	"time"

	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
)

func realDesk(interactive bool) *desk {
	d := &desk{open: browser, close: func() {}, windows: "none", notify: stderrNotes{}}
	if interactive && fallback.IsTerminal(os.Stdin) {
		d.asker, d.windows = fallback.NewTerminal(os.Stdin, os.Stdout), "terminal"
	} else {
		d.asker = ui.None{}
	}
	return d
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
