//go:build linux || windows || darwin

// What the client shows and uses on this computer, the same on Linux and Windows (DESIGN device-control §1.8, §6.1):
// each system fills a desk of its own (desk.go on Linux, desk_windows.go on Windows), and the rest of the client reads
// only these fields, so that the agent decides alike on both.
package main

import (
	"fmt"
	"html"
	"os"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui"
)

// A trayLine is the tray's icon: its line and its state (internal/ui/tray on Linux, internal/ui/win on Windows).
type trayLine interface {
	SetStatus(text string, s ui.TrayState)
}

// A desk is what the client shows on this computer.
type desk struct {
	asker   ui.Asker
	notify  ui.Notifier
	open    func(address string) error // the person's browser
	stopKey func(stop func()) error    // nil where there is no stop key
	tray    func(menu func() []ui.MenuItem, activate func()) (trayLine, error)
	shooter *screen.Shooter // screenshots, where the client sees the screen
	hands   input.Device    // the mouse and keyboard, where it can use them
	lock    screen.Lock     // whether the screen is locked, where the client sees it
	frame   agent.Frame     // the red frame while Sleutel acts, where the client sees the screen
	// takeover hears the person take over the mouse or keyboard while Sleutel acts on them.
	takeover agent.Watcher
	// onShown hands every window of the client's own, once it is up, to fn (the test hook only); nil where none.
	onShown func(fn func(any))
	// openSystem opens a page of the system's own settings (Windows: ms-settings:taskbar); nil where none.
	openSystem func(uri string) error
	windows    string // which of the client's windows ask: own, zenity, terminal or none
	x11        bool
	// notes are the Terms page's lines of this desktop (a Wayland desktop's: what its portal does, §1.9); notesOf, where
	// set, gives them as they are now (a stop key the desktop bound since).
	notes   []string
	notesOf func() []string
	// noStopKey: the stop key does not reach the client wherever the person is (Wayland): the tray line says where to
	// stop Sleutel instead, unless stopKeyNow says the desktop bound one (its GlobalShortcuts portal), and which.
	noStopKey  bool
	stopKeyNow func() (name string, everywhere bool)
	// noInput says why this desktop gives no app the mouse and keyboard with the person's consent (Sway, Hyprland).
	noInput string
	// gone is closed when the desktop the client's own windows are on has gone away (the person signed out); nil
	// where the client has none.
	gone  <-chan struct{}
	close func()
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

// redirectPage is the page of this person's alone that leads the browser to the Terms page's address: the address
// holds its one-use token, and a program's arguments can be read by other programs, so the browser is given a file
// instead, which is removed a minute later.
func redirectPage(address string) string {
	a := html.EscapeString(address)
	return fmt.Sprintf("<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0;url=%s\"><title>Sleutel client: terms</title><p><a href=\"%s\">Open the Terms page</a></p>\n", a, a)
}
