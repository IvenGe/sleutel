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
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/input"
	"sleutel/client/internal/portal"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/testbus"
	"sleutel/client/internal/ui"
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
	t.Cleanup(func() { cancel(); c.a.Quit(); d.close() })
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
	if c.a.NoStopKey || slices.Contains(c.notes(), portal.StopKeyText) || !slices.Contains(c.notes(), portal.TakeoverText(true)) {
		t.Errorf("after: %v %q", c.a.NoStopKey, c.notes())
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
