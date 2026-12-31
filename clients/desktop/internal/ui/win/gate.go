// Package win shows the client's own windows on Windows and hears the person at the computer (DESIGN device-control
// §1.8, §2.8, §6.1, §6.3): the question and the confirmation, drawn by the client itself as on X11 (no button control
// that a BM_CLICK, a WM_COMMAND or UI Automation's Invoke could press); the frame, four topmost layered windows kept out
// of every capture; the stop key; the take-over and the real presses through the low-level hooks; and the lock through
// the session's notifications. This file holds the decisions, pure: which hook event is the person's, when a button of
// the client's window was chosen, what a key is to the window's keyboard, and the lock. display_windows.go does the
// rest, on one thread of its own.
package win

import (
	"time"

	"sleutel/client/internal/screen"
)

// FrameLabel is the label in the frame's top right corner while Sleutel acts (§1.8), the same as on X11.
const FrameLabel = "Sleutel is using this computer · Ctrl+Alt+Shift+Esc stops it"

// Guard is how long after the window appeared, or was uncovered, it takes no input.
const Guard = time.Second

// The messages and flags of the low-level hooks (winuser.h).
const (
	wmKeyDown     = 0x0100
	wmKeyUp       = 0x0101
	wmSysKeyDown  = 0x0104
	wmSysKeyUp    = 0x0105
	wmMouseMove   = 0x0200
	wmLButtonDown = 0x0201
	wmLButtonUp   = 0x0202
	wmRButtonDown = 0x0204
	wmRButtonUp   = 0x0205
	wmMButtonDown = 0x0207
	wmMButtonUp   = 0x0208
	wmMouseWheel  = 0x020a
	wmXButtonDown = 0x020b
	wmXButtonUp   = 0x020c
	wmMouseHWheel = 0x020e

	llmhfInjected        = 0x01 // MSLLHOOKSTRUCT.flags
	llmhfLowerILInjected = 0x02
	llkhfLowerILInjected = 0x02 // KBDLLHOOKSTRUCT.flags
	llkhfInjected        = 0x10
)

// An Event is one event the low-level hooks saw: of the mouse (its message and the screen point) or of the keyboard
// (its message and virtual key), with the hook's flags.
type Event struct {
	Mouse bool
	Msg   uint32
	X, Y  int
	VK    uint32
	Flags uint32
}

// Injected says whether a program sent the event (SendInput, mouse_event, keybd_event; also from a lower integrity
// level), as the hook's flags say; the person's own mouse and keyboard send none.
func (e Event) Injected() bool {
	if e.Mouse {
		return e.Flags&(llmhfInjected|llmhfLowerILInjected) != 0
	}
	return e.Flags&(llkhfInjected|llkhfLowerILInjected) != 0
}

// pressing says whether the event presses something or moves the pointer: a key or a button down, the wheel turned.
func (e Event) pressing() bool {
	switch e.Msg {
	case wmKeyDown, wmSysKeyDown, wmMouseMove, wmLButtonDown, wmRButtonDown, wmMButtonDown, wmXButtonDown, wmMouseWheel, wmMouseHWheel:
		return true
	}
	return false
}

// TakesOver says whether an event is the person at this computer using the mouse or keyboard while Sleutel acts: a key
// or a button pressed, the wheel turned or the pointer moved, that no program sent. A key or a button let go is not: it
// was pressed before, as the click on Allow that let the batch go.
func TakesOver(e Event) bool { return e.pressing() && !e.Injected() }

// A Gate decides whether a button of one of the client's windows was chosen by the person at this computer (§2.8): a
// press and a release of the left button over the same button, both the person's own, after the pointer got there by
// the person's own hand, not within the first second after the window could be seen whole, and not while another
// window covers it.
type Gate struct {
	since time.Time // when the window could last be seen whole; zero while it is covered
	moved bool      // the person moved the pointer since then, and no program moved it after
	down  int       // the button the person pressed, -1 for none
	shift bool      // the person holds Shift (for Shift+Tab)
}

// NewGate is the gate of a window that is not shown yet.
func NewGate() *Gate { return &Gate{down: -1} }

// Visible says the window can be seen whole (true) or is covered, partly or wholly (false). Each time it can be seen
// again, the first second starts again, and the pointer must move anew.
func (g *Gate) Visible(on bool, now time.Time) {
	switch {
	case !on:
		g.since, g.moved, g.down = time.Time{}, false, -1
	case g.since.IsZero():
		g.since, g.moved, g.down = now, false, -1
	}
}

func (g *Gate) ready(now time.Time) bool { return !g.since.IsZero() && now.Sub(g.since) >= Guard }

// Mouse takes an event of the mouse hook. over is the button of the window under the event's point, -1 for none (off
// the window, on no button, or another window over it there). It gives the button chosen, or -1.
func (g *Gate) Mouse(e Event, over int, now time.Time) int {
	if e.Injected() {
		// A program moved the pointer, or pressed or let go: what the person does next counts only after a move of
		// their own, and a press half done is undone.
		g.moved, g.down = false, -1
		return -1
	}
	switch e.Msg {
	case wmMouseMove:
		if !g.since.IsZero() {
			g.moved = true
		}
	case wmLButtonDown:
		g.down = -1
		if g.ready(now) && g.moved && over >= 0 {
			g.down = over
		}
	case wmLButtonUp:
		chosen := g.down
		g.down = -1
		if chosen >= 0 && over == chosen && g.ready(now) {
			return chosen
		}
	case wmRButtonDown, wmMButtonDown, wmXButtonDown:
		g.down = -1
	}
	return -1
}

// Key takes an event of the keyboard hook, which sees every key whatever window has the keyboard; focused says the
// client's window has it. It gives the key's name for the window's keyboard (x11.Keys: Tab, ISO_Left_Tab, Return,
// Escape, space, a small letter), or false for a key that is not the window's. A key a program sent, or one in the first
// second or while the window is covered, is a key that is no letter of the word: it starts the word again and chooses
// nothing.
func (g *Gate) Key(e Event, focused bool, now time.Time) (string, bool) {
	if e.Mouse {
		return "", false
	}
	down := e.Msg == wmKeyDown || e.Msg == wmSysKeyDown
	if !e.Injected() && (e.VK == 0xa0 || e.VK == 0xa1 || e.VK == 0x10) {
		g.shift = down
	}
	if !down || !focused {
		return "", false
	}
	if e.Injected() || !g.ready(now) {
		return "not the person's", true
	}
	switch {
	case e.VK == 0x09 && g.shift:
		return "ISO_Left_Tab", true
	case e.VK == 0x09:
		return "Tab", true
	case e.VK == 0x0d:
		return "Return", true
	case e.VK == 0x1b:
		return "Escape", true
	case e.VK == 0x20:
		return "space", true
	case e.VK >= 'A' && e.VK <= 'Z':
		return string(rune(e.VK - 'A' + 'a')), true
	}
	return "another key", true
}

// The session's states and notifications (wtsapi32.h): WTSINFOEX's SessionFlags, and WM_WTSSESSION_CHANGE's codes.
const (
	wtsSessionStateLock   = 0
	wtsSessionStateUnlock = 1

	wtsConsoleConnect    = 0x1
	wtsConsoleDisconnect = 0x2
	wtsRemoteConnect     = 0x3
	wtsRemoteDisconnect  = 0x4
	wtsSessionLock       = 0x7
	wtsSessionUnlock     = 0x8
)

// LockOf is the lock of the session at the start, from WTSQuerySessionInformation's SessionFlags: a session Windows
// cannot say of, or that cannot be asked, is unknown (and the agent then refuses the mouse and keyboard).
func LockOf(flags uint32, err error) screen.LockState {
	switch {
	case err != nil:
		return screen.LockUnknown
	case flags == wtsSessionStateLock:
		return screen.Locked
	case flags == wtsSessionStateUnlock:
		return screen.Unlocked
	}
	return screen.LockUnknown
}

// LockAfter is the lock after a session notification. A session whose console another user took, or whose remote
// connection ended, shows nothing of its screen to the person, and comes back on the sign-in screen: it counts as
// locked until Windows says it is unlocked.
func LockAfter(was screen.LockState, event uint32) screen.LockState {
	switch event {
	case wtsSessionLock, wtsConsoleDisconnect, wtsRemoteDisconnect:
		return screen.Locked
	case wtsSessionUnlock:
		return screen.Unlocked
	}
	return was
}

// The modifiers of RegisterHotKey.
const (
	modAlt      = 0x0001
	modControl  = 0x0002
	modShift    = 0x0004
	modNoRepeat = 0x4000
)

// StopKey is the stop key as RegisterHotKey takes it: Ctrl+Alt+Shift+Esc, once a press, not again while it is held.
func StopKey() (mods, vk uint32) { return modControl | modAlt | modShift | modNoRepeat, 0x1b }
