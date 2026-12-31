// The tray's icon follows the client's line, the same on every desktop (DESIGN device-control §1.8).
package ui

import "testing"

func TestTheTrayIconShowsWhatTheClientDoesNow(t *testing.T) {
	for status, want := range map[string]TrayState{
		"Sleutel client: connected to sleutel.example.org. Nothing is happening.":                          TrayIdle,
		"Sleutel client: not connected; trying again.":                                                     TrayOff,
		"Sleutel client: paused. Nothing will happen until you resume.":                                    TrayOff,
		"Sleutel client: asking you about the chat “Plan the trip”.":                                       TrayAsking,
		"Sleutel client: 2 programs that Sleutel commands started are still running.":                      TrayAsking,
		"Sleutel client: running a command for the chat “Plan the trip”.":                                  TrayActing,
		"Sleutel client: using the screen for the chat “Plan the trip”. Press Ctrl+Alt+Shift+Esc to stop.": TrayActing,
		"Sleutel client: running a command for the chat “paused, not connected”.":                          TrayActing,
		"Sleutel client: using the screen for the chat “still running”. Press Ctrl+Alt+Shift+Esc to stop.": TrayActing,
		"Sleutel client: asking you about the chat “running a command”.":                                   TrayAsking,
	} {
		if got := TrayStateOf(status); got != want {
			t.Errorf("%q: %v, want %v", status, got, want)
		}
	}
}
