//go:build linux

// The RemoteDesktop session and the stop key against the pretend portal on a private dbus-daemon (DESIGN device-control
// §6.2, step P9): CreateSession, then SelectDevices (keyboard and pointer, persist_mode 2, the restore token when there
// is one), then SelectSources on the same session (a monitor, for absolute positions), then Start, whose dialog the
// desktop shows; the Notify calls with the session and the stream; a no at any of them closes the session; a desktop
// that closes it half way ends it; quitting closes it; and the stop key through GlobalShortcuts, heard only from the
// portal and only for the client's own session.
package portal

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/testbus"
)

func openRemote(t *testing.T, versions map[string]uint32) (*testbus.Portal, *Portal, *dbus.Conn, string) {
	t.Helper()
	fake, conn, addr := bus(t, versions)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	p.Timeout = 2 * time.Second
	return fake, p, conn, addr
}

// after are the calls after the n-th, without the reads of the versions.
func after(fake *testbus.Portal, n int) []testbus.PortalCall {
	var out []testbus.PortalCall
	for _, c := range fake.Calls()[n:] {
		if c.Method != "org.freedesktop.DBus.Properties.Get" {
			out = append(out, c)
		}
	}
	return out
}

func methodsOf(cs []testbus.PortalCall) []string {
	var out []string
	for _, c := range cs {
		out = append(out, c.Method)
	}
	return out
}

func u32(v dbus.Variant) uint32 { n, _ := v.Value().(uint32); return n }

func TestARemoteDesktopSessionIsCreatedThenItsDevicesAndScreenSelectedThenStarted(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	fake.Set(func(p *testbus.Portal) {
		p.Streams = []testbus.Stream{{ID: 51, W: 1920, H: 1080}, {ID: 52, X: 1920, W: 2048, H: 1152}}
	})
	n := len(fake.Calls())
	r, token, err := p.StartRemote(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	cs := after(fake, n)
	want := []string{testbus.RemoteIface + ".CreateSession", testbus.RemoteIface + ".SelectDevices", testbus.ScreenCastIf + ".SelectSources", testbus.RemoteIface + ".Start"}
	if got := methodsOf(cs); !slices.Equal(got, want) {
		t.Fatalf("calls %q", got)
	}
	session := r.Path()
	sel := cs[1]
	if sel.Path != session || u32(sel.Options["types"]) != 3 || u32(sel.Options["persist_mode"]) != 2 {
		t.Errorf("SelectDevices: keyboard and pointer, kept until revoked: %v %v", sel.Path, sel.Options)
	}
	if _, ok := sel.Options["restore_token"]; ok {
		t.Errorf("no token the first time: %v", sel.Options)
	}
	src := cs[2]
	if multiple, _ := src.Options["multiple"].Value().(bool); src.Path != session || u32(src.Options["types"]) != 1 || !multiple {
		t.Errorf("SelectSources: the monitors, on the same session: %v %v", src.Path, src.Options)
	}
	if cs[3].Path != session || token == "" {
		t.Errorf("Start on the session, token %q", token)
	}
	if got := r.Streams(); len(got) != 2 || got[1] != (Stream{ID: 52, X: 1920, W: 2048, H: 1152}) || got[0] != (Stream{ID: 51, W: 1920, H: 1080}) {
		t.Errorf("streams %+v", got)
	}
	// The Notify calls, each on the session: the stream id, evdev codes, discrete steps, keysyms.
	n = len(fake.Calls())
	if err := r.Motion(52, 10.5, 20.25); err != nil {
		t.Fatal(err)
	}
	r.Button(0x110, true)
	r.Button(0x110, false)
	r.Axis(0, -1)
	r.Keysym(0x20ac, true)
	r.Keysym(0x20ac, false)
	cs = after(fake, n)
	wantArgs := [][]any{{uint32(52), 10.5, 20.25}, {int32(0x110), uint32(1)}, {int32(0x110), uint32(0)}, {uint32(0), int32(-1)}, {int32(0x20ac), uint32(1)}, {int32(0x20ac), uint32(0)}}
	wantNames := []string{"NotifyPointerMotionAbsolute", "NotifyPointerButton", "NotifyPointerButton", "NotifyPointerAxisDiscrete", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym"}
	if len(cs) != len(wantArgs) {
		t.Fatalf("calls %q", methodsOf(cs))
	}
	for i, c := range cs {
		if c.Method != testbus.RemoteIface+"."+wantNames[i] || c.Path != session || !slices.Equal(c.Args, wantArgs[i]) {
			t.Errorf("%d: %s %s %v", i, c.Method, c.Path, c.Args)
		}
	}
	if err := r.Close(); err != nil {
		t.Fatal(err)
	}
	if u := fake.Unclosed(); len(u) != 0 {
		t.Errorf("a session started and not closed: %v", u)
	}
	if err := r.Keysym(0x61, true); err == nil {
		t.Error("a closed session takes no keys")
	}
}

func TestTheRestoreTokenOfASessionIsSentAgainInTheNextOnesSelectDevices(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	r, first, err := p.StartRemote(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	r.Close()
	n := len(fake.Calls())
	r, second, err := p.StartRemote(context.Background(), first)
	if err != nil {
		t.Fatal(err)
	}
	r.Close()
	cs := after(fake, n)
	if tok, _ := cs[1].Options["restore_token"].Value().(string); cs[1].Method != testbus.RemoteIface+".SelectDevices" || tok != first {
		t.Errorf("%s %v", cs[1].Method, cs[1].Options)
	}
	if second == "" || second == first {
		t.Errorf("a token is good for one Start: %q then %q", first, second)
	}
}

func TestANoOfTheDesktopClosesTheSessionAndSaysWhichNo(t *testing.T) {
	for _, c := range []struct {
		method string
		answer testbus.PortalAnswer
		want   error
		spent  bool // the token was sent to a Start
	}{
		{testbus.RemoteIface + ".Start", testbus.PortalAnswer{Response: 1}, ErrDenied, true},
		{testbus.RemoteIface + ".Start", testbus.PortalAnswer{Response: 2}, ErrEnded, true},
		{testbus.RemoteIface + ".SelectDevices", testbus.PortalAnswer{Response: 2}, ErrEnded, false},
		{testbus.ScreenCastIf + ".SelectSources", testbus.PortalAnswer{Response: 1}, ErrDenied, false},
		{testbus.RemoteIface + ".Start", testbus.PortalAnswer{Results: map[string]dbus.Variant{"devices": dbus.MakeVariant(uint32(0)), "restore_token": dbus.MakeVariant("restore-x")}}, ErrNoDevices, true},
	} {
		fake, p, _, _ := openRemote(t, nil)
		fake.Answer(c.method, c.answer)
		r, token, err := p.StartRemote(context.Background(), "restore-old")
		if !errors.Is(err, c.want) || r != nil {
			t.Errorf("%s %+v: %v", c.method, c.answer, err)
		}
		if (token == "restore-old") == c.spent || token == "restore-x" {
			t.Errorf("%s: the token to keep is %q", c.method, token)
		}
		if u := fake.Unclosed(); len(u) != 0 {
			t.Errorf("%s: a session left open after the desktop's no: %v", c.method, u)
		}
		if m := fake.Methods(); m[len(m)-1] != testbus.SessionIface+".Close" {
			t.Errorf("%s: the session is closed: %q", c.method, m)
		}
	}
}

func TestASessionTheDesktopClosesHalfWayIsDone(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	r, _, err := p.StartRemote(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	fake.CloseSession(r.Path())
	select {
	case <-r.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("the desktop's close was not heard")
	}
	if err := r.Motion(51, 1, 1); err == nil {
		t.Error("a session the desktop closed takes nothing")
	}
	if err := r.Close(); err != nil {
		t.Errorf("closing it again: %v", err)
	}
}

func TestQuittingClosesTheSessionThatIsOpen(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	if _, _, err := p.StartRemote(context.Background(), ""); err != nil {
		t.Fatal(err)
	}
	p.Close()
	if u := fake.Unclosed(); len(u) != 0 {
		t.Errorf("a quit left a session open: %v", u)
	}
}

func TestADesktopWithoutRemoteDesktopSaysSo(t *testing.T) {
	v := testbus.DefaultVersions()
	delete(v, testbus.RemoteIface)
	_, p, _, _ := openRemote(t, v)
	if _, token, err := p.StartRemote(context.Background(), "restore-old"); !errors.Is(err, ErrMissing) || token != "restore-old" {
		t.Errorf("%v %q", err, token)
	}
}

func TestTheStopKeyIsBoundThroughGlobalShortcutsAndHeardOnlyFromThePortalForItsSession(t *testing.T) {
	fake, p, _, addr := openRemote(t, nil)
	pressed := make(chan struct{}, 4)
	s, trigger, err := p.BindStop(context.Background(), StopShortcut, func() { pressed <- struct{}{} }, nil)
	if err != nil {
		t.Fatal(err)
	}
	if trigger != StopShortcut.Trigger {
		t.Errorf("the desktop's trigger %q", trigger)
	}
	var bind testbus.PortalCall
	for _, c := range fake.Calls() {
		if c.Method == testbus.ShortcutsIface+".BindShortcuts" {
			bind = c
		}
	}
	list, _ := bind.Args[0].([]struct {
		ID    string
		Props map[string]dbus.Variant
	})
	if bind.Path != s.Path || len(list) != 1 || list[0].ID != "stop" || list[0].Props["preferred_trigger"].Value() != "CTRL+ALT+SHIFT+Escape" ||
		list[0].Props["description"].Value() != "Stop Sleutel and pause it on this computer" {
		t.Fatalf("BindShortcuts %s %+v", bind.Path, bind.Args)
	}
	fake.Activate(s.Path, "stop")
	select {
	case <-pressed:
	case <-time.After(2 * time.Second):
		t.Fatal("the stop key was not heard")
	}
	// Another shortcut, another session, and a made-up press from another program do nothing.
	fake.Activate(s.Path, "other")
	fake.Activate("/org/freedesktop/portal/desktop/session/1_99/other", "stop")
	other := dial(t, addr)
	other.Emit(testbus.PortalPath, testbus.ShortcutsIface+".Activated", s.Path, "stop", uint64(1), map[string]dbus.Variant{})
	select {
	case <-pressed:
		t.Fatal("a press that was not the desktop's stop key stopped Sleutel")
	case <-time.After(300 * time.Millisecond):
	}
}

func TestADesktopThatDoesNotBindTheStopKeySaysSo(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", testbus.PortalAnswer{Response: 1})
	if _, _, err := p.BindStop(context.Background(), StopShortcut, func() {}, nil); !errors.Is(err, ErrDenied) {
		t.Errorf("%v", err)
	}
	// A desktop that answers yes without the shortcut bound it to nothing.
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", testbus.PortalAnswer{Results: map[string]dbus.Variant{}})
	if _, _, err := p.BindStop(context.Background(), StopShortcut, func() {}, nil); !errors.Is(err, ErrNotBound) {
		t.Errorf("%v", err)
	}
	v := testbus.DefaultVersions()
	delete(v, testbus.ShortcutsIface)
	_, p2, _, _ := openRemote(t, v)
	if _, _, err := p2.BindStop(context.Background(), StopShortcut, func() {}, nil); !errors.Is(err, ErrMissing) {
		t.Errorf("%v", err)
	}
}

// The key the desktop bound is the one the client names: the desktop's dialog lets the person choose another, and
// says it in trigger_description. A shortcut listed with no trigger (GNOME lists one the person gave no key) is no
// stop key; a change in the desktop's settings is heard (ShortcutsChanged), and so is the session's end.
func TestTheStopKeyIsTheKeyTheDesktopBoundAndItsChangesAreHeard(t *testing.T) {
	fake, p, _, _ := openRemote(t, nil)
	bound := func(trigger string) testbus.PortalAnswer {
		return testbus.PortalAnswer{Results: map[string]dbus.Variant{"shortcuts": dbus.MakeVariant([]struct {
			ID    string
			Props map[string]dbus.Variant
		}{{"stop", map[string]dbus.Variant{"description": dbus.MakeVariant(StopShortcut.Description), "trigger_description": dbus.MakeVariant(trigger)}}})}}
	}
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", bound(""))
	if _, _, err := p.BindStop(context.Background(), StopShortcut, func() {}, nil); !errors.Is(err, ErrNotBound) {
		t.Errorf("a shortcut with no key: %v", err)
	}
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", bound("Meta+F12"))
	changed := make(chan string, 4)
	s, trigger, err := p.BindStop(context.Background(), StopShortcut, func() {}, func(t string) { changed <- t })
	if err != nil || trigger != "Meta+F12" {
		t.Fatalf("%q %v", trigger, err)
	}
	fake.ChangeShortcuts(s.Path, "stop", "Press <Control>F11")
	select {
	case got := <-changed:
		if got != "Press <Control>F11" {
			t.Errorf("changed to %q", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the change in the desktop's settings was not heard")
	}
	fake.ChangeShortcuts(s.Path, "stop", "")
	select {
	case got := <-changed:
		if got != "" {
			t.Errorf("a key taken away: %q", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the key taken away was not heard")
	}
	fake.CloseSession(s.Path)
	select {
	case <-s.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("the desktop's end of the shortcut session was not heard")
	}
}
