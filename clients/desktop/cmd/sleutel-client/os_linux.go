//go:build linux

// What the Linux client does its own way (DESIGN device-control §1.2, §6.2, §7.10): its name for the pairing, its
// .desktop and autostart files, how an uninstall removes its program, and the terminal it may ask in.
package main

import (
	"context"
	"errors"
	"os"
	"strings"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/store"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/ui/tray"
)

const osName = "linux"

func osText() string {
	b, _ := os.ReadFile("/etc/os-release")
	for _, line := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(line, "PRETTY_NAME="); ok {
			return strings.Trim(v, `"'`)
		}
	}
	return "Linux"
}

// desktopFiles writes the .desktop file, by which the desktop knows the client, and the autostart file while Start
// the client when I sign in is on.
func (c *core) desktopFiles(autostart bool) {
	if exe, err := os.Executable(); err == nil {
		store.WriteDesktopFiles(c.p, exe, autostart)
	}
}

// removeProgram removes the program of an uninstall when it is the person's own file (in their home folder); a program
// a package installed is the package manager's to remove. It gives what it says, and what it could not remove.
func (c *core) removeProgram() (lines, left []string) {
	exe, err := os.Executable()
	if err != nil {
		return nil, nil
	}
	if home := c.p.Home; home != "" && strings.HasPrefix(exe, home+"/") {
		if err := os.Remove(exe); err != nil {
			left = append(left, exe+": "+err.Error())
		}
		return nil, left
	}
	return nil, []string{"the program itself, " + exe + ": remove it with your package manager (sudo apt remove sleutel-client), or delete it"}
}

// isTerminal says whether the client runs in a terminal it may ask in, where no window of its own can.
func isTerminal() bool { return fallback.IsTerminal(os.Stdin) }

// noTrayText says why no tray icon shows.
var noTrayText = tray.ErrNoTray.Error()

// noWindowsText says why every question is a No.
const noWindowsText = "This computer has no window the client can draw and no terminal it runs in, so every question is answered No. Start the client in a terminal, or on a desktop with an X server."

// osNotes are the Terms page's lines of this system.
func (c *core) osNotes() []string { return nil }

// installSelf is the Windows client's: a Linux client is installed by its archive or its package.
func (c *core) installSelf(exe string) error {
	return errors.New("installed by its archive or package")
}

// startInstalled is the Windows client's.
func startInstalled(p store.Paths) error { return errors.New("not on this system") }

// stopKeyName is the stop key as this system's keyboards name it.
const stopKeyName = "Ctrl+Alt+Shift+Esc"

// grants are the system's own grants the Terms page offers to have asked: this system has none the client asks for.
func (c *core) grants() (func() []localui.GrantView, func(context.Context, string) (string, error)) {
	return nil, nil
}

// osWire hands the runner what only some systems' runners tell; Linux has nothing more.
func (c *core) osWire() {}

// menuName is the menu the client's icon opens on this system, where Stop and Resume are.
const menuName = agent.TrayMenu
