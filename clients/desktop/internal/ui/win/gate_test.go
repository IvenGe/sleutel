// The decisions of the client's own windows on Windows over given hook events (DESIGN device-control §1.8, §2.8,
// §6.3): an event of WH_MOUSE_LL or WH_KEYBOARD_LL without the injected flags is the person's, so it takes over a batch;
// a button of the client's window acts only after the person's own press and release over it, not in its first second,
// not while another window covers it, and not after a program moved the pointer there; the keyboard says No, and
// allows only with the word the window shows; and the lock follows the session's notifications.
package win

import (
	"errors"
	"testing"
	"time"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui/x11"
)

var errFake = errors.New("WTSQuerySessionInformation: the session cannot be asked")

func mouse(msg uint32, x, y int, flags uint32) Event {
	return Event{Mouse: true, Msg: msg, X: x, Y: y, Flags: flags}
}

func key(msg, vk, flags uint32) Event { return Event{Msg: msg, VK: vk, Flags: flags} }

func TestAnEventNoProgramSentIsThePersonTakingOver(t *testing.T) {
	cases := []struct {
		name   string
		e      Event
		person bool
	}{
		{"the person moves the mouse", mouse(wmMouseMove, 10, 10, 0), true},
		{"the person presses the left button", mouse(wmLButtonDown, 10, 10, 0), true},
		{"the person turns the wheel", mouse(wmMouseWheel, 10, 10, 0), true},
		{"the person presses a side button", mouse(wmXButtonDown, 10, 10, 0), true},
		{"the person presses a key", key(wmKeyDown, 0x41, 0), true},
		{"the person presses Alt", key(wmSysKeyDown, 0xa4, 0), true},
		{"Sleutel's own move (SendInput)", mouse(wmMouseMove, 10, 10, llmhfInjected), false},
		{"another program's click from a lower integrity level", mouse(wmLButtonDown, 10, 10, llmhfInjected|llmhfLowerILInjected), false},
		{"a key Sleutel types", key(wmKeyDown, 0x41, llkhfInjected), false},
		{"a key from a program at a lower level", key(wmKeyDown, 0x41, llkhfInjected|llkhfLowerILInjected), false},
		// Let go of: it was pressed before, as the click on Allow that let the batch go.
		{"the person lets go of the button", mouse(wmLButtonUp, 10, 10, 0), false},
		{"the person lets go of a key", key(wmKeyUp, 0x0d, 0), false},
		{"the person lets go of Alt", key(wmSysKeyUp, 0xa4, 0), false},
	}
	for _, c := range cases {
		if got := TakesOver(c.e); got != c.person {
			t.Errorf("%s: TakesOver = %v, want %v", c.name, got, c.person)
		}
	}
}

func TestAButtonOfTheClientsWindowActsOnlyOnThePersonsOwnPressAndReleaseOverIt(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	const allow, no = 0, 2
	ready := func() *Gate {
		g := NewGate()
		g.Visible(true, t0)
		g.Mouse(mouse(wmMouseMove, 400, 300, 0), allow, later)
		return g
	}
	click := func(g *Gate, flags uint32, over int, at time.Time) int {
		g.Mouse(mouse(wmLButtonDown, 400, 300, flags), over, at)
		return g.Mouse(mouse(wmLButtonUp, 400, 300, flags), over, at)
	}
	if got := click(ready(), 0, allow, later); got != allow {
		t.Errorf("the person's click on Allow: %d", got)
	}
	if got := click(ready(), llmhfInjected, allow, later); got != -1 {
		t.Errorf("an injected click on Allow answers nothing: %d", got)
	}
	// The person's press, and a program's release: nothing.
	g := ready()
	g.Mouse(mouse(wmLButtonDown, 400, 300, 0), allow, later)
	if got := g.Mouse(mouse(wmLButtonUp, 400, 300, llmhfInjected), allow, later); got != -1 {
		t.Errorf("an injected release after a real press: %d", got)
	}
	// Pressed on Allow, let go on Don't allow (or off the window): nothing.
	g = ready()
	g.Mouse(mouse(wmLButtonDown, 400, 300, 0), allow, later)
	if got := g.Mouse(mouse(wmLButtonUp, 600, 300, 0), no, later); got != -1 {
		t.Errorf("pressed on Allow, let go elsewhere: %d", got)
	}
	// In the window's first second: nothing; after it, the same click counts.
	g = NewGate()
	g.Visible(true, t0)
	g.Mouse(mouse(wmMouseMove, 400, 300, 0), allow, t0.Add(100*time.Millisecond))
	if got := click(g, 0, allow, t0.Add(500*time.Millisecond)); got != -1 {
		t.Errorf("a click in the first second: %d", got)
	}
	if got := click(g, 0, allow, later); got != allow {
		t.Errorf("a click after the first second: %d", got)
	}
	// A program moved the pointer onto Allow, and the person only clicked: nothing, until they move it themselves.
	g = ready()
	g.Mouse(mouse(wmMouseMove, 400, 300, llmhfInjected), allow, later)
	if got := click(g, 0, allow, later); got != -1 {
		t.Errorf("a click where a program put the pointer: %d", got)
	}
	g.Mouse(mouse(wmMouseMove, 401, 300, 0), allow, later)
	if got := click(g, 0, allow, later); got != allow {
		t.Errorf("a click after the person's own move: %d", got)
	}
	// Another window covers the client's: nothing, and when it is seen whole again its first second starts again.
	g = ready()
	g.Visible(false, later)
	if got := click(g, 0, allow, later); got != -1 {
		t.Errorf("a click while covered: %d", got)
	}
	g.Visible(true, later)
	g.Mouse(mouse(wmMouseMove, 400, 300, 0), allow, later)
	if got := click(g, 0, allow, later.Add(200*time.Millisecond)); got != -1 {
		t.Errorf("a click just after the window was uncovered: %d", got)
	}
	if got := click(g, 0, allow, later.Add(2*time.Second)); got != allow {
		t.Errorf("a click a second after: %d", got)
	}
	// Not over a button (over is -1: off the window, another window over it at that point): nothing. A right
	// click is no choice.
	if got := click(ready(), 0, -1, later); got != -1 {
		t.Errorf("a click beside the buttons: %d", got)
	}
	g = ready()
	g.Mouse(mouse(wmRButtonDown, 400, 300, 0), allow, later)
	if got := g.Mouse(mouse(wmRButtonUp, 400, 300, 0), allow, later); got != -1 {
		t.Errorf("a right click: %d", got)
	}
}

func TestTheKeyboardOfTheClientsWindowSaysNoAndAllowsOnlyWithItsWord(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	d := x11.Dialog{Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Default: 2}
	press := func(g *Gate, k *x11.Keys, vk, flags uint32, focused bool, at time.Time) int {
		sym, ok := g.Key(key(wmKeyDown, vk, flags), focused, at)
		g.Key(key(wmKeyUp, vk, flags), focused, at)
		if !ok {
			return -1
		}
		return k.Key(d, sym)
	}
	g := NewGate()
	g.Visible(true, t0)
	k := x11.NewKeys(d, "bcdfg")
	// Enter and Escape choose Don't allow, as on every desktop.
	if got := press(g, k, 0x0d, 0, true, later); got != 2 {
		t.Errorf("Enter: %d", got)
	}
	if got := press(g, k, 0x1b, 0, true, later); got != 2 {
		t.Errorf("Escape: %d", got)
	}
	// Tab to Allow once, the word typed, then space: Allow once.
	press(g, k, 0x09, 0, true, later) // Tab: from Don't allow to Allow once
	for _, c := range "BCDFG" {
		press(g, k, uint32(c), 0, true, later)
	}
	if got := press(g, k, 0x20, 0, true, later); got != 0 {
		t.Errorf("the word and space on Allow once: %d", got)
	}
	// The same, but a program typed one letter of it: the word starts again, and space chooses nothing.
	for i, c := range "BCDFG" {
		flags := uint32(0)
		if i == 2 {
			flags = llkhfInjected
		}
		press(g, k, uint32(c), flags, true, later)
	}
	if got := press(g, k, 0x20, 0, true, later); got != -1 {
		t.Errorf("a word one of whose letters a program typed: %d", got)
	}
	// Keys while another window is in front, or in the first second, do nothing.
	if got := press(g, k, 0x0d, 0, false, later); got != -1 {
		t.Errorf("Enter for another window: %d", got)
	}
	g2 := NewGate()
	g2.Visible(true, t0)
	if got := press(g2, x11.NewKeys(d, "bcdfg"), 0x0d, 0, true, t0.Add(100*time.Millisecond)); got != -1 {
		t.Errorf("Enter in the first second: %d", got)
	}
	// Shift+Tab goes back.
	g3 := NewGate()
	g3.Visible(true, t0)
	k3 := x11.NewKeys(d, "bcdfg")
	g3.Key(key(wmKeyDown, 0xa0, 0), true, later)
	press(g3, k3, 0x09, 0, true, later) // from Don't allow back to Allow this chat
	g3.Key(key(wmKeyUp, 0xa0, 0), true, later)
	for _, c := range "BCDFG" {
		press(g3, k3, uint32(c), 0, true, later)
	}
	if got := press(g3, k3, 0x20, 0, true, later); got != 1 {
		t.Errorf("Shift+Tab, the word and space: %d", got)
	}
}

func TestTheLockFollowsTheSessionsNotifications(t *testing.T) {
	if got := LockOf(wtsSessionStateLock, nil); got != screen.Locked {
		t.Errorf("locked at the start: %v", got)
	}
	if got := LockOf(wtsSessionStateUnlock, nil); got != screen.Unlocked {
		t.Errorf("unlocked at the start: %v", got)
	}
	if got := LockOf(0xffffffff, nil); got != screen.LockUnknown {
		t.Errorf("Windows does not know: %v", got)
	}
	if got := LockOf(wtsSessionStateUnlock, errFake); got != screen.LockUnknown {
		t.Errorf("it could not be asked: %v", got)
	}
	for _, c := range []struct {
		was   screen.LockState
		event uint32
		now   screen.LockState
	}{
		{screen.Unlocked, wtsSessionLock, screen.Locked},
		{screen.Locked, wtsSessionUnlock, screen.Unlocked},
		{screen.LockUnknown, wtsSessionUnlock, screen.Unlocked},
		{screen.Unlocked, wtsConsoleDisconnect, screen.Locked}, // another user took the console: this screen is not shown
		{screen.Unlocked, wtsRemoteDisconnect, screen.Locked},
		{screen.Locked, wtsConsoleConnect, screen.Locked}, // connected again, the sign-in screen first
		{screen.Unlocked, 0x99, screen.Unlocked},
	} {
		if got := LockAfter(c.was, c.event); got != c.now {
			t.Errorf("%v after %#x: %v, want %v", c.was, c.event, got, c.now)
		}
	}
}

func TestTheStopKeyIsCtrlAltShiftEscAndRegistersWithoutRepeat(t *testing.T) {
	mods, vk := StopKey()
	if mods != modControl|modAlt|modShift|modNoRepeat || vk != 0x1b {
		t.Errorf("%#x %#x", mods, vk)
	}
	if FrameLabel != "Sleutel is using this computer · Ctrl+Alt+Shift+Esc stops it" {
		t.Errorf("%q", FrameLabel)
	}
}
