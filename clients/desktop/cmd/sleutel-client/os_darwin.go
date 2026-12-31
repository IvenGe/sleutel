//go:build darwin

// What the Mac client does its own way (DESIGN device-control §1.2, §6.4, §7.10): its name for the pairing, its start
// at sign-in through SMAppService.mainApp, what an uninstall can and cannot remove (the app itself is moved to the
// Trash by the person; macOS's privacy entries are reset with tccutil), and the terminal it asks in until its own
// windows come.
package main

import (
	"errors"
	"os"
	"os/exec"

	"golang.org/x/sys/unix"

	"sleutel/client/internal/app"
	"sleutel/client/internal/store"
	"sleutel/client/internal/ui/fallback"
)

const osName = "macos"

// osText names this Mac by its version (kern.osproductversion, as sw_vers says it).
func osText() string {
	v, _ := unix.Sysctl("kern.osproductversion")
	return app.MacText(v)
}

// desktopFiles keeps the start at sign-in as Start the client when I sign in says (SMAppService.mainApp).
func (c *core) desktopFiles(autostart bool) {
	if err := store.SetStartAtSignIn(c.p, autostart); err != nil {
		c.notify.Notify(err.Error())
	}
}

// removeProgram ends the start at sign-in and resets what macOS allowed Sleutel client (tccutil), and says what the
// person removes: the app itself, which a running program does not move to the Trash.
func (c *core) removeProgram() (lines, left []string) {
	if err := store.SetStartAtSignIn(c.p, false); err != nil {
		left = append(left, "the start when you sign in: "+err.Error())
	}
	if err := exec.Command("/usr/bin/tccutil", "reset", "All", app.BundleID).Run(); err != nil {
		left = append(left, "what macOS allowed Sleutel client (tccutil reset): "+err.Error())
	}
	lines = append(lines, "Check System Settings › Privacy & Security: macOS keeps its own list of what Sleutel client may use.")
	exe, _ := os.Executable()
	if b, ok := app.BundleOf(exe); ok {
		left = append(left, "the app itself, "+b+": move it to the Trash")
	} else if exe != "" {
		left = append(left, "the program itself, "+exe+": delete it")
	}
	return lines, left
}

// isTerminal says whether the client runs in a terminal it may ask in: the Mac client's own windows come in a later
// version.
func isTerminal() bool { return fallback.IsTerminal(os.Stdin) }

// noTrayText says why no menu-bar icon shows.
const noTrayText = "This version of the Sleutel client for Mac shows no menu-bar icon yet, so it is only visible in the terminal it runs in."

// noWindowsText says why every question is a No.
const noWindowsText = "This version of the Sleutel client for Mac has no window of its own yet, and it does not run in a terminal, so every question is answered No. Start it in Terminal: \"/Applications/Sleutel client.app/Contents/MacOS/sleutel-client\" run"

// osNotes are the Terms page's lines of this system: a start at sign-in that waits for the person.
func (c *core) osNotes() []string {
	if !c.a.State().Terms.Settings.StartAtSignIn {
		return nil
	}
	if t := store.SignInText(store.SignInStatus()); t != "" {
		return []string{t}
	}
	return nil
}

// installSelf is the Windows client's: a Mac's app is moved to Applications by the person.
func (c *core) installSelf(exe string) error { return errors.New("moved to Applications by you") }

// startInstalled is the Windows client's.
func startInstalled(p store.Paths) error { return errors.New("not on this system") }
