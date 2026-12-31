//go:build darwin && mactest

// The tests of a Mac's mouse and keyboard that need a Mac (run on macos-latest by clients/ci/macos-tests.yml):
// CGEventPost clicks into a test window and types into it what was typed (a character beyond the first plane, a tab
// and a line break too), keys by their names reach it, the pointer is where it was put, and nothing more is sent once
// another window has the keyboard. A runner that does not let the test use the mouse and keyboard skips them.
package input_test

import (
	"context"
	"errors"
	"image"
	"testing"
	"time"

	"sleutel/client/internal/input"
	"sleutel/client/internal/mactest"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui/mac"
)

func TestMain(m *testing.M) { mactest.Main(m) }

func TestCGEventPostClicksAndTypesIntoATestWindow(t *testing.T) {
	mactest.NeedInput(t)
	src, err := screen.OpenMac(nil)
	if err != nil {
		t.Fatal(err)
	}
	dev, err := input.OpenMac(screen.MacDisplays, src.Focus, mac.Layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	w := mactest.Open(t, image.Rect(300, 300, 700, 520), 1, 1, 1, "A window to type into")
	w.NeedKeyboard(t)
	ds, _ := screen.MacDisplays()
	s := screen.MacScale(ds)
	at := w.Middle().Mul(s)
	if err := dev.Move(at); err != nil {
		t.Fatal(err)
	}
	if err := dev.Click(input.Left, 1, nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if p, err := dev.Pointer(); err != nil || p.Sub(at).X*p.Sub(at).X > 4 || p.Sub(at).Y*p.Sub(at).Y > 4 {
		t.Fatalf("the pointer is at %v %v, put at %v", p, err, at)
	}
	ctx := context.Background()
	if err := dev.Type(ctx, "héllo 😀\tx\n", w.ID); err != nil {
		t.Fatal(err)
	}
	keys, err := input.Keys("a")
	if err != nil {
		t.Fatal(err)
	}
	if err := dev.Keys(ctx, keys, 2, w.ID); err != nil {
		t.Fatal(err)
	}
	time.Sleep(400 * time.Millisecond)
	if got, want := w.Text(), "héllo 😀\tx\naa"; got != want {
		t.Fatalf("the window has %q, want %q", got, want)
	}
	// Keys meant for another window: nothing is sent.
	if err := dev.Type(ctx, "z", w.ID+1_000_000); !errors.Is(err, input.ErrFocusMoved) {
		t.Fatalf("typing for another window: %v", err)
	}
	time.Sleep(200 * time.Millisecond)
	if got := w.Text(); got != "héllo 😀\tx\naa" {
		t.Fatalf("typed for another window, the test window has %q", got)
	}
	// A point on no display.
	if err := dev.Move(image.Pt(-1_000_000, -1_000_000)); err == nil {
		t.Fatal("a move to no display worked")
	}
	dev.Release()
}
