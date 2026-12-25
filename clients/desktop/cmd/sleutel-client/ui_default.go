//go:build linux

package main

import "sleutel/client/internal/ui"

// newUI gives the client's windows, notifications and tray. A build without windows asks nothing (every answer is
// No) and writes its notices to the terminal; the windows of each desktop, and the test hook of a test build, are
// put here by files of their own.
var newUI = func() (ui.Asker, ui.Notifier, ui.Window) {
	n := ui.None{}
	return n, n, n
}
