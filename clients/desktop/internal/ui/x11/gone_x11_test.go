//go:build linux && x11test

// The test of a display whose X server goes away while the client runs (the tag x11test): the person signs out, and
// the client must know, so that it ends and the next session's client starts afresh.
package x11

import (
	"testing"
	"time"

	"sleutel/client/internal/screen/testwin"
)

func TestTheDisplaySaysWhenItsXServerIsGone(t *testing.T) {
	disp, stop, err := testwin.Start(640, 480, 24)
	if err != nil {
		t.Skip(err)
	}
	t.Setenv("DISPLAY", disp)
	t.Setenv("XAUTHORITY", "/dev/null")
	d, err := Open()
	if err != nil {
		stop()
		t.Fatal(err)
	}
	defer d.Close()
	select {
	case <-d.Done():
		t.Fatal("gone while the X server runs")
	case <-time.After(200 * time.Millisecond):
	}
	stop() // the person signs out: the X server of the session ends
	select {
	case <-d.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("the display did not say that its X server is gone")
	}
}
