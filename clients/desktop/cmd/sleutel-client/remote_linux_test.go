//go:build linux

// The mouse and keyboard of the Linux client on GNOME and KDE Wayland, through the real desk, core and agent against a
// pretend portal on a private dbus-daemon (DESIGN device-control §2.7, §6.2, step P9): the whole call order a batch
// that clicks, types, presses keys and scrolls makes (Register, CreateSession, SelectDevices with persist_mode 2,
// SelectSources, Start, the Notify calls with the stream's id, evdev codes, keysyms and discrete steps, Close), the
// restore token kept with the terms and sent again, the desktop's no at Start, a session the desktop closes half way,
// a quit in the middle of a batch, and Close for every Start; the stop key through GlobalShortcuts; and Sway, whose
// Terms page says it has no mouse and keyboard.
package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/input"
	"sleutel/client/internal/portal"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/testbus"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/localui"
)

// results is a pretend server: the results the agent posts.
type results struct {
	mu  sync.Mutex
	got []proto.Result
}

func (r *results) Post(_ context.Context, res proto.Result) ([]string, error) {
	r.mu.Lock()
	r.got = append(r.got, res)
	r.mu.Unlock()
	return nil, nil
}
func (r *results) State(context.Context, string, string) ([]string, error) { return nil, nil }
func (r *results) Bye(context.Context) error                               { return nil }
func (r *results) of(t *testing.T, job string) proto.Result {
	t.Helper()
	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		r.mu.Lock()
		for _, res := range r.got {
			if res.Job == job {
				r.mu.Unlock()
				return res
			}
		}
		r.mu.Unlock()
	}
	t.Fatalf("no result for %s", job)
	return proto.Result{}
}

// yes answers every question of the client's own with Allow once, and confirms nothing.
type yes struct{}

func (yes) Ask(context.Context, ui.Question) terms.Answer { return terms.Once }
func (yes) Confirm(context.Context, ui.Confirmation) bool { return false }

// waylandCore is the client's core on a Wayland desktop of the given kind, against a pretend portal whose screenshot is
// 192×108 pixels of one 1920×1080 screen (a scale of 10), its terms asking for everything.
func waylandCore(t *testing.T, desktop string) (*core, *testbus.Portal, *results) {
	t.Helper()
	addr, fake, _ := waylandBus(t, nil, true)
	saver, err := testbus.ServeScreenSaver(addr, false) // the session is not locked
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(saver.Close)
	home := t.TempDir()
	for k, v := range map[string]string{"HOME": home, "XDG_DATA_HOME": filepath.Join(home, "share"), "XDG_CONFIG_HOME": filepath.Join(home, "config"),
		"XDG_STATE_HOME": filepath.Join(home, "state"), "DISPLAY": "", "WAYLAND_DISPLAY": "wayland-0", "XDG_CURRENT_DESKTOP": desktop,
		"DBUS_SESSION_BUS_ADDRESS": addr, "DBUS_SYSTEM_BUS_ADDRESS": addr, "XDG_RUNTIME_DIR": ""} {
		t.Setenv(k, v)
	}
	fake.Set(func(p *testbus.Portal) {
		p.DesktopDirs = []string{filepath.Join(home, "share", "applications")}
		p.Picture = testbus.TestPicture(192, 108)
		p.Streams = []testbus.Stream{{ID: 51, W: 1920, H: 1080}}
	})
	d := realDesk(false)
	c := newCore(d)
	f := terms.Defaults()
	for _, k := range []string{terms.Commands, terms.Input, terms.Screen} {
		f.Terms.Set(k, terms.Grant{Scope: terms.Ask})
	}
	c.st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	srv := &results{}
	c.a.Asker, c.a.Server = yes{}, srv
	ctx, cancel := context.WithCancel(context.Background())
	if err := c.a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	// The client ends once the job at work has ended too: it writes the log after its result, and a write after the
	// test's folder is removed leaves the folder behind (RemoveAll: directory not empty), as the agent's own tests wait.
	t.Cleanup(func() {
		cancel()
		c.a.Quit()
		d.close()
		for end := time.Now().Add(5 * time.Second); !c.a.Idle() && time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		}
	})
	return c, fake, srv
}

func jobOf(id string, act proto.Act) proto.Job {
	now := time.Now().UnixMilli()
	return proto.Job{ID: id, Chat: proto.Chat{ID: "c1", Title: "Plan the trip"}, From: "model", To: "Anthropic", Created: now, Expires: now + 120e3, Act: act}
}

func batchOf(id string, steps ...map[string]any) proto.Job {
	raw := make([]json.RawMessage, len(steps))
	for i, s := range steps {
		raw[i], _ = json.Marshal(s)
	}
	return jobOf(id, proto.Act{Do: "batch", Space: []int{192, 108}, Steps: raw})
}

// since are the calls the pretend portal had after the n-th, without the reads of the versions.
func since(fake *testbus.Portal, n int) []testbus.PortalCall {
	var out []testbus.PortalCall
	for _, c := range fake.Calls()[n:] {
		if c.Method != "org.freedesktop.DBus.Properties.Get" {
			out = append(out, c)
		}
	}
	return out
}

func short(m string) string {
	for _, p := range []string{testbus.RemoteIface + ".", testbus.ScreenCastIf + ".", testbus.SessionIface + ".", testbus.ScreenshotIf + "."} {
		if len(m) > len(p) && m[:len(p)] == p {
			return m[len(p):]
		}
	}
	return m
}

func TestABatchOnGNOMEWaylandOpensTheDesktopsSessionDoesItsStepsAndClosesIt(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	if _, ok := c.a.Input.(*input.Wayland); !ok || c.a.Takeover == nil {
		t.Fatalf("the agent's hands on GNOME Wayland: %T %T", c.a.Input, c.a.Takeover)
	}
	if m := fake.Methods(); len(m) == 0 || m[0] != testbus.RegistryIface+".Register" {
		t.Fatalf("Register comes first: %v", m)
	}
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	if r := srv.of(t, "j-shotshot0001"); r.Status != "done" || r.Image == nil || r.Image.W != 192 {
		t.Fatalf("%+v", r)
	}
	// A layout with h, é, €, Ctrl, a and Return, as XWayland would say it: the desktop types and presses only what the
	// layout the person is in has.
	c.desk.hands.(*input.Wayland).Desk = func() (input.XDesk, error) {
		syms := make([]uint32, 2*248)
		copy(syms[(43-8)*2:], []uint32{'h', 'H'})
		copy(syms[(19-8)*2:], []uint32{0xe9, 0xc9})
		copy(syms[(26-8)*2:], []uint32{0x20ac, 0})
		copy(syms[(37-8)*2:], []uint32{0xffe3, 0})
		copy(syms[(38-8)*2:], []uint32{'a', 'A'})
		copy(syms[(36-8)*2:], []uint32{0xff0d, 0})
		return input.XDesk{Map: input.Keymap{Min: 8, Per: 2, Syms: syms}}, nil
	}
	n := len(fake.Calls())
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01",
		map[string]any{"do": "left_click", "coordinate": []int{100, 50}},
		map[string]any{"do": "type", "text": "hé€"},
		map[string]any{"do": "key", "text": "ctrl+a"},
		map[string]any{"do": "scroll", "coordinate": []int{10, 20}, "scroll_direction": "down", "scroll_amount": 2})})
	if r := srv.of(t, "j-batchbatch01"); r.Status != "done" || len(r.Steps) != 4 {
		t.Fatalf("%+v", r)
	}
	cs := since(fake, n)
	var got []string
	for _, call := range cs {
		got = append(got, short(call.Method))
	}
	want := []string{"CreateSession", "SelectDevices", "SelectSources", "Start",
		"NotifyPointerMotionAbsolute", "NotifyPointerButton", "NotifyPointerButton",
		"NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym",
		"NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym", "NotifyKeyboardKeysym",
		"NotifyPointerMotionAbsolute", "NotifyPointerAxisDiscrete", "NotifyPointerAxisDiscrete", "Close"}
	if !slices.Equal(got, want) {
		t.Fatalf("calls\n %q\nwant\n %q", got, want)
	}
	session := cs[0].Args[0].(dbus.ObjectPath)
	if u, _ := cs[1].Options["persist_mode"].Value().(uint32); u != 2 || cs[1].Path != session || cs[2].Path != session || cs[3].Path != session {
		t.Errorf("SelectDevices %v, paths %s %s %s", cs[1].Options, cs[1].Path, cs[2].Path, cs[3].Path)
	}
	if _, sent := cs[1].Options["restore_token"]; sent {
		t.Errorf("no token the first time: %v", cs[1].Options)
	}
	args := func(i int) []any { return cs[i].Args }
	for i, w := range map[int][]any{
		4: {uint32(51), 1005.0, 505.0}, 5: {int32(0x110), uint32(1)}, 6: {int32(0x110), uint32(0)},
		7: {int32('h'), uint32(1)}, 8: {int32('h'), uint32(0)}, 9: {int32(0xe9), uint32(1)}, 11: {int32(0x20ac), uint32(1)},
		13: {int32(0xffe3), uint32(1)}, 14: {int32('a'), uint32(1)}, 15: {int32('a'), uint32(0)}, 16: {int32(0xffe3), uint32(0)},
		17: {uint32(51), 105.0, 205.0}, 18: {uint32(0), int32(1)}, 19: {uint32(0), int32(1)},
	} {
		if !slices.Equal(args(i), w) || cs[i].Path != session {
			t.Errorf("call %d %s: %v on %s, want %v", i, got[i], args(i), cs[i].Path, w)
		}
	}
	if cs[20].Path != session {
		t.Errorf("Close of %s", cs[20].Path)
	}
	if u := fake.Unclosed(); len(u) != 0 {
		t.Errorf("a session left open: %v", u)
	}
	// The restore token is kept with the terms, and sent again by the next batch.
	token := c.a.RestoreToken()
	if token == "" {
		t.Fatal("no restore token kept")
	}
	if st, _, _ := c.st.Load(); st.Restore != token {
		t.Errorf("the terms hold %q, the agent %q", st.Restore, token)
	}
	n = len(fake.Calls())
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch02", map[string]any{"do": "key", "text": "Return"})})
	if r := srv.of(t, "j-batchbatch02"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	cs = since(fake, n)
	if len(cs) < 2 || short(cs[1].Method) != "SelectDevices" || cs[1].Options["restore_token"].Value() != token {
		t.Errorf("the token sent again: %v", cs)
	}
	if next := c.a.RestoreToken(); next == token || next == "" {
		t.Errorf("a token is good for one Start: %q then %q", token, next)
	}
}

func TestTheDesktopsNoAtStartIsReportedAndItIsAskedAgainOnlyInTheNextBatch(t *testing.T) {
	c, fake, srv := waylandCore(t, "KDE")
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	srv.of(t, "j-shotshot0001")
	fake.Answer(testbus.RemoteIface+".Start", testbus.PortalAnswer{Response: 1})
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "left_click", "coordinate": []int{1, 1}}, map[string]any{"do": "key", "text": "a"})})
	r := srv.of(t, "j-batchbatch01")
	if r.Status != "refused" || r.Reason != "refused-by-os" || r.Words != input.DeniedWords || len(r.Steps) != 1 {
		t.Fatalf("%+v", r)
	}
	starts := 0
	for _, m := range fake.Methods() {
		if m == testbus.RemoteIface+".Start" {
			starts++
		}
		if m == testbus.RemoteIface+".NotifyPointerButton" || m == testbus.RemoteIface+".NotifyKeyboardKeysym" {
			t.Errorf("something was sent after the desktop's no: %v", fake.Methods())
		}
	}
	if starts != 1 || len(fake.Unclosed()) != 0 {
		t.Errorf("starts %d, unclosed %v", starts, fake.Unclosed())
	}
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch02", map[string]any{"do": "key", "text": "a"})})
	if r := srv.of(t, "j-batchbatch02"); r.Status != "done" {
		t.Fatalf("the next batch asks the desktop again: %+v", r)
	}
	if len(fake.Unclosed()) != 0 {
		t.Errorf("unclosed %v", fake.Unclosed())
	}
}

// pressed waits until the pretend portal had a call of the method.
func pressed(t *testing.T, fake *testbus.Portal, method string) testbus.PortalCall {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		for _, c := range fake.Calls() {
			if c.Method == method {
				return c
			}
		}
	}
	t.Fatalf("no %s", method)
	return testbus.PortalCall{}
}

func TestASessionTheDesktopClosesHalfWayStopsTheBatchAsATakeOver(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	srv.of(t, "j-shotshot0001")
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "left_click", "coordinate": []int{1, 1}}, map[string]any{"do": "wait", "duration": 5},
		map[string]any{"do": "key", "text": "a"})})
	call := pressed(t, fake, testbus.RemoteIface+".NotifyPointerButton")
	fake.CloseSession(call.Path) // the person stopped the sharing in the desktop's top bar
	r := srv.of(t, "j-batchbatch01")
	if r.Status != "stopped" || r.Reason != "takeover" {
		t.Fatalf("%+v", r)
	}
	for _, m := range fake.Methods() {
		if m == testbus.RemoteIface+".NotifyKeyboardKeysym" {
			t.Errorf("a key after the desktop closed the session: %v", fake.Methods())
		}
	}
}

func TestQuittingInTheMiddleOfABatchClosesTheDesktopsSession(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	srv.of(t, "j-shotshot0001")
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "left_click", "coordinate": []int{1, 1}}, map[string]any{"do": "wait", "duration": 10})})
	pressed(t, fake, testbus.RemoteIface+".NotifyPointerButton")
	c.a.Quit()
	c.desk.close()
	for end := time.Now().Add(5 * time.Second); len(fake.Unclosed()) > 0 && time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
	}
	if u := fake.Unclosed(); len(u) != 0 {
		t.Errorf("a quit left the desktop's session open: %v", u)
	}
}

func TestOnGNOMEWaylandTheStopKeyIsTheDesktopsShortcutAndTheTermsPageAndTraySayIt(t *testing.T) {
	c, fake, _ := waylandCore(t, "GNOME")
	if !c.a.NoStopKey || !slices.Contains(c.notes(), portal.StopKeyText) {
		t.Fatalf("before the desktop bound the key: %v %q", c.a.NoStopKey, c.notes())
	}
	c.bindStopKey()
	bind := pressed(t, fake, testbus.ShortcutsIface+".BindShortcuts")
	fake.Activate(bind.Path, "stop")
	for end := time.Now().Add(3 * time.Second); !c.a.State().Terms.Terms.Paused && time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
	}
	if !c.a.State().Terms.Terms.Paused {
		t.Fatal("the desktop's shortcut did not stop and pause Sleutel")
	}
	// The pretend desktop binds the key it was asked for, and names it in its own words.
	if name, ok := c.a.StopKeyOf(); !ok || name != "CTRL+ALT+SHIFT+Escape" || slices.Contains(c.notes(), portal.StopKeyText) ||
		!slices.Contains(c.notes(), portal.TakeoverText("CTRL+ALT+SHIFT+Escape")) {
		t.Errorf("after: %q %v %q", name, ok, c.notes())
	}
}

// boundAs is the pretend desktop's answer to BindShortcuts with the stop key bound to trigger ("" for none, as GNOME
// lists a shortcut the person gave no key).
func boundAs(trigger string) testbus.PortalAnswer {
	return testbus.PortalAnswer{Results: map[string]dbus.Variant{"shortcuts": dbus.MakeVariant([]struct {
		ID    string
		Props map[string]dbus.Variant
	}{{"stop", map[string]dbus.Variant{"description": dbus.MakeVariant(portal.StopShortcut.Description), "trigger_description": dbus.MakeVariant(trigger)}}})}}
}

// trayWhileActing is the tray's line while Sleutel takes a screenshot (the desktop answers it after a moment).
func trayWhileActing(t *testing.T, c *core, fake *testbus.Portal, srv *results, job string) string {
	t.Helper()
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Delay: 700 * time.Millisecond})
	c.a.Jobs([]proto.Job{jobOf(job, proto.Act{Do: "screenshot"})})
	line := ""
	for end := time.Now().Add(3 * time.Second); !strings.Contains(line, "using the screen") && time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		line = c.a.Status()
	}
	srv.of(t, job)
	return line
}

// The stop key the Terms page and the tray name is the one the desktop bound, in its words: its dialog lets the person
// choose another, its settings can change it or take it away, and it can end the shortcut's session. Where it bound
// none, they send the person to the tray menu (§1.8).
func TestTheKeyTheDesktopBoundIsTheOneTheTermsPageAndTrayName(t *testing.T) {
	c, fake, srv := waylandCore(t, "KDE")
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", boundAs("Meta+F12"))
	c.bindStopKey()
	bind := pressed(t, fake, testbus.ShortcutsIface+".BindShortcuts")
	page := localui.New(c.a, c.asker, localui.Actions{NotesOf: c.notes, StopKeyOf: func() string { n, _ := c.desk.stopKeyNow(); return n }})
	if v := page.View(); v.StopKey != "Meta+F12" || !slices.Contains(v.Notes, portal.TakeoverText("Meta+F12")) || slices.Contains(v.Notes, portal.StopKeyText) {
		t.Errorf("the Terms page: %q %q", v.StopKey, v.Notes)
	}
	if line := trayWhileActing(t, c, fake, srv, "j-shotshot0001"); !strings.Contains(line, "Press the stop key your desktop set (Meta+F12) to stop.") {
		t.Errorf("the tray: %q", line)
	}
	// The person changes the key in the desktop's settings.
	fake.ChangeShortcuts(bind.Path, "stop", "Meta+Shift+F12")
	until(t, func() bool { n, _ := c.a.StopKeyOf(); return n == "Meta+Shift+F12" })
	if !slices.Contains(page.View().Notes, portal.TakeoverText("Meta+Shift+F12")) {
		t.Errorf("after the change: %q", page.View().Notes)
	}
	// The desktop ends the shortcut's session: no key reaches Sleutel, and both say so.
	fake.CloseSession(bind.Path)
	until(t, func() bool { _, ok := c.a.StopKeyOf(); return !ok })
	if v := page.View(); !slices.Contains(v.Notes, portal.StopKeyText) || !slices.Contains(v.Notes, portal.TakeoverText("")) {
		t.Errorf("after the desktop ended it: %q", v.Notes)
	}
	if line := trayWhileActing(t, c, fake, srv, "j-shotshot0002"); !strings.Contains(line, "Stop it in the tray menu.") {
		t.Errorf("the tray: %q", line)
	}
}

func TestADesktopThatBindsTheStopKeyToNoKeyIsNamedAsNone(t *testing.T) {
	c, fake, _ := waylandCore(t, "GNOME")
	fake.Answer(testbus.ShortcutsIface+".BindShortcuts", boundAs(""))
	c.bindStopKey()
	pressed(t, fake, testbus.ShortcutsIface+".BindShortcuts")
	if _, ok := c.a.StopKeyOf(); ok || !slices.Contains(c.notes(), portal.StopKeyText) || !slices.Contains(c.notes(), portal.TakeoverText("")) {
		t.Errorf("%q", c.notes())
	}
}

// xdg-desktop-portal restarts while the client runs (an update, a crash): the client asks the new one nothing on its
// old connection, registers again on a fresh one first, binds its stop key again there, and takes its next
// screenshot through it. Meanwhile the Terms page says the key does not reach Sleutel.
func TestAfterThePortalRestartsTheClientRegistersAgainFirstAndBindsItsStopKeyAgain(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	c.bindStopKey()
	pressed(t, fake, testbus.ShortcutsIface+".BindShortcuts")
	if _, ok := c.a.StopKeyOf(); !ok {
		t.Fatal("the key was not bound")
	}
	old := fake.Calls()[0].Sender
	dirs := []string{}
	fake.Set(func(p *testbus.Portal) { dirs = p.DesktopDirs })
	fake.Close()
	until(t, func() bool { _, ok := c.a.StopKeyOf(); return !ok })
	if !slices.Contains(c.notes(), portal.StopKeyText) {
		t.Errorf("while the portal is away: %q", c.notes())
	}
	second, err := testbus.ServePortal(os.Getenv("DBUS_SESSION_BUS_ADDRESS"), nil, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(second.Close)
	second.Set(func(p *testbus.Portal) { p.DesktopDirs = dirs; p.Picture = testbus.TestPicture(192, 108) })
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	if r := srv.of(t, "j-shotshot0001"); r.Status != "done" || r.Image == nil {
		t.Fatalf("a screenshot after the restart: %+v", r)
	}
	until(t, func() bool { _, ok := c.a.StopKeyOf(); return ok })
	calls := second.Calls()
	if len(calls) == 0 || calls[0].Method != testbus.RegistryIface+".Register" || calls[0].Sender == old {
		t.Fatalf("the new portal's first call: %+v", calls)
	}
	for _, call := range calls {
		if call.Sender == old {
			t.Errorf("the new portal got %s on the old connection", call.Method)
		}
		if call.Method != testbus.RegistryIface+".Register" && second.AppID(call.Sender) == "" {
			t.Errorf("%s from a connection with no app id", call.Method)
		}
	}
	if !slices.Contains(second.Methods(), testbus.ShortcutsIface+".BindShortcuts") {
		t.Errorf("the stop key was not bound again: %v", second.Methods())
	}
}

func TestOnSwayTheMouseAndKeyboardAreRefusedWithItsTermsPageLine(t *testing.T) {
	c, _, srv := waylandCore(t, "sway")
	if c.a.Input != nil || c.a.Screen == nil || c.a.NoInput != portal.WLRootsText {
		t.Fatalf("hands %T, screen %v, %q", c.a.Input, c.a.Screen != nil, c.a.NoInput)
	}
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "left_click", "coordinate": []int{1, 1}})})
	if r := srv.of(t, "j-batchbatch01"); r.Status != "refused" || r.Reason != "no-input" || r.Words != portal.WLRootsText {
		t.Fatalf("%+v", r)
	}
	if !slices.Contains(c.notes(), portal.WLRootsText) || slices.Contains(c.notes(), portal.BlindText) {
		t.Errorf("%q", c.notes())
	}
}

// until waits for ok, five seconds at most.
func until(t *testing.T, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("waited in vain")
}

// The person's Deny in GNOME's screenshot dialog, and the no the desktop keeps after it, come as response 2: the
// screenshot is refused by the desktop in words that say how to allow it again.
func TestTheDesktopsDenyToAScreenshotIsRefusedWithTheWayToAllowItAgain(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.ScreenshotDenied, testbus.ScreenshotDenied)
	for _, id := range []string{"j-deniedshot01", "j-deniedshot02"} {
		c.a.Jobs([]proto.Job{jobOf(id, proto.Act{Do: "screenshot"})})
		r := srv.of(t, id)
		if r.Status != "refused" || r.Reason != "refused-by-os" || r.Words != screen.DeniedShotWords || !strings.Contains(r.Words, "privacy settings") {
			t.Errorf("%s: %+v", id, r)
		}
	}
}

// Without an X server to read the layout from, the desktop types plain letters, digits and signs only: a text with
// other characters is typed not at all, before its first key, and the step says which.
func TestWithoutXWaylandATextOfOtherCharactersIsTypedNotAtAll(t *testing.T) {
	c, fake, srv := waylandCore(t, "GNOME")
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	srv.of(t, "j-shotshot0001")
	n := len(fake.Calls())
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "type", "text": "rm -rf ~/büro"})})
	r := srv.of(t, "j-batchbatch01")
	if r.Status != "failed" || !strings.Contains(r.Words, "not ü") || !strings.Contains(r.Words, "Sleutel typed nothing") {
		t.Fatalf("%+v", r)
	}
	for _, call := range since(fake, n) {
		if strings.Contains(call.Method, "NotifyKeyboard") {
			t.Errorf("a key went out: %v", call.Args)
		}
	}
}
