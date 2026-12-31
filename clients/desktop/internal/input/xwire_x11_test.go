//go:build linux && x11test

// The tests of what the mouse and keyboard's own connection to the X server meets on a real one (the tag x11test, under
// xvfb-run): many changes of the keyboard map, which the server tells every connection of; a screen that changes its
// size; Caps Lock left on; a second layout; and a text in a script the keyboard map lacks.
package input

import (
	"context"
	"errors"
	"image"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/testx"
)

// within runs f and says whether it ended within d.
func within(d time.Duration, f func() error) (error, bool) {
	ch := make(chan error, 1)
	go func() { ch <- f() }()
	select {
	case err := <-ch:
		return err, true
	case <-time.After(d):
		return nil, false
	}
}

func TestTheMouseAndKeyboardStillWorkAfterTheKeyboardMapChanged5100Times(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, _ := pad(t)
	d, err := OpenX11() // closed only when it answers: a connection that stopped would not let go of the test
	if err != nil {
		t.Fatal(err)
	}
	testwin.Remap(t, 5100)
	if err, ok := within(5*time.Second, func() error { return d.Move(image.Pt(10, 10)) }); !ok || err != nil {
		t.Fatalf("a move after 5,100 changes of the keyboard map: ended %v, %v", ok, err)
	}
	if err, ok := within(5*time.Second, func() error { return d.Type(context.Background(), "a", focused(t, x)) }); !ok || err != nil {
		t.Fatalf("typing after 5,100 changes of the keyboard map: ended %v, %v", ok, err)
	}
	d.Close()
}

func TestThePointerMayGoWhereTheScreenIsNowAfterItChangedItsSize(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 1920, 1080, 24))
	x := testwin.Dial(t)
	x.Resize(t, 1280, 720)
	d := open(t) // the client started on the smaller screen; a monitor is plugged in after
	x.Resize(t, 1920, 1080)
	if err := d.Move(image.Pt(1800, 1000)); err != nil {
		t.Errorf("the screen grew to 1920×1080: %v", err)
	}
	if p, _ := d.Pointer(); p != image.Pt(1800, 1000) {
		t.Errorf("the pointer is at %v", p)
	}
	x.Resize(t, 1024, 768)
	if err := d.Move(image.Pt(1500, 700)); err == nil {
		t.Error("the screen shrank to 1024×768, and the pointer was sent to 1500, 700")
	}
}

// keyAs is the character a key press types as an app of today reads it (GTK, Qt: they use XKB): the group of the
// keyboard in bits 13 and 14 of the event's state picks the columns of the key's keysyms, Shift the second of them, and
// Caps Lock turns the case of a letter. False for other events, and for a key that types nothing (a modifier).
func keyAs(t *testing.T, x *testwin.X, ev xgb.Event) (rune, bool) {
	b := ev.Bytes()
	if b[0]&0x7f != xproto.KeyPress {
		return 0, false
	}
	code, state := xproto.Keycode(b[1]), uint16(b[28])|uint16(b[29])<<8
	r, err := xproto.GetKeyboardMapping(x.C, code, 1).Reply()
	if err != nil {
		t.Error(err)
		return 0, false
	}
	cols := r.Keysyms
	if g := int(state>>13) & 3; g == 1 && len(cols) >= 4 && (cols[2] != 0 || cols[3] != 0) {
		cols = cols[2:]
	}
	sym := uint32(cols[0])
	if state&xproto.ModMaskShift != 0 && len(cols) > 1 && cols[1] != 0 {
		sym = uint32(cols[1])
	}
	if sym >= 0xffe1 && sym <= 0xffee || sym == 0xfe03 || sym == 0 { // a modifier, AltGr, or none: nothing typed
		return 0, false
	}
	c := rune(sym)
	if sym > 0x1000000 {
		c = rune(sym - 0x1000000)
	}
	if state&xproto.ModMaskShift != 0 && len(cols) > 1 && cols[1] == 0 {
		c = unicode.ToUpper(c)
	}
	if state&xproto.ModMaskLock != 0 && unicode.IsLetter(c) {
		if unicode.IsUpper(c) {
			c = unicode.ToLower(c)
		} else {
			c = unicode.ToUpper(c)
		}
	}
	return c, true
}

// typedAs reads what an XKB app reads (keyAs) until no event has come for quiet.
func typedAs(t *testing.T, x *testwin.X, evs <-chan xgb.Event, quiet time.Duration) string {
	var out []rune
	for {
		select {
		case ev := <-evs:
			if c, ok := keyAs(t, x, ev); ok {
				out = append(out, c)
			}
		case <-time.After(quiet):
			return string(out)
		}
	}
}

// typedDuring runs typ (a type step) and reads what an XKB app reads while it runs and after, until no event has come
// for quiet once typ has ended: a key that comes late on a busy machine (the map changed first for a letter it lacks)
// is still read with its text, not missed or read with the next one.
func typedDuring(t *testing.T, x *testwin.X, evs <-chan xgb.Event, quiet time.Duration, typ func() error) (string, error) {
	done := make(chan error, 1)
	go func() { done <- typ() }()
	var out []rune
	var err error
	var after <-chan time.Time // the quiet time, from the end of typ and of each event after it
	for ended := done; ; {
		select {
		case ev := <-evs:
			if c, ok := keyAs(t, x, ev); ok {
				out = append(out, c)
			}
			if ended == nil {
				after = time.After(quiet)
			}
		case err = <-ended:
			ended, after = nil, time.After(quiet)
		case <-after:
			return string(out), err
		}
	}
}

// editor is a test window that has the keyboard and reads what an XKB app reads.
func editor(t *testing.T) (*testwin.X, <-chan xgb.Event) {
	x := testwin.Dial(t)
	xk, err := xproto.QueryExtension(x.C, uint16(len("XKEYBOARD")), "XKEYBOARD").Reply()
	if err != nil || !xk.Present {
		t.Skip("no XKEYBOARD")
	}
	ck := x.C.NewCookie(true, true)
	x.C.NewRequest([]byte{xk.MajorOpcode, 0, 2, 0, 1, 0, 0, 0}, ck) // XkbUseExtension 1.0: the group comes in the state
	if _, err := ck.Reply(); err != nil {
		t.Fatal(err)
	}
	w := x.Backdrop(t, slate)
	x.Select(t, w, xproto.EventMaskKeyPress)
	x.Focus(t, w)
	return x, x.Events()
}

func TestWithCapsLockOnTheTextIsTypedAsAsked(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	// The person left Caps Lock on (key 66 of Xvfb's map).
	xtest.Init(x.C)
	xtest.FakeInput(x.C, xproto.KeyPress, 66, 0, x.Screen.Root, 0, 0, 0)
	xtest.FakeInput(x.C, xproto.KeyRelease, 66, 0, x.Screen.Root, 0, 0, 0)
	x.Sync()
	time.Sleep(100 * time.Millisecond)
	typedAs(t, x, evs, 100*time.Millisecond)
	text := "Hello World, my password is hunter2"
	into := focused(t, x)
	g, err := typedDuring(t, x, evs, 400*time.Millisecond, func() error { return d.Type(context.Background(), text, into) })
	if err != nil {
		t.Fatal(err)
	}
	if g != text {
		t.Errorf("with Caps Lock on, asked %q, the app got %q", text, g)
	}
}

// capsLockOn says whether Caps Lock is on now, as the person's own apps see it.
func capsLockOn(t *testing.T, x *testwin.X) bool {
	t.Helper()
	q, err := xproto.QueryPointer(x.C, x.Screen.Root).Reply()
	if err != nil {
		t.Fatal(err)
	}
	return q.Mask&xproto.ModMaskLock != 0
}

// setCapsLock turns Caps Lock on or off as the person does, with its key (66 of Xvfb's map).
func setCapsLock(t *testing.T, x *testwin.X, on bool) {
	t.Helper()
	if capsLockOn(t, x) == on {
		return
	}
	xtest.Init(x.C)
	xtest.FakeInput(x.C, xproto.KeyPress, 66, 0, x.Screen.Root, 0, 0, 0)
	xtest.FakeInput(x.C, xproto.KeyRelease, 66, 0, x.Screen.Root, 0, 0, 0)
	x.Sync()
	if capsLockOn(t, x) != on {
		t.Fatalf("Caps Lock did not turn %v", on)
	}
}

// With Caps Lock on or off, letters of every script come as asked: those on the keyboard map, those put on a free key
// for the moment (Cyrillic, Polish, Greek on a US map) and those past Latin-1; and Caps Lock is as the person left it
// once the text is typed.
func TestWithCapsLockOnOrOffLettersOfEveryScriptAreTypedAsAskedAndCapsLockStaysAsItWas(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	for _, on := range []bool{false, true} {
		setCapsLock(t, x, on)
		time.Sleep(50 * time.Millisecond)
		typedAs(t, x, evs, 100*time.Millisecond)
		for _, text := range []string{"Hello World, Straße 42", "Привет мир", "zażółć gęślą jaźń", "Ελλάδα"} {
			into := focused(t, x)
			g, err := typedDuring(t, x, evs, 400*time.Millisecond, func() error { return d.Type(context.Background(), text, into) })
			if err != nil {
				t.Fatal(err)
			}
			if g != text {
				t.Errorf("Caps Lock on %v: asked %q, the app got %q", on, text, g)
			}
			if capsLockOn(t, x) != on {
				t.Errorf("Caps Lock was on %v, and after typing %q it is on %v", on, text, !on)
			}
		}
	}
}

// A type step that is stopped while it types (Release, as the batch's end and the stop key let go of everything) puts
// Caps Lock back at once, and the end of the step does not turn it again.
func TestReleaseWhileTypingPutsCapsLockBackOnce(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	setCapsLock(t, x, true)
	go collect(evs, time.Second)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	into := focused(t, x)
	go func() { done <- d.Type(ctx, strings.Repeat("Привет ", 60), into) }()
	for end := time.Now().Add(3 * time.Second); capsLockOn(t, x); time.Sleep(time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("Caps Lock stayed on while the text was typed")
		}
	}
	d.Release()
	if !capsLockOn(t, x) {
		t.Error("after Release, Caps Lock is still off")
	}
	cancel()
	<-done
	x.Sync()
	if !capsLockOn(t, x) {
		t.Error("once the stopped type step ended, Caps Lock is off")
	}
}

func TestWithTheSecondLayoutOnTheTextIsTypedAsAsked(t *testing.T) {
	if _, err := exec.LookPath("setxkbmap"); err != nil {
		t.Skip("no setxkbmap")
	}
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	// Two layouts, the person on the second one, as many people who write in two languages are.
	if out, err := exec.Command("setxkbmap", "-layout", "us,de", "-option", "grp:alt_shift_toggle").CombinedOutput(); err != nil {
		t.Fatalf("setxkbmap: %v %s", err, out)
	}
	time.Sleep(200 * time.Millisecond)
	hands, err := testx.Open(x.C)
	if err != nil {
		t.Fatal(err)
	}
	q, _ := xproto.QueryExtension(x.C, uint16(len("XInputExtension")), "XInputExtension").Reply()
	press := func(code byte, down bool) { // the person's own keyboard: Alt+Shift switches the layout
		typ := q.FirstEvent + 2
		if down {
			typ = q.FirstEvent + 1
		}
		if err := xtest.FakeInputChecked(x.C, typ, code, 0, x.Screen.Root, 0, 0, hands.Keyboard).Check(); err != nil {
			t.Fatal(err)
		}
	}
	press(64, true) // Alt_L
	press(50, true) // Shift_L
	press(50, false)
	press(64, false)
	x.Sync()
	time.Sleep(200 * time.Millisecond)
	typedAs(t, x, evs, 100*time.Millisecond)
	for _, text := range []string{"yz-/hello", "Zürich: Straße"} {
		into := focused(t, x)
		g, err := typedDuring(t, x, evs, 400*time.Millisecond, func() error { return d.Type(context.Background(), text, into) })
		if err != nil {
			t.Fatal(err)
		}
		if g != text {
			t.Errorf("layouts us,de with de on: asked %q, the app got %q", text, g)
		}
	}
}

func TestATextInAScriptTheKeyboardMapLacksIsTypedWholeInParts(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := pad(t)
	d := open(t)
	before, err := d.keymap()
	if err != nil {
		t.Fatal(err)
	}
	text := "Здравствуйте! Сегодня я проверю, как работает этот компьютер, и напишу короткий отчёт."
	if len(before.Spare(256)) >= 40 {
		t.Fatalf("the map has %d free keys: the test needs fewer than the text's letters", len(before.Spare(256)))
	}
	collect(evs, 50*time.Millisecond)
	got := make(chan string, 1)
	go func() { got <- typed(t, x, evs, time.Second) }()
	if err := d.Type(context.Background(), text, focused(t, x)); err != nil {
		t.Fatal(err)
	}
	if g := <-got; g != text {
		t.Errorf("the window got %q, want %q", g, text)
	}
	after, err := d.keymap()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(before.Syms, after.Syms) {
		t.Error("the keyboard map is not put back as it was")
	}
}

func TestKeysGoOnlyToTheWindowTheStepWasDecidedFor(t *testing.T) {
	x, evs := pad(t)
	d := open(t)
	app := focused(t, x)
	other := x.Window(t, testwin.Spec{Rect: image.Rect(1200, 600, 1600, 900), Color: slate, Instance: "xterm", Class: "XTerm", PID: 9101})
	x.Select(t, other, xproto.EventMaskKeyPress)
	x.Focus(t, xproto.Window(app))
	collect(evs, 50*time.Millisecond)
	// Another window takes the keyboard after the first 20 keys of a long text: it gets none of the rest.
	counts := make(chan map[xproto.Window]int, 1)
	go func() {
		n := map[xproto.Window]int{}
		for moved := false; ; {
			select {
			case ev := <-evs:
				if e, ok := ev.(xproto.KeyPressEvent); ok {
					n[e.Event]++
					if !moved && n[xproto.Window(app)] == 20 {
						moved = true
						x.Focus(t, other)
					}
				}
			case <-time.After(500 * time.Millisecond):
				counts <- n
				return
			}
		}
	}()
	err := d.Type(context.Background(), strings.Repeat("a", 400), app)
	n := <-counts
	if !errors.Is(err, ErrFocusMoved) {
		t.Errorf("typing on after another window took the keyboard: %v", err)
	}
	if n[other] != 0 || n[xproto.Window(app)] < 20 || n[xproto.Window(app)] > 22 {
		t.Errorf("the app got %d keys, the other window %d", n[xproto.Window(app)], n[other])
	}
	// A key action decided for the app while the other window has the keyboard sends nothing.
	keys, _ := Keys("ctrl+alt+t Return")
	if err := d.Keys(context.Background(), keys, 1, app); !errors.Is(err, ErrFocusMoved) {
		t.Errorf("keys for a window that does not have the keyboard: %v", err)
	}
	for _, ev := range collect(evs, 150*time.Millisecond) {
		if _, ok := ev.(xproto.KeyPressEvent); ok {
			t.Fatalf("a key was sent: %+v", ev)
		}
	}
	if held := heldKeys(t, x); len(held) > 0 {
		t.Errorf("keys still held: %v", held)
	}
}

// With Caps Lock on, a window that takes the keyboard in the middle of a text gets no key either: none of the text,
// and none that puts Caps Lock back (a virtual machine's or a remote desktop's window would pass it on there), and Caps
// Lock is as the person left it after.
func TestWithCapsLockOnAWindowThatTakesTheKeyboardInTheMiddleOfATextGetsNoKey(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 1920, 1080, 24))
	x, evs := pad(t)
	d := open(t)
	app := focused(t, x)
	other := x.Window(t, testwin.Spec{Rect: image.Rect(1200, 600, 1600, 900), Color: slate, Instance: "xterm", Class: "XTerm", PID: 9101})
	x.Select(t, other, xproto.EventMaskKeyPress|xproto.EventMaskKeyRelease)
	x.Focus(t, xproto.Window(app))
	setCapsLock(t, x, true)
	collect(evs, 50*time.Millisecond)
	codes := make(chan []xproto.Keycode, 1)
	go func() {
		var got []xproto.Keycode // the keys of the other window, pressed or let go
		for n, moved := 0, false; ; {
			select {
			case ev := <-evs:
				switch e := ev.(type) {
				case xproto.KeyPressEvent:
					if e.Event == other {
						got = append(got, e.Detail)
					} else if n++; !moved && n == 20 {
						moved = true
						x.Focus(t, other)
					}
				case xproto.KeyReleaseEvent:
					if e.Event == other {
						got = append(got, e.Detail)
					}
				}
			case <-time.After(500 * time.Millisecond):
				codes <- got
				return
			}
		}
	}()
	err := d.Type(context.Background(), strings.Repeat("a", 400), app)
	got := <-codes
	if !errors.Is(err, ErrFocusMoved) {
		t.Errorf("typing on after another window took the keyboard: %v", err)
	}
	if len(got) > 0 {
		t.Errorf("with Caps Lock on, the window that took the keyboard in the middle of the text got keys %v", got)
	}
	if !capsLockOn(t, x) {
		t.Error("Caps Lock is off after the type step; the person left it on")
	}
	if held := heldKeys(t, x); len(held) > 0 {
		t.Errorf("keys still held: %v", held)
	}
}

// groupNow is the XKB group the core keyboard is in (XkbGetState, byte 12 of the reply): the layout the person's
// layout indicator shows, 0 for the first.
func groupNow(t *testing.T, x *testwin.X) int {
	t.Helper()
	q, err := xproto.QueryExtension(x.C, uint16(len("XKEYBOARD")), "XKEYBOARD").Reply()
	if err != nil || !q.Present {
		t.Skip("no XKEYBOARD")
	}
	ck := x.C.NewCookie(true, true)
	x.C.NewRequest([]byte{q.MajorOpcode, 4, 2, 0, 0x00, 0x01, 0, 0}, ck)
	r, err := ck.Reply()
	if err != nil || len(r) < 13 {
		t.Fatalf("XkbGetState: %v", err)
	}
	return int(r[12] & 3)
}

// Many people who write in two scripts have the Caps Lock key switch the layout and Shift with it turn Caps Lock on
// (setxkbmap -option grp:caps_toggle: the key's first keysym is ISO_Next_Group, Caps_Lock its second). With Caps Lock
// on there, a type step types the text as asked and leaves the layout and Caps Lock as the person left them.
func TestWithCapsLockOnAndTheCapsLockKeySwitchingTheLayoutTheTextAndTheLayoutStayAsAsked(t *testing.T) {
	if _, err := exec.LookPath("setxkbmap"); err != nil {
		t.Skip("no setxkbmap")
	}
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	if out, err := exec.Command("setxkbmap", "-layout", "us,ru", "-option", "grp:caps_toggle").CombinedOutput(); err != nil {
		t.Fatalf("setxkbmap: %v %s", err, out)
	}
	time.Sleep(200 * time.Millisecond)
	xtest.Init(x.C)
	key := func(code byte, down bool) {
		typ := byte(xproto.KeyRelease)
		if down {
			typ = xproto.KeyPress
		}
		xtest.FakeInput(x.C, typ, code, 0, x.Screen.Root, 0, 0, 0)
	}
	key(50, true) // Shift+Caps Lock (Shift_L, 66): Caps Lock on, the layout stays us
	key(66, true)
	key(66, false)
	key(50, false)
	x.Sync()
	time.Sleep(100 * time.Millisecond)
	if !capsLockOn(t, x) || groupNow(t, x) != 0 {
		t.Fatalf("set-up: Caps Lock on %v, layout %d", capsLockOn(t, x), groupNow(t, x)+1)
	}
	typedAs(t, x, evs, 100*time.Millisecond)
	for _, text := range []string{"hello", "Привет мир"} {
		into := focused(t, x)
		g, err := typedDuring(t, x, evs, 600*time.Millisecond, func() error { return d.Type(context.Background(), text, into) })
		if err != nil {
			t.Fatal(err)
		}
		if g != text {
			t.Errorf("Caps Lock on, its key switching the layout: asked %q, the app got %q", text, g)
		}
		if g := groupNow(t, x); g != 0 {
			t.Errorf("the person was in layout 1 (us); after typing %q the keyboard is in layout %d", text, g+1)
		}
		if !capsLockOn(t, x) {
			t.Errorf("Caps Lock is off after typing %q; the person left it on", text)
		}
	}
}

// On a busy machine the first key of a text can come a while after the test began to read, longer than the reader's
// quiet time (the map changed for a letter it lacks, say): the text is still read whole.
func TestATextWhoseFirstKeyComesLateIsStillReadWhole(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	x, evs := editor(t)
	d := open(t)
	typedAs(t, x, evs, 100*time.Millisecond)
	into := focused(t, x)
	g, err := typedDuring(t, x, evs, 400*time.Millisecond, func() error {
		time.Sleep(600 * time.Millisecond) // the machine is busy
		return d.Type(context.Background(), "Ελλάδα", into)
	})
	if err != nil {
		t.Fatal(err)
	}
	if g != "Ελλάδα" {
		t.Errorf("asked %q, the app got %q", "Ελλάδα", g)
	}
}
