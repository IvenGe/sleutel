//go:build linux && x11test

// The take-over on a real X server (the tag x11test, under xvfb-run): while Sleutel acts, input from another program
// through XTEST is no take-over, and a key or a button of the X server's own keyboard and mouse is the person's.
package x11

import (
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/testx"
)

func heard(person <-chan struct{}, wait time.Duration) bool {
	select {
	case <-person:
		return true
	case <-time.After(wait):
		return false
	}
}

func TestXTESTInputOfAnotherProgramIsNoTakeOverAndTheKeyboardOfTheXServerIs(t *testing.T) {
	// An X server of the test's own: the keys of the person's keyboard go to whatever has the focus there.
	t.Setenv("DISPLAY", testwin.Server(t, 1280, 800, 24))
	t.Setenv("XAUTHORITY", "/dev/null")
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	other, err := xgb.NewConn() // another program, which sends input as any program can
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	hands, err := testx.Open(other)
	if err != nil {
		t.Fatal(err)
	}
	root := xproto.Setup(other).DefaultScreen(other).Root

	person, stop := d.Watch()
	xtest.FakeInput(other, xproto.MotionNotify, 0, 0, root, 300, 200, 0)
	xtest.FakeInput(other, xproto.ButtonPress, 1, 0, root, 0, 0, 0)
	xtest.FakeInput(other, xproto.ButtonRelease, 1, 0, root, 0, 0, 0)
	xtest.FakeInput(other, xproto.KeyPress, 38, 0, root, 0, 0, 0)
	xtest.FakeInput(other, xproto.KeyRelease, 38, 0, root, 0, 0, 0)
	other.Sync()
	if heard(person, 500*time.Millisecond) {
		t.Fatal("XTEST input of another program counted as the person")
	}
	if err := hands.Key(38); err != nil {
		t.Fatal(err)
	}
	if !heard(person, 2*time.Second) {
		t.Fatal("a key of the X server's own keyboard was not the person")
	}
	stop()
	stop() // twice does no harm

	// A watch that ended hears nothing more; a new one hears the mouse.
	if err := hands.Key(38); err != nil {
		t.Fatal(err)
	}
	if heard(person, 300*time.Millisecond) {
		t.Error("an ended watch still heard the person")
	}
	person, stop = d.Watch()
	defer stop()
	if err := hands.Button(1); err != nil {
		t.Fatal(err)
	}
	if !heard(person, 2*time.Second) {
		t.Fatal("a button of the X server's own mouse was not the person")
	}
}
