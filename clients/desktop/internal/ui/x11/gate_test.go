package x11

import (
	"testing"
	"time"

	"sleutel/client/internal/ui"
)

// Xvfb's devices as XIQueryDevice gives them: the masters, their XTEST slaves, and a mouse and keyboard of its own.
var xvfbDevices = []device{{2, 1, "Virtual core pointer"}, {3, 2, "Virtual core keyboard"}, {4, 3, "Virtual core XTEST pointer"},
	{5, 4, "Virtual core XTEST keyboard"}, {6, 3, "Xvfb mouse"}, {7, 4, "Xvfb keyboard"}}

const (
	mouse, kbd, xtestMouse, xtestKbd = 6, 7, 4, 5
)

// shown gives a gate whose window appeared at t0 and is not covered, and the local clock a while later.
func shown(t0 time.Time) *Gate {
	g := &Gate{}
	g.Devices(xvfbDevices)
	g.Visible(true, t0)
	return g
}

func realClick(g *Gate, at uint32, src uint16) {
	g.Raw(Raw{Type: xiRawMotion, Time: at - 30, Source: src})
	g.Pointer(at-30, false)
	g.Raw(Raw{Type: xiRawButtonPress, Time: at, Detail: 1, Source: src})
	g.Raw(Raw{Type: xiRawButtonRelease, Time: at + 80, Detail: 1, Source: src})
}

func TestAPressCountsOnlyFromARealDeviceAfterTheFirstSecondAndWhileNotCovered(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(1500 * time.Millisecond)

	g := shown(t0)
	realClick(g, 5000, mouse)
	if v := g.Press(Button, 5000, 1, false, later); v != Real {
		t.Errorf("a real click: %v", v)
	}
	if v := g.Press(Release, 5080, 1, false, later); v != Real {
		t.Errorf("its release: %v", v)
	}

	g = shown(t0)
	realClick(g, 5000, xtestMouse)
	if v := g.Press(Button, 5000, 1, false, later); v != Refused {
		t.Errorf("a click sent through XTEST counts: %v", v)
	}

	g = shown(t0)
	realClick(g, 5000, mouse)
	if v := g.Press(Button, 5000, 1, true, later); v != Refused {
		t.Errorf("an event sent with SendEvent, though at the time of a real press, counts: %v", v)
	}

	g = shown(t0)
	realClick(g, 5000, mouse)
	if v := g.Press(Button, 5000, 1, false, t0.Add(900*time.Millisecond)); v != Refused {
		t.Errorf("a press within the first second counts: %v", v)
	}

	g = shown(t0)
	realClick(g, 5000, mouse)
	g.Visible(false, later)
	if v := g.Press(Button, 5000, 1, false, later); v != Refused {
		t.Errorf("a press while another window covers this one counts: %v", v)
	}
	// Uncovered again: the first second starts again, and the pointer must move anew.
	g.Visible(true, later)
	realClick(g, 6000, mouse)
	if v := g.Press(Button, 6000, 1, false, later.Add(500*time.Millisecond)); v != Refused {
		t.Errorf("a press within a second after it was uncovered counts: %v", v)
	}
	if v := g.Press(Button, 6000, 1, false, later.Add(1100*time.Millisecond)); v != Real {
		t.Errorf("a press a second after it was uncovered: %v", v)
	}
}

func TestAPressWhoseRawEventHasNotComeYetWaitsAndAPressWithARealAndAnXTESTEventAtOnceIsRefused(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	g := shown(t0)
	g.Raw(Raw{Type: xiRawMotion, Time: 4970, Source: mouse})
	g.Pointer(4970, false)
	if v := g.Press(Button, 5000, 1, false, later); v != Wait {
		t.Errorf("the raw event comes on another connection, so the press waits for it: %v", v)
	}
	g.Raw(Raw{Type: xiRawButtonPress, Time: 5000, Detail: 1, Source: mouse})
	if v := g.Press(Button, 5000, 1, false, later); v != Real {
		t.Errorf("then it counts: %v", v)
	}
	if v := g.Press(Button, 5000, 1, false, later.Add(400*time.Millisecond)); v != Real {
		t.Errorf("%v", v)
	}
	if v := (&Gate{}).Press(Button, 5000, 1, false, later); v != Refused {
		t.Errorf("a window that was never shown takes nothing: %v", v)
	}
	g = shown(t0)
	realClick(g, 5000, mouse)
	g.Raw(Raw{Type: xiRawButtonPress, Time: 5000, Detail: 1, Source: xtestMouse})
	if v := g.Press(Button, 5000, 1, false, later); v != Refused {
		t.Errorf("a program that pressed through XTEST in the same millisecond as the person: %v", v)
	}
}

func TestAPointerMovedThereByAProgramIsNotThePersonsClick(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	g := shown(t0)
	realClick(g, 5000, mouse)
	// The pointer is then warped onto the button: a pointer event in the window with no raw motion at its time.
	g.Pointer(5100, false)
	g.Raw(Raw{Type: xiRawButtonPress, Time: 5200, Detail: 1, Source: mouse})
	if v := g.Press(Button, 5200, 1, false, later); v != Refused {
		t.Errorf("a press after a warp counts: %v", v)
	}
	// The person moves the mouse: it counts again.
	g.Raw(Raw{Type: xiRawMotion, Time: 5300, Source: mouse})
	g.Pointer(5300, false)
	g.Raw(Raw{Type: xiRawButtonPress, Time: 5400, Detail: 1, Source: mouse})
	if v := g.Press(Button, 5400, 1, false, later); v != Real {
		t.Errorf("a press after the person moved the mouse: %v", v)
	}
	// Moved by XTEST.
	g.Raw(Raw{Type: xiRawMotion, Time: 5500, Source: xtestMouse})
	g.Pointer(5500, false)
	g.Raw(Raw{Type: xiRawButtonPress, Time: 5600, Detail: 1, Source: mouse})
	if v := g.Press(Button, 5600, 1, false, later); v != Refused {
		t.Errorf("a press after XTEST moved the pointer counts: %v", v)
	}
	// A window that appears under a pointer the person never moved since takes no click until the mouse moves.
	g = shown(t0)
	g.Raw(Raw{Type: xiRawButtonPress, Time: 6000, Detail: 1, Source: mouse})
	if v := g.Press(Button, 6000, 1, false, later); v != Refused {
		t.Errorf("a click without any real motion since the window appeared: %v", v)
	}
}

func TestKeysCountOnlyFromARealKeyboard(t *testing.T) {
	t0 := time.Unix(1000, 0)
	later := t0.Add(2 * time.Second)
	g := shown(t0)
	g.Raw(Raw{Type: xiRawKeyPress, Time: 7000, Detail: 65, Source: kbd})
	if v := g.Press(Key, 7000, 65, false, later); v != Real {
		t.Errorf("a real key: %v", v)
	}
	g.Raw(Raw{Type: xiRawKeyPress, Time: 7100, Detail: 65, Source: xtestKbd})
	if v := g.Press(Key, 7100, 65, false, later); v != Refused {
		t.Errorf("a key sent through XTEST: %v", v)
	}
	g.Raw(Raw{Type: xiRawKeyPress, Time: 7200, Detail: 66, Source: kbd})
	if v := g.Press(Key, 7200, 65, false, later); v == Real {
		t.Errorf("another key at that time: %v", v)
	}
	if v := g.Press(Key, 7000, 65, true, later); v != Refused {
		t.Errorf("a key sent with SendEvent: %v", v)
	}
	// A device that came after the list was read is not known, and counts as nobody until the list is read again.
	g.Raw(Raw{Type: xiRawKeyPress, Time: 7300, Detail: 65, Source: 42})
	if v := g.Press(Key, 7300, 65, false, later); v != Refused {
		t.Errorf("an unknown device: %v", v)
	}
}

func TestXTESTDevicesAreKnownByName(t *testing.T) {
	g := &Gate{}
	g.Devices(append(xvfbDevices, device{9, 3, "Second XTEST pointer"}, device{10, 5, "Floating thing"}))
	for id, want := range map[uint16]bool{4: false, 5: false, 6: true, 7: true, 9: false, 10: false, 2: false} {
		if got := g.real(id); got != want {
			t.Errorf("device %d: %v", id, got)
		}
	}
}

func TestTheFocusGoesWithTabAndEnterAndEscapeNeverAllow(t *testing.T) {
	d := Dialog{Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Default: 2}
	f := keyFocus{focus: d.Default}
	if got := f.key(d, "Return"); got != 2 {
		t.Errorf("Enter chooses %d", got)
	}
	f.key(d, "Tab")
	if f.focus != 0 {
		t.Errorf("Tab after the last button goes to the first: %d", f.focus)
	}
	if got := f.key(d, "Return"); got != 2 {
		t.Errorf("Enter with the focus on Allow once chooses %d", got)
	}
	if got := f.key(d, "KP_Enter"); got != 2 {
		t.Errorf("the keypad's Enter chooses %d", got)
	}
	if got := f.key(d, "space"); got != 0 {
		t.Errorf("space presses the button with the focus: %d", got)
	}
	f.key(d, "ISO_Left_Tab")
	if f.focus != 2 {
		t.Errorf("Shift+Tab goes back: %d", f.focus)
	}
	if got := f.key(d, "Escape"); got != 2 {
		t.Errorf("Escape chooses %d", got)
	}
	if got := f.key(d, "a"); got != -1 {
		t.Errorf("another key chooses %d", got)
	}
}

func TestEnterAndEscapeSayNoInEveryWindow(t *testing.T) {
	c := confirmDialog(ui.Confirmation{Title: "Allow Sleutel to run any command without asking, until Fri 18:00?", Yes: "Allow", No: "Cancel"})
	q := askDialog(ui.Question{Title: "Sleutel asks to run a command", Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}})
	for _, d := range []Dialog{c, q} {
		f := keyFocus{focus: d.Default}
		for _, k := range []string{"Return", "KP_Enter", "Escape"} {
			if b := f.key(d, k); d.Buttons[b] != "Cancel" && d.Buttons[b] != "Don't allow" {
				t.Errorf("%s chooses %q in %q", k, d.Buttons[b], d.Title)
			}
		}
	}
}
