//go:build windows && wintest

// GDI capture on a real Windows desktop (the tag wintest, on windows-latest): a test window's colour is where the
// window is in the shot, the window is among the screen's windows with its program and process, and a window of the
// client's own process is black in a shot.
package screen

import (
	"image"
	"image/color"
	"os"
	"slices"
	"testing"

	"sleutel/client/internal/wintest"
)

func TestGDICaptureShowsTheTestWindow(t *testing.T) {
	r := image.Rect(300, 300, 500, 450)
	w := wintest.Open(t, "Sleutel test: capture", r, 0x0000c0ff) // gold: 255, 192, 0
	src, err := OpenWindows()
	if err != nil {
		t.Fatal(err)
	}
	if !r.In(src.Bounds()) {
		t.Fatalf("the screen %v does not hold the window %v", src.Bounds(), r)
	}
	gold := color.RGBA{0xff, 0xc0, 0x00, 0xff}
	img, err := src.Grab(r.Inset(-20))
	if err != nil {
		t.Fatal(err)
	}
	if got := img.RGBAAt(20+r.Dx()/2, 20+r.Dy()/2); got != gold {
		t.Errorf("the middle of the window is %v in the shot, want %v", got, gold)
	}
	if got := img.RGBAAt(20+2, 20+2); got != gold {
		t.Errorf("the window's corner is %v in the shot", got)
	}
	ws, err := src.Windows()
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(ws, func(x Window) bool { return x.ID == uint32(w.HWND) })
	if i < 0 {
		t.Fatalf("the test window is not among the windows")
	}
	if x := ws[i]; x.Rect != r || x.PID != os.Getpid() || x.Title != "Sleutel test: capture" || x.App == "" || x.Elevated {
		t.Errorf("the test window: %+v", x)
	}
	if got, _ := At(ws, image.Pt(400, 375)); got.ID != uint32(w.HWND) {
		t.Errorf("a click at 400, 375 goes to %#x", got.ID)
	}
	// Of the client's own process: black in a shot, whatever it shows.
	shot, err := (&Shooter{Src: src}).Take(r, Private{PID: os.Getpid()})
	if err != nil {
		t.Fatal(err)
	}
	if got := shot.RGBAAt(r.Dx()/2, r.Dy()/2); got != (color.RGBA{0, 0, 0, 0xff}) {
		t.Errorf("a window of the client's process is %v in a shot", got)
	}
	if src.Secure() {
		t.Error("the runner's desktop is the person's own")
	}
}
