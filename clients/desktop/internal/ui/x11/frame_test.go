//go:build linux && x11test

// The test of the frame against a real X server (the tag x11test, under xvfb-run): it shows on the screen while
// Sleutel acts, and a screenshot taken meanwhile does not show it.
package x11

import (
	"image"
	"image/color"
	"os"
	"testing"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/screen/testwin"
)

func TestTheFrameIsNotInTheShot(t *testing.T) {
	slate := color.RGBA{0x40, 0x60, 0x80, 0xff}
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	f := d.Frame()
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	defer f.Hide()
	src, err := screen.OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	b := src.Bounds()
	// Points on each strip and on the label.
	points := []image.Point{{1, b.Dy() / 2}, {b.Dx() - 2, b.Dy() / 2}, {b.Dx() / 2, 1}, {b.Dx() / 2, b.Dy() - 2}, {b.Dx() - 8, 10}}
	red := func(c color.RGBA) bool { return c.R > 0xb0 && c.G < 0x50 && c.B < 0x50 }
	grab := func() *image.RGBA {
		img, err := src.Grab(b)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	for _, p := range points {
		if c := grab().RGBAAt(p.X, p.Y); !red(c) {
			t.Fatalf("the frame does not show at %v: %v", p, c)
		}
	}
	shot, err := (&screen.Shooter{Src: src, Hide: f.Hidden}).Take(image.Rectangle{}, screen.Private{PID: os.Getpid()})
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range points {
		if c := shot.RGBAAt(p.X, p.Y); c != slate {
			t.Errorf("the screenshot shows %v at %v, not what is below the frame", c, p)
		}
	}
	// No pixel of the strips is in the screenshot.
	for x := 0; x < b.Dx(); x += 7 {
		for _, y := range []int{0, 3, b.Dy() - 4, b.Dy() - 1} {
			if red(shot.RGBAAt(x, y)) {
				t.Fatalf("red at %d, %d of the screenshot", x, y)
			}
		}
	}
	// The frame is back once the screenshot is taken, and gone when Sleutel no longer acts.
	after := grab()
	for _, p := range points {
		if c := after.RGBAAt(p.X, p.Y); !red(c) {
			t.Errorf("the frame did not come back at %v: %v", p, c)
		}
	}
	f.Hide()
	if c := grab().RGBAAt(1, b.Dy()/2); c != slate {
		t.Errorf("the frame stayed after Hide: %v", c)
	}
	if f.Shown() {
		t.Error("the frame says it is shown")
	}
}
