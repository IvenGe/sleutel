// The tray's menu and the state its icon shows, the same on every desktop (DESIGN device-control §1.8): the tray over
// D-Bus on Linux (internal/ui/tray) and the one of Shell_NotifyIconW on Windows (internal/ui/win) both show these, from
// the client's one list of items and its one line.
package ui

import "strings"

// A MenuItem of the tray's menu: its label, what a click does, and the items under it.
type MenuItem struct {
	Label    string
	On       func()
	Children []MenuItem
}

// The states of the tray's icon: grey while paused or not connected, the client's own colour when idle, amber while
// asking or while programs are left running, red while acting.
type TrayState int

const (
	TrayOff TrayState = iota
	TrayIdle
	TrayAsking
	TrayActing
)

// TrayStateOf reads the client's line (agent.Status) as the icon's state. It reads the line's start only: the rest
// names a chat, whose title may hold any of these words.
func TrayStateOf(status string) TrayState {
	s := strings.TrimPrefix(status, "Sleutel client: ")
	switch {
	case strings.HasPrefix(s, "paused."), strings.HasPrefix(s, "not connected"):
		return TrayOff
	case strings.HasPrefix(s, "asking you"):
		return TrayAsking
	case strings.HasPrefix(s, "running a command"), strings.HasPrefix(s, "using the screen"):
		return TrayActing
	case strings.HasSuffix(s, "still running.") && !strings.Contains(s, "“"):
		return TrayAsking
	}
	return TrayIdle
}
