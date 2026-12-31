// The tests of the real-press rule of the Mac client's windows: only the hardware's own new click on a button, after
// the window's first second and with nothing over it, answers; an AXPress, a posted click and the keyboard do not.
package mac

import "testing"

func TestAButtonOfTheClientsWindowOnAMacActsOnlyOnTheHardwaresOwnClickOnIt(t *testing.T) {
	const win, self = 41, 4242
	click := Press{Type: NSLeftMouseUp, SourcePID: 0, Window: win, Time: 101.5, InButton: true}
	cases := []struct {
		name    string
		p       Press
		button  int
		now     float64
		covered bool
		why     string
	}{
		{"the person's click on Allow, a second and a half after the window showed", click, 2, 101.52, false, ""},
		{"an AXPress or performClick: with no event behind it", Press{None: true}, 2, 101.52, false, "no event"},
		{"a click the client posted with CGEventPost", with(click, func(p *Press) { p.SourcePID = self }), 2, 101.52, false, "sent by a program"},
		{"a click another program posted", with(click, func(p *Press) { p.SourcePID = 777 }), 2, 101.52, false, "sent by a program"},
		{"the last event was meant for another window", with(click, func(p *Press) { p.Window = 9 }), 2, 101.52, false, "another window"},
		{"within the first second", with(click, func(p *Press) { p.Time = 100.6 }), 2, 100.62, false, "too soon"},
		{"a click beside the button", with(click, func(p *Press) { p.InButton = false }), 2, 101.52, false, "not a click on it"},
		{"the mouse went down there but the button acts on its release only", with(click, func(p *Press) { p.Type = NSLeftMouseDown }), 2, 101.52, false, "not a click on it"},
		{"another program's window lies over the button", click, 2, 101.52, true, "covered"},
		{"an AXPress after the person's last click, which is still the current event", click, 2, 103.4, false, "old"},
		{"Return on the default, Don't allow", Press{Type: NSKeyDown, Window: win, Time: 101.5, Key: "\r"}, 0, 101.51, false, ""},
		{"space on Allow when the keyboard has moved there", Press{Type: NSKeyDown, Window: win, Time: 101.5, Key: " "}, 2, 101.51, false, "keyboard"},
		{"Return sent by a program", Press{Type: NSKeyDown, SourcePID: 777, Window: win, Time: 101.5, Key: "\r"}, 0, 101.51, false, "sent by a program"},
	}
	for _, c := range cases {
		g := &Gate{}
		g.Show(win, 100.0)
		if got := g.Judge(c.button, 0, c.p, c.now, c.covered); got != c.why {
			t.Errorf("%s: %q, want %q", c.name, got, c.why)
		}
	}
}

func with(p Press, f func(*Press)) Press { f(&p); return p }

func TestAnEventCountsOnceAndAWindowShownAgainWaitsASecondAgain(t *testing.T) {
	g := &Gate{}
	g.Show(41, 100)
	early := Press{Type: NSLeftMouseUp, Window: 41, Time: 100.4, InButton: true}
	if why := g.Judge(2, 0, early, 100.41, false); why != "too soon" {
		t.Fatalf("an early click: %q", why)
	}
	// The early click stays NSApp's current event: an AXPress at 100.45, after the first second... is refused as seen.
	if why := g.Judge(2, 0, early, 100.45, false); why != "seen" {
		t.Errorf("the same event judged again: %q", why)
	}
	ok := Press{Type: NSLeftMouseUp, Window: 41, Time: 101.3, InButton: true}
	if why := g.Judge(2, 0, ok, 101.31, false); why != "" {
		t.Fatalf("a click after the first second: %q", why)
	}
	if why := g.Judge(2, 0, ok, 101.32, false); why != "seen" {
		t.Errorf("one click acting twice: %q", why)
	}
	g.Show(41, 102) // moved to the front again, or shown anew
	if why := g.Judge(2, 0, Press{Type: NSLeftMouseUp, Window: 41, Time: 102.5, InButton: true}, 102.51, false); why != "too soon" {
		t.Errorf("a click half a second after it showed again: %q", why)
	}
	if !g.Decide(0, 0, Press{Type: NSKeyDown, Window: 41, Time: 103.5, Key: "\r"}, 103.5, false) {
		t.Error("Return on the default does not say No")
	}
	var none Gate
	if why := none.Judge(0, 0, Press{Type: NSLeftMouseUp, Window: 0, Time: 1, InButton: true}, 1, false); why != "not shown" {
		t.Errorf("a window that was never shown: %q", why)
	}
}
