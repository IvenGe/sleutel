// What the Windows client shows and uses on this computer (DESIGN device-control §1.8, §6.3), put together as the
// agent takes them on Linux (desk.go): the client's own windows, the tray, the frame, the stop key, the take-over watch
// and the lock from internal/ui/win, the screen from internal/screen and the mouse and keyboard from internal/input.
package main

import (
	"fmt"
	"os"
	"sync"
	"time"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/win"
)

// trayNotes shows the client's notifications as the tray icon's, once the tray is up; before, and where Windows shows
// no icon, they go to the terminal the client may have been started from.
type trayNotes struct {
	mu sync.Mutex
	t  *win.Tray
}

func (n *trayNotes) set(t *win.Tray) { n.mu.Lock(); n.t = t; n.mu.Unlock() }

func (n *trayNotes) Notify(text string) {
	n.mu.Lock()
	t := n.t
	n.mu.Unlock()
	if t != nil {
		t.Notify(text)
		return
	}
	fmt.Fprintln(os.Stderr, text)
}

func (n *trayNotes) Status(string) {}

// realDesk opens the client's thread of windows and, with it, the screen and the mouse and keyboard. The mouse and
// keyboard come only with the screen: the client uses them only where it sees where the windows are. Without its
// windows the client asks nothing (every answer is No) and the Terms page says why.
func realDesk(bool) *desk {
	notes := &trayNotes{}
	d := &desk{asker: ui.None{}, notify: notes, open: browser, openSystem: shellOpen, windows: "none", close: func() {}}
	disp, err := win.Open()
	if err != nil {
		return d
	}
	d.asker, d.windows = disp, "own"
	d.onShown = func(fn func(any)) { disp.OnShown = func(s win.Shown) { fn(s) } }
	d.stopKey = disp.GrabStopKey
	d.lock = disp
	d.tray = func(menu func() []ui.MenuItem, activate func()) (trayLine, error) {
		t, err := disp.StartTray(menu, activate)
		if err != nil {
			return nil, err
		}
		notes.set(t)
		return t, nil
	}
	gone := make(chan struct{})
	go func() {
		select {
		case <-disp.Done():
		case <-disp.Ending():
		}
		close(gone)
	}()
	d.gone = gone
	d.close = disp.Close
	frame := disp.Frame()
	if src, err := screen.OpenWindows(); err == nil {
		d.shooter = &screen.Shooter{Src: src, Hide: frame.Hidden}
		d.frame, d.takeover = frame, disp
		if in, err := input.OpenWindows(); err == nil {
			d.hands = in
		}
	}
	return d
}

// shellOpen opens a file or an address as Windows opens it (the person's browser, a page of Settings).
func shellOpen(target string) error {
	verb, _ := windows.UTF16PtrFromString("open")
	t, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, verb, t, nil, nil, windows.SW_SHOWNORMAL)
}

// browser opens the Terms page in the person's browser through a page of their own in their own temporary folder
// (redirectPage), so that the one-use address is in no program's arguments; the page is removed a minute later.
func browser(address string) error {
	f, err := os.CreateTemp("", "sleutel-client-terms-*.html")
	if err != nil {
		return printAddress(address)
	}
	f.WriteString(redirectPage(address))
	f.Close()
	time.AfterFunc(time.Minute, func() { os.Remove(f.Name()) })
	if err := shellOpen(f.Name()); err != nil {
		os.Remove(f.Name())
		return printAddress(address)
	}
	return nil
}
