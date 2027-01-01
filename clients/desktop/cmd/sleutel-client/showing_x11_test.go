//go:build linux && x11test

// The client on a Wayland desktop with XWayland (here Xvfb stands in for it, under xvfb-run) and a pretend portal
// (DESIGN device-control §2.8, rule 1 on Wayland): while a window of the client's own is open on that X server, the
// mouse and keyboard send nothing of Sleutel's, so that no click of Sleutel's can answer it; the wiring from the desk's
// real windows to the Wayland hands is what is tested.
package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/testbus"
	"sleutel/client/internal/ui"
)

func TestOnWaylandAWindowOfTheClientsOwnStopsEveryClickAndKeyOfSleutels(t *testing.T) {
	if os.Getenv("DISPLAY") == "" {
		t.Fatal("the tests of the tag x11test run under xvfb-run, with DISPLAY set")
	}
	testwin.Dial(t)
	addr, fake, _ := waylandBus(t, nil, true)
	saver, err := testbus.ServeScreenSaver(addr, false)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(saver.Close)
	home := t.TempDir()
	for k, v := range map[string]string{"HOME": home, "XDG_DATA_HOME": filepath.Join(home, "share"), "XDG_CONFIG_HOME": filepath.Join(home, "config"),
		"XDG_STATE_HOME": filepath.Join(home, "state"), "WAYLAND_DISPLAY": "wayland-0", "XDG_CURRENT_DESKTOP": "GNOME",
		"DBUS_SESSION_BUS_ADDRESS": addr, "DBUS_SYSTEM_BUS_ADDRESS": addr, "XDG_RUNTIME_DIR": ""} {
		t.Setenv(k, v)
	}
	fake.Set(func(p *testbus.Portal) {
		p.DesktopDirs = []string{filepath.Join(home, "share", "applications")}
		p.Picture = testbus.TestPicture(192, 108)
	})
	d := realDesk(false)
	t.Cleanup(d.close)
	if d.windows != "own" || d.hands == nil {
		t.Fatalf("GNOME Wayland with XWayland: windows %q, hands %v", d.windows, d.hands != nil)
	}
	c := newCore(d)
	f := terms.Defaults()
	for _, k := range []string{terms.Commands, terms.Input, terms.Screen} {
		f.Terms.Set(k, terms.Grant{Scope: terms.Ask})
	}
	c.st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	srv := &results{}
	c.a.Asker, c.a.Server = yes{}, srv // the batch's question is answered; the desk's real windows stay the desk's
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := c.a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.a.Quit)
	c.a.Jobs([]proto.Job{jobOf("j-shotshot0001", proto.Act{Do: "screenshot"})})
	if r := srv.of(t, "j-shotshot0001"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}

	// A confirmation of the client's own opens on the X server (the Terms page asked for a widening, say).
	wctx, close := context.WithCancel(context.Background())
	defer close()
	go d.asker.Confirm(wctx, ui.Confirmation{Title: "Change what Sleutel may do on this computer?", Lines: []string{"See the screen: Ask every time"}, Yes: "Allow", No: "Cancel"})
	for end := time.Now().Add(5 * time.Second); !ui.Showing(d.asker) && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
	}
	if !ui.Showing(d.asker) {
		t.Fatal("the window did not come")
	}
	n := len(fake.Calls())
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch01", map[string]any{"do": "left_click", "coordinate": []int{100, 50}}, map[string]any{"do": "type", "text": "yes"})})
	r := srv.of(t, "j-batchbatch01")
	if r.Status != "refused" || r.Reason != "own" || len(r.Steps) != 1 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	for _, call := range since(fake, n) {
		if strings.Contains(call.Method, ".Notify") {
			t.Errorf("sent while a window of the client's own was open: %s %v", call.Method, call.Args)
		}
	}
	if u := fake.Unclosed(); len(u) != 0 {
		t.Errorf("a session left open: %v", u)
	}

	// Once it is closed, the next batch goes.
	close()
	for end := time.Now().Add(5 * time.Second); ui.Showing(d.asker) && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
	}
	n = len(fake.Calls())
	c.a.Jobs([]proto.Job{batchOf("j-batchbatch02", map[string]any{"do": "left_click", "coordinate": []int{100, 50}})})
	if r := srv.of(t, "j-batchbatch02"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	var methods []string
	for _, call := range since(fake, n) {
		methods = append(methods, short(call.Method))
	}
	if !slices.Contains(methods, "NotifyPointerButton") {
		t.Errorf("calls %q", methods)
	}
}
