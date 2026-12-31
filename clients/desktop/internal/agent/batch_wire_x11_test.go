//go:build linux && x11test

// The batch job against what a real X server does while it runs (the tag x11test, under xvfb-run): a terminal that
// takes the keyboard in the middle of a type step, the root window as the keyboard's focus, and an overlay that lets
// clicks through to a blanked app. The windows are the test's own, drawn through xgb.
package agent

import (
	"image"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/terms"
)

// eventsTo counts the presses each window got, by the window of the event: internal/ui/x11, which this test binary
// holds, wraps xgb's events of presses in a type of its own, so the window is read off the event's bytes.
func eventsTo(evs <-chan xgb.Event, quiet time.Duration) (keys, buttons map[xproto.Window]int) {
	keys, buttons = map[xproto.Window]int{}, map[xproto.Window]int{}
	for {
		select {
		case ev := <-evs:
			b := ev.Bytes()
			win := xproto.Window(uint32(b[12]) | uint32(b[13])<<8 | uint32(b[14])<<16 | uint32(b[15])<<24)
			switch b[0] & 0x7f {
			case xproto.KeyPress:
				keys[win]++
			case xproto.ButtonPress:
				buttons[win]++
			}
		case <-time.After(quiet):
			return
		}
	}
}

func TestOnARealScreenATerminalThatTakesTheKeyboardWhileSleutelTypesGetsNoKey(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} }) // Run commands is Off
	onX(t, w)
	w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute) // "Allow this chat for 15 minutes" at an earlier question
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	app := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 800, 600), Color: leaf, Instance: "testapp", Class: "TestApp", PID: 790})
	x.Select(t, app, xproto.EventMaskKeyPress)
	x.Focus(t, app)
	evs := x.Events()
	// A terminal opens and takes the keyboard while Sleutel types (the model's last click started it, say).
	var term xproto.Window
	var mu sync.Mutex
	opened := make(chan struct{})
	go func() {
		defer close(opened)
		time.Sleep(250 * time.Millisecond)
		mu.Lock()
		defer mu.Unlock()
		term = x.Window(t, testwin.Spec{Rect: image.Rect(900, 200, 1500, 700), Color: brick, Instance: "xterm", Class: "XTerm", PID: 791})
		x.Select(t, term, xproto.EventMaskKeyPress)
		x.Focus(t, term)
	}()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf(strings.Repeat(" ", 300)+"\nrm -r x\n"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	<-opened
	keys, _ := eventsTo(evs, 400*time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if keys[term] != 0 {
		t.Errorf("with Run commands Off, the terminal that took the keyboard got %d keys", keys[term])
	}
	if keys[app] == 0 || keys[app] >= 300 {
		t.Errorf("the app got %d keys", keys[app])
	}
	if r.Status != "refused" || r.Reason != "changed" || len(r.Steps) != 1 || r.Steps[0].Text != "xterm" {
		t.Errorf("%+v %+v", r, r.Steps)
	}
}

func TestOnARealScreenWithTheRootAsTheFocusTypingIntoATerminalIsRefused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} }) // Run commands is Off
	onX(t, w)
	w.who.answer = once
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	term := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 1000, 700), Color: leaf, Instance: "xterm", Class: "XTerm", PID: 792})
	x.Select(t, term, xproto.EventMaskKeyPress)
	evs := x.Events()
	t.Cleanup(func() { x.Focus(t, xproto.Window(xproto.InputFocusPointerRoot)) })
	xproto.WarpPointer(x.C, 0, x.Screen.Root, 0, 0, 0, 0, 600, 450)
	// A window manager with no window to focus gives the root window the keyboard: keys go to the window under the
	// pointer, here the terminal.
	if err := xproto.SetInputFocusChecked(x.C, xproto.InputFocusNone, x.Screen.Root, xproto.TimeCurrentTime).Check(); err != nil {
		t.Fatal(err)
	}
	x.Sync()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("rm -rf x"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Text != "xterm" || len(w.who.asked) != 0 {
		t.Errorf("%+v %+v", r, r.Steps)
	}
	if keys, _ := eventsTo(evs, 300*time.Millisecond); keys[term] != 0 {
		t.Errorf("the terminal got %d keys", keys[term])
	}
}

func TestOnARealScreenAClickThroughAnOverlayOnABlankedAppIsRefused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	s := onX(t, w)
	w.who.answer = once
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	vault := x.Window(t, testwin.Spec{Rect: image.Rect(300, 200, 700, 500), Color: brick, Instance: "1password", Class: "1Password", PID: 793})
	over := x.Window(t, testwin.Spec{Rect: image.Rect(250, 150, 750, 550), Color: leaf, Instance: "conky", Class: "Conky", PID: 794})
	x.ClickThrough(t, over)
	x.Select(t, vault, xproto.EventMaskButtonPress)
	evs := x.Events()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "left_click", "coordinate": pixel(s, 500, 350)})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "blanked" || r.Steps[0].Text != "1Password" || len(w.who.asked) != 0 {
		t.Errorf("%+v %+v", r, r.Steps)
	}
	if _, b := eventsTo(evs, 300*time.Millisecond); b[vault] != 0 {
		t.Errorf("the blanked app got %d clicks", b[vault])
	}
}
