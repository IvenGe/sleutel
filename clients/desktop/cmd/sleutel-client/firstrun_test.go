//go:build linux || windows

// What a start of the client shows before it runs (DESIGN device-control §1.2): the first-run screen once, and on
// Windows the question before it installs itself and the hint about the tray icon. Pure, so it is tested on Linux too.
package main

import (
	"testing"

	"sleutel/client/internal/store"
)

func TestAStartShowsTheFirstRunScreenThenOnWindowsAsksBeforeItInstallsItself(t *testing.T) {
	p := store.WindowsPathsFor(map[string]string{"LOCALAPPDATA": `C:\Users\you\AppData\Local`, "APPDATA": `C:\Users\you\AppData\Roaming`, "USERPROFILE": `C:\Users\you`})
	downloads := `C:\Users\you\Downloads\sleutel-client.exe`
	for _, c := range []struct {
		name         string
		goos         string
		seen, hinted bool
		exe          string
		p            store.Paths
		want         startPlan
	}{
		{"Linux, the first start", "linux", false, false, "/home/you/sleutel-client", store.Paths{}, startPlan{firstRun: true}},
		{"Linux, later starts", "linux", true, false, "/home/you/sleutel-client", store.Paths{}, startPlan{}},
		{"Windows, the first start from Downloads", "windows", false, false, downloads, p, startPlan{firstRun: true, askInstall: true, trayHint: true}},
		{"Windows, the installed program's first start", "windows", true, false, p.Program, p, startPlan{trayHint: true}},
		{"Windows, the installed program later", "windows", true, true, p.Program, p, startPlan{}},
		{"Windows, Run once chosen before: asked again", "windows", true, true, downloads, p, startPlan{askInstall: true}},
		{"Windows without a folder for programs", "windows", false, false, downloads, store.Paths{}, startPlan{firstRun: true, trayHint: true}},
	} {
		if got := planStart(c.goos, c.seen, c.hinted, c.exe, c.p); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}

func TestOnWindowsOnlyTheInstalledProgramStartsAtSignIn(t *testing.T) {
	for _, c := range []struct {
		installed, on, write, remove bool
	}{
		{true, true, true, false},   // the installed program, Start at sign-in on: the Run value names it
		{false, true, false, false}, // a program run once: it writes no Run value, and keeps the installed one's
		{true, false, false, true},  // switched off: the value goes
		{false, false, false, true}, // switched off from a program run once: the value goes too, that only narrows
	} {
		if w, r := runKeyChange(c.installed, c.on); w != c.write || r != c.remove {
			t.Errorf("installed %v, on %v: write %v remove %v", c.installed, c.on, w, r)
		}
	}
}
