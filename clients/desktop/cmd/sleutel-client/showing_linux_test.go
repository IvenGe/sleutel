//go:build linux

// The askers the Linux client uses say while a window of their own is open (DESIGN device-control §2.8, rule 1 on
// Wayland): the client's own windows through XWayland, a zenity dialog, a question in the terminal; none where there is
// none. The mouse and keyboard of a Wayland desktop send nothing of Sleutel's meanwhile.
package main

import (
	"context"
	"os"
	"testing"

	"sleutel/client/internal/input"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/x11"
)

func TestEveryRealLinuxAskerSaysWhetherAWindowOfItsOwnIsOpen(t *testing.T) {
	for name, a := range map[string]ui.Asker{
		"x11 (XWayland)": (*x11.Display)(nil),
		"zenity":         fallback.Zenity{},
		"terminal":       fallback.NewTerminal(os.Stdin, os.Stdout),
		"none":           ui.None{},
	} {
		if _, ok := a.(ui.Shower); !ok {
			t.Errorf("%s: says nothing of its windows, so a batch's input would go out while one is open", name)
		}
	}
}

// The mouse and keyboard of a Wayland desktop ask the desk's own asker, the one whose windows are on the screen, before
// each thing they send: the agent's asker can be another (a test's, the test hook's).
func TestTheWaylandHandsAskTheDesksOwnWindowsBeforeTheySendAnything(t *testing.T) {
	open := false
	d := &desk{asker: showingAsker{&open}, hands: &input.Wayland{}, close: func() {}, open: printAddress, notify: stderrNotes{}}
	c := newCore(d)
	c.a.Asker = yes{}
	w := d.hands.(*input.Wayland)
	if w.Busy == nil || w.Busy() {
		t.Fatal("no window is open")
	}
	open = true
	if !w.Busy() {
		t.Error("a window of the desk's own is open")
	}
}

// showingAsker is an asker whose window is open while *open is.
type showingAsker struct{ open *bool }

func (showingAsker) Ask(context.Context, ui.Question) terms.Answer { return terms.No }
func (showingAsker) Confirm(context.Context, ui.Confirmation) bool { return false }
func (s showingAsker) Showing() bool                               { return *s.open }
