//go:build linux && x11test

// The batch job on a real X server (xvfb-run -a -s '-screen 0 1920x1080x24' go test -tags x11test), with test windows
// the test draws itself through xgb: a click on a blanked app's window and on the client's own question window is
// refused, a window of WM_CLASS xterm counts as a terminal, and a step bound to one window stops as changed when
// another took the point or the focus, and XTEST input of another program is no take-over while a key of the X server's
// own keyboard is. What the windows get is what an app of the person's would get.
package agent

import (
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/input"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/testx"
	"sleutel/client/internal/ui"
	uix11 "sleutel/client/internal/ui/x11"
)

var (
	slate = color.RGBA{0x40, 0x60, 0x80, 0xff}
	brick = color.RGBA{0xd0, 0x30, 0x20, 0xff}
	leaf  = color.RGBA{0x20, 0xa0, 0x40, 0xff}
)

// onX gives the agent of a world the real screen and the real mouse and keyboard of the test's X server.
func onX(t *testing.T, w *world) fit.Shot {
	t.Helper()
	src, err := screen.OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(src.Close)
	in, err := input.OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(in.Close)
	w.a.Screen = &screen.Shooter{Src: src}
	w.a.Input = in
	w.a.Lock = lockOf(screen.Unlocked)
	b := src.Bounds()
	sw, sh := fit.Size(b.Dx(), b.Dy(), fit.Default)
	return fit.Shot{Screen: b, W: sw, H: sh}
}

// pixel is the pixel of the shot the model names for a point of the screen.
func pixel(s fit.Shot, x, y int) []int {
	px, py := s.Pixel(image.Pt(x, y))
	return []int{px, py}
}

// pressesOf counts the presses a test window got, by the event's code: internal/ui/x11, which this test binary holds,
// wraps xgb's events of presses in a type of its own.
func pressesOf(evs <-chan xgb.Event, quiet time.Duration) (buttons, keys int) {
	for {
		select {
		case ev := <-evs:
			switch ev.Bytes()[0] & 0x7f {
			case xproto.ButtonPress:
				buttons++
			case xproto.KeyPress:
				keys++
			}
		case <-time.After(quiet):
			return
		}
	}
}

func TestOnARealScreenAClickOnABlankedAppIsRefusedAndOnAnotherAppLands(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	s := onX(t, w)
	w.who.answer = once
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	vault := x.Window(t, testwin.Spec{Rect: image.Rect(300, 200, 700, 500), Color: brick, Instance: "1password", Class: "1Password", PID: 777})
	app := x.Window(t, testwin.Spec{Rect: image.Rect(900, 200, 1300, 500), Color: leaf, Instance: "testapp", Class: "TestApp", PID: 778})
	x.Select(t, vault, xproto.EventMaskButtonPress)
	x.Select(t, app, xproto.EventMaskButtonPress)
	evs := x.Events()

	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "left_click", "coordinate": pixel(s, 500, 350)})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "blanked" || r.Steps[0].Text != "1Password" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if b, _ := pressesOf(evs, 200*time.Millisecond); b != 0 {
		t.Errorf("the blanked app got %d clicks", b)
	}
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", map[string]any{"do": "left_click", "coordinate": pixel(s, 1100, 350)})})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "done" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if q := w.who.asked[0]; !strings.HasPrefix(q.Box.Text, "1. Click at ") || !strings.HasSuffix(q.Box.Text, ", in TestApp") {
		t.Errorf("%q", q.Box.Text)
	}
	if b, _ := pressesOf(evs, 300*time.Millisecond); b != 1 {
		t.Errorf("the app got %d clicks", b)
	}
}

func TestOnARealScreenAClickOnTheClientsOwnQuestionWindowIsRefusedAsOwn(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	s := onX(t, w)
	w.who.answer = once
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	d, err := uix11.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	shown := make(chan uix11.Shown, 4)
	d.OnShown = func(s uix11.Shown) { shown <- s }
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	answered := make(chan terms.Answer, 1)
	go func() {
		answered <- d.Ask(ctx, ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Plan the trip”."},
			Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Timeout: 30 * time.Second})
	}()
	var sh uix11.Shown
	select {
	case sh = <-shown:
	case <-time.After(10 * time.Second):
		t.Fatal("the question window did not show")
	}
	allow := sh.Buttons[0]
	time.Sleep(1200 * time.Millisecond) // past the window's first second, when a press would count
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "left_click", "coordinate": pixel(s, allow.X+allow.W/2, allow.Y+allow.H/2)})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "own" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	select {
	case a := <-answered:
		t.Fatalf("the client's own question was answered: %v", a)
	case <-time.After(500 * time.Millisecond):
	}
	if p, _ := w.a.Input.Pointer(); p.In(image.Rect(allow.X, allow.Y, allow.X+allow.W, allow.Y+allow.H)) {
		t.Errorf("the pointer was moved onto the button: %v", p)
	}
	cancel()
	<-answered
}

func TestOnARealScreenAWindowOfClassXtermCountsAsATerminal(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	onX(t, w)
	w.who.answer = once
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	term := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 1000, 700), Color: leaf, Instance: "xterm", Class: "XTerm", PID: 779})
	x.Select(t, term, xproto.EventMaskKeyPress)
	x.Focus(t, term)
	evs := x.Events()

	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("ls ~/Mail"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Text != "xterm" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if _, k := pressesOf(evs, 200*time.Millisecond); k != 0 {
		t.Errorf("the terminal got %d keys", k)
	}
	next := w.a.State().Terms
	next.Terms.Commands = terms.Grant{Scope: terms.Ask}
	w.a.mu.Lock()
	w.a.st.Terms = next
	w.a.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("ls ~/Mail"))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "done" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if q := w.who.asked[0]; q.Box.Text != "1. Type 9 characters into xterm: ls ~/Mail ⟵ typing into a terminal runs commands" {
		t.Errorf("%q", q.Box.Text)
	}
	if _, k := pressesOf(evs, 300*time.Millisecond); k < 9 {
		t.Errorf("the terminal got %d keys", k)
	}
}

func TestOnARealScreenAStepBoundToOneWindowStopsAsChangedWhenAnotherTookThePointOrTheFocus(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	s := onX(t, w)
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	app := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 800, 600), Color: leaf, Instance: "testapp", Class: "TestApp", PID: 780})
	x.Select(t, app, xproto.EventMaskButtonPress|xproto.EventMaskKeyPress)
	evs := x.Events()
	// The question names TestApp; by the time of the click another window is there.
	var other xproto.Window
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		other = x.Window(t, testwin.Spec{Rect: image.Rect(400, 300, 600, 500), Color: brick, Instance: "other", Class: "Other", PID: 781})
		x.Select(t, other, xproto.EventMaskButtonPress|xproto.EventMaskKeyPress)
		return terms.Once
	}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "left_click", "coordinate": pixel(s, 500, 400)})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "changed" || r.Steps[0].Text != "Other" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if b, _ := pressesOf(evs, 200*time.Millisecond); b != 0 {
		t.Errorf("%d clicks landed", b)
	}
	// The focus: the question names TestApp in front; by the time of the typing another window has the keyboard.
	x.Focus(t, app)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { x.Focus(t, other); return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("hello"))})
	r = w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "refused" || r.Reason != "changed" || r.Steps[0].Text != "Other" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if q := w.who.asked[len(w.who.asked)-1]; q.Box.Text != "1. Type 5 characters into TestApp: hello" {
		t.Errorf("%q", q.Box.Text)
	}
	if _, k := pressesOf(evs, 200*time.Millisecond); k != 0 {
		t.Errorf("%d keys landed", k)
	}
}

// XTEST input of another program during a batch is no take-over, as Sleutel's own is not; a key of the X server's own
// keyboard, which XInput2 tells from the XTEST devices, is the person's and stops the batch as take-over.
func TestOnARealScreenXTESTInputOfAnotherProgramIsNoTakeOverAndTheRealKeyboardIs(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	s := onX(t, w)
	w.who.answer = once
	d, err := uix11.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	w.a.Takeover = d
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	app := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 800, 600), Color: leaf, Instance: "testapp", Class: "TestApp", PID: 782})
	x.Select(t, app, xproto.EventMaskButtonPress)
	other, err := xgb.NewConn()
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	hands, err := testx.Open(other)
	if err != nil {
		t.Fatal(err)
	}
	root := xproto.Setup(other).DefaultScreen(other).Root
	at := func() map[string]any { return map[string]any{"do": "left_click", "coordinate": pixel(s, 500, 400)} }

	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", at(), wait(1.5))})
	time.Sleep(600 * time.Millisecond)
	xtest.FakeInput(other, xproto.KeyPress, 38, 0, root, 0, 0, 0)
	xtest.FakeInput(other, xproto.KeyRelease, 38, 0, root, 0, 0, 0)
	xtest.FakeInput(other, xproto.MotionNotify, 0, 0, root, 900, 700, 0)
	other.Sync()
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" {
		t.Fatalf("XTEST input of another program stopped the batch: %+v %+v", r, r.Steps)
	}

	start := time.Now()
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", at(), wait(5))})
	time.Sleep(600 * time.Millisecond)
	if err := hands.Key(38); err != nil {
		t.Fatal(err)
	}
	r := w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "stopped" || r.Reason != "takeover" || len(r.Steps) != 2 || r.Steps[0].Status != "done" || r.Steps[1].Reason != "takeover" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("stopped after %v", took)
	}
}

// clickToFocus is the window manager of a click-to-focus desktop, as most are: the window the person (or Sleutel)
// clicks gets the keyboard, and then, when then is not 0, another window takes it (a dialog that opens, say). It
// keeps what each test window got: clicks, and the characters of the keys pressed in it.
type clickToFocus struct {
	mu   sync.Mutex
	got  map[xproto.Window][]string
	then xproto.Window
}

func desktopOf(t *testing.T, x *testwin.X, then xproto.Window) *clickToFocus {
	d := &clickToFocus{got: map[xproto.Window][]string{}, then: then}
	evs := x.Events()
	go func() {
		for ev := range evs {
			b := ev.Bytes()
			win := xproto.Window(binary.LittleEndian.Uint32(b[12:16]))
			switch b[0] & 0x7f {
			case xproto.ButtonPress:
				xproto.SetInputFocus(x.C, xproto.InputFocusPointerRoot, win, xproto.TimeCurrentTime)
				d.mu.Lock()
				d.got[win] = append(d.got[win], "click")
				then := d.then
				d.mu.Unlock()
				if then != 0 {
					xproto.SetInputFocus(x.C, xproto.InputFocusPointerRoot, then, xproto.TimeCurrentTime)
				}
				x.Sync()
			case xproto.KeyPress:
				r, err := xproto.GetKeyboardMapping(x.C, xproto.Keycode(b[1]), 1).Reply()
				if err != nil || len(r.Keysyms) == 0 {
					continue
				}
				d.mu.Lock()
				d.got[win] = append(d.got[win], string(rune(r.Keysyms[0])))
				d.mu.Unlock()
			}
		}
	}()
	return d
}

func (d *clickToFocus) of(w xproto.Window) []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return slices.Clone(d.got[w])
}

// A click into one app and typing after it in one batch, on a click-to-focus desktop (P7 of the protocol check): the
// question names the typing for the app clicked, and the text lands there; when another app takes the keyboard after
// the click, the typing is refused as changed and nothing is typed anywhere.
func TestOnARealScreenTypingAfterAClickIntoAnotherAppGoesToTheAppClicked(t *testing.T) {
	for _, c := range []struct {
		name           string
		browserTakesIt bool // after the click the browser takes the keyboard again
	}{{"the app clicked keeps the keyboard", false}, {"another app takes the keyboard after the click", true}} {
		t.Run(c.name, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
			s := onX(t, w)
			w.who.answer = once
			x := testwin.Dial(t)
			x.Backdrop(t, slate)
			mail := x.Window(t, testwin.Spec{Rect: image.Rect(1300, 100, 1700, 350), Color: leaf, Instance: "mail", Class: "Mail", PID: 790})
			browser := x.Window(t, testwin.Spec{Rect: image.Rect(1300, 450, 1700, 700), Color: brick, Instance: "browser", Class: "Browser", PID: 791})
			x.Select(t, mail, xproto.EventMaskButtonPress|xproto.EventMaskKeyPress)
			x.Select(t, browser, xproto.EventMaskButtonPress|xproto.EventMaskKeyPress)
			x.Focus(t, browser) // the browser has the keyboard before the click
			var then xproto.Window
			if c.browserTakesIt {
				then = browser
			}
			desk := desktopOf(t, x, then)

			w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "left_click", "coordinate": pixel(s, 1500, 200)}, typeOf("hi"))})
			r := w.srv.result(t, "j-aaaaaaaaaaaa")
			if q := w.who.asked[0].Box.Text; !strings.HasSuffix(q, ", in Mail\n2. Type 2 characters into Mail: hi") {
				t.Errorf("the question: %q", q)
			}
			time.Sleep(200 * time.Millisecond) // what the windows got
			if !c.browserTakesIt {
				if r.Status != "done" || len(r.Steps) != 2 {
					t.Fatalf("%+v %+v", r, r.Steps)
				}
				if got := desk.of(mail); !slices.Equal(got, []string{"click", "h", "i"}) {
					t.Errorf("Mail got %q", got)
				}
			} else {
				if r.Status != "refused" || r.Reason != "changed" || len(r.Steps) != 2 || r.Steps[1].Text != "Browser" {
					t.Fatalf("%+v %+v", r, r.Steps)
				}
				if got := desk.of(mail); !slices.Equal(got, []string{"click"}) {
					t.Errorf("Mail got %q", got)
				}
			}
			if got := desk.of(browser); len(got) != 0 {
				t.Errorf("the browser got %q", got)
			}
		})
	}
}
