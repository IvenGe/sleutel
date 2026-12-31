//go:build darwin

// What the Mac client does its own way (DESIGN device-control §1.2, §6.4, §7.10): its name for the pairing, its start
// at sign-in through SMAppService.mainApp, what an uninstall can and cannot remove (the app itself is moved to the
// Trash by the person; macOS's privacy entries are reset with tccutil), and the terminal it asks in until its own
// windows come.
package main

import (
	"context"
	"errors"
	"os"
	"os/exec"

	"golang.org/x/sys/unix"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/ui/mac"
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

// isTerminal says whether the client runs in a terminal it may ask in where it has no window of its own (a subcommand
// such as pair in Terminal, before AppKit runs).
func isTerminal() bool { return fallback.IsTerminal(os.Stdin) }

// noTrayText says why no menu-bar icon shows.
const noTrayText = mac.NoMenuBarText

// noWindowsText says why every question is a No: AppKit's event loop, which the client's own windows need, does not
// run (macOS gave the program no window server, or it was started outside its app's way).
const noWindowsText = "The Sleutel client could not open its own windows on this Mac, and it does not run in a terminal, so every question is answered No. Open Sleutel client from Applications."

// osNotes are the Terms page's lines of this system: macOS's own grants for the screen and the mouse and keyboard,
// each given or not as macOS answered at the client's start (where the client can use them at all), and a start at
// sign-in that waits for the person.
func (c *core) osNotes() []string {
	var out []string
	if c.desk.tray != nil && !c.noTray {
		out = append(out, mac.HiddenText)
	}
	if n, ok := c.desk.notify.(*mac.Notes); ok && n.Off() {
		out = append(out, mac.NotesOffText)
	}
	if c.desk.shooter != nil {
		out = append(out, app.MacGrantLines(mac.Grants())...)
	}
	if !c.a.State().Terms.Settings.StartAtSignIn {
		return out
	}
	if t := store.SignInText(store.SignInStatus()); t != "" {
		out = append(out, t)
	}
	return out
}

// stopKeyName is the stop key as a Mac's keyboard names it.
const stopKeyName = mac.StopKeyName

// The Terms page's buttons for macOS's grants that are missing.
const (
	askScreenButton = "Ask macOS and open Screen & System Audio Recording"
	askInputButton  = "Ask macOS and open Accessibility"
)

// grants are macOS's grants the Terms page offers to have asked, where the client can use the screen at all: each one
// missing has a button that has macOS show its own question (it shows it once) and opens its pane of System Settings.
// macOS asks the person; nothing is granted here.
func (c *core) grants() (func() []localui.GrantView, func(context.Context, string) (string, error)) {
	if c.desk.shooter == nil {
		return nil, nil
	}
	views := func() []localui.GrantView {
		g := mac.Grants()
		var out []localui.GrantView
		if g.Read && !g.Screen {
			out = append(out, localui.GrantView{ID: "screen", Text: app.ScreenMissingText, Button: askScreenButton})
		}
		if g.Read && (!g.PostEvents || !g.Trusted) {
			out = append(out, localui.GrantView{ID: "input", Text: app.InputMissingText, Button: askInputButton})
		}
		return out
	}
	ask := func(_ context.Context, id string) (string, error) {
		switch id {
		case "screen":
			mac.AskScreen()
			c.desk.openSystem(app.ScreenPane)
		case "input":
			mac.AskInput()
			c.desk.openSystem(app.AccessibilityPane)
		default:
			return "", errors.New("There is no such permission to ask for.")
		}
		return app.RestartText, nil
	}
	return views, ask
}

// installSelf is the Windows client's: a Mac's app is moved to Applications by the person.
func (c *core) installSelf(exe string) error { return errors.New("moved to Applications by you") }

// startInstalled is the Windows client's.
func startInstalled(p store.Paths) error { return errors.New("not on this system") }

// osWire hands the runner what only a Mac's runner tells: when macOS shows that a command does not answer for itself,
// the local log says so once; the Terms page's line follows on its own (Runner.Disclaims).
func (c *core) osWire() {
	c.runner.OnDisclaimLost = func() { c.a.Log.Add(logbook.Entry{From: "terms", Event: shell.DisclaimLostText}) }
}

// menuName is the menu the client's icon opens on this system, where Stop and Resume are.
const menuName = agent.MenuBarMenu
