//go:build linux || windows || darwin

// What a start of the client shows before it runs (DESIGN device-control §1.2), decided from given facts so that it is
// tested on Linux for Windows too: the first-run screen until the person went past it once; on Windows the question
// before it installs itself, at each start of a program that is not the installed one; and on Windows the hint about
// the tray icon that Windows 11 hides, once.
package main

import (
	"path/filepath"

	"sleutel/client/internal/store"
)

type startPlan struct {
	firstRun, askInstall, trayHint bool
}

func planStart(goos string, seenFirstRun, seenHint bool, exe string, p store.Paths) startPlan {
	pl := startPlan{firstRun: !seenFirstRun}
	if goos == "windows" {
		pl.askInstall = p.Program != "" && !store.IsInstalled(p, exe)
		pl.trayHint = !seenHint
	}
	return pl
}

// runKeyChange says what Start the client when I sign in does to the Run value on Windows: only the installed program
// writes it (a copy in Downloads would then start at every sign-in, and could be gone the next day), and switching it
// off removes it from any copy, as that only narrows.
func runKeyChange(installed, on bool) (write, remove bool) {
	if !on {
		return false, true
	}
	return installed, false
}

// firstRunMark says the person went past the first-run screen once; trayHintMark that the tray hint was shown.
func firstRunMark(p store.Paths) string { return filepath.Join(p.State, "first-run-seen") }
func trayHintMark(p store.Paths) string { return filepath.Join(p.State, "tray-hint-seen") }
