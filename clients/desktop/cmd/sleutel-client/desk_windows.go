//go:build windows

// What the Windows client sees and uses on this computer for the screen and the mouse and keyboard (DESIGN
// device-control §6.3), put together as the agent takes them on Linux (desk.go): the client's own windows, the frame, the
// stop key, the take-over watch and the lock from internal/ui/win, the screen from internal/screen and the mouse and
// keyboard from internal/input. The run of the client (core.go) is wired to it in the step of P7 that connects the
// Windows client to Sleutel; until then main_windows.go ends after its first-run text, and this file only holds the
// pieces together, so that the compiler checks that each is what the agent takes.
package main

import (
	"sleutel/client/internal/agent"
	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/win"
)

// A winDesk is what the Windows client shows and uses.
type winDesk struct {
	display  *win.Display
	asker    ui.Asker
	shooter  *screen.Shooter // nil where GDI gives no picture
	hands    input.Device    // nil where SendInput is missing
	lock     screen.Lock
	takeover agent.Watcher
	frame    agent.Frame
	stopKey  func(stop func()) error
	close    func()
}

// openWinDesk opens the client's thread of windows and, with it, the screen and the mouse and keyboard. The mouse and
// keyboard come only with the screen: the client uses them only where it sees where the windows are.
func openWinDesk() (*winDesk, error) {
	disp, err := win.Open()
	if err != nil {
		return nil, err
	}
	frame := disp.Frame()
	d := &winDesk{display: disp, asker: disp, lock: disp, takeover: disp, frame: frame, stopKey: disp.GrabStopKey, close: disp.Close}
	if src, err := screen.OpenWindows(); err == nil {
		d.shooter = &screen.Shooter{Src: src, Hide: frame.Hidden}
		if in, err := input.OpenWindows(); err == nil {
			d.hands = in
		}
	}
	return d, nil
}

// wire gives the agent what the desk has.
func (d *winDesk) wire(a *agent.Agent) {
	a.Windows = true
	a.Screen, a.Frame, a.Lock, a.Takeover = d.shooter, d.frame, d.lock, d.takeover
	if d.hands != nil {
		a.Input = d.hands
	}
}
