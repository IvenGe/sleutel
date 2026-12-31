//go:build windows && wintest

// SendInput on a real Windows desktop (the tag wintest, on windows-latest): a click at a point of the screen lands
// there in a test window, typing arrives as the characters typed (beyond the first plane too), keys go as their
// virtual keys, and nothing is typed once another window is in front.
package input

import (
	"context"
	"errors"
	"image"
	"slices"
	"testing"

	"sleutel/client/internal/wintest"
)

func TestSendInputClicksAndTypesIntoATestWindow(t *testing.T) {
	w := wintest.Open(t, "Sleutel test: input", image.Rect(200, 200, 700, 500), 0x00ff8000)
	w.Front(t)
	dev, err := OpenWindows()
	if err != nil {
		t.Fatal(err)
	}
	defer dev.Release()
	at := image.Pt(321, 263)
	if err := dev.Move(at); err != nil {
		t.Fatal(err)
	}
	if p, err := dev.Pointer(); err != nil || p != at {
		t.Errorf("the pointer is at %v (%v), want %v", p, err, at)
	}
	if err := dev.Click(Left, 1, nil); err != nil {
		t.Fatal(err)
	}
	if !wintest.Wait(func() bool { return len(w.Clicks()) == 1 }) || w.Clicks()[0] != at {
		t.Fatalf("the window got clicks at %v, want %v", w.Clicks(), at)
	}
	ctx := context.Background()
	const text = "héllo 😀\tx\n"
	if err := dev.Type(ctx, text, uint32(w.HWND)); err != nil {
		t.Fatal(err)
	}
	want := "héllo 😀\tx\r" // the Return key makes a carriage return, as a person's does
	if !wintest.Wait(func() bool { return w.Text() == want }) {
		t.Errorf("the window got %q, want %q", w.Text(), want)
	}
	keys, _ := Keys("ctrl+a")
	if err := dev.Keys(ctx, keys, 1, uint32(w.HWND)); err != nil {
		t.Fatal(err)
	}
	if !wintest.Wait(func() bool { return slices.Contains(w.Keys(), 0x41) }) {
		t.Errorf("the window got the keys %x", w.Keys())
	}
	// Meant for another window than the one in front: nothing is typed.
	before := w.Text()
	if err := dev.Type(ctx, "no", uint32(w.HWND)+1); !errors.Is(err, ErrFocusMoved) {
		t.Errorf("typing for another window: %v", err)
	}
	if w.Text() != before {
		t.Errorf("typed into the window in front: %q", w.Text())
	}
	// A point on no monitor is no click.
	if err := dev.Move(desk().Max.Add(image.Pt(10, 10))); err == nil {
		t.Error("a point off every monitor")
	}
}
