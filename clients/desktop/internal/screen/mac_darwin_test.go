//go:build darwin && mactest

// The tests of a Mac's screen that need a Mac (run on macos-latest by clients/ci/macos-tests.yml): screencapture of
// every display put together shows a test window where it is and blacks the client's own, the window list names the
// test window with its process and its title, the focus is the window that has the keyboard, and the session's lock is
// read. A runner that does not let the test record the screen skips what needs it, and says so.
package screen_test

import (
	"image"
	"os"
	"testing"

	"sleutel/client/internal/mactest"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui/mac"
)

func TestMain(m *testing.M) { mactest.Main(m) }

func space(t *testing.T) ([]screen.MacDisplay, int, image.Rectangle) {
	t.Helper()
	ds, err := screen.MacDisplays()
	if err != nil {
		t.Fatal(err)
	}
	return ds, screen.MacScale(ds), screen.MacBounds(ds)
}

func TestScreencaptureShowsTheTestWindowAndBlacksTheClientsOwn(t *testing.T) {
	mactest.NeedScreen(t)
	src, err := screen.OpenMac(mac.ScreenPermitted)
	if err != nil {
		t.Fatal(err)
	}
	w := mactest.Open(t, image.Rect(200, 200, 500, 400), 0.1, 0.8, 0.2, "A test window")
	_, s, sp := space(t)
	sh := &screen.Shooter{Src: src}
	img, err := sh.Take(image.Rectangle{}, screen.Private{PID: -1}) // as if the test were another program's
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Dx() != sp.Dx() || img.Bounds().Dy() != sp.Dy() {
		t.Fatalf("a shot of %v for a space of %v", img.Bounds(), sp)
	}
	p := w.Middle().Mul(s).Sub(sp.Min)
	if c := img.RGBAAt(p.X, p.Y); c.G < 150 || c.R > 100 {
		t.Fatalf("the test window's middle is %v in the shot, not its green", c)
	}
	// The same window as the client's own (its process): black.
	img, err = sh.Take(image.Rectangle{}, screen.Private{PID: os.Getpid()})
	if err != nil {
		t.Fatal(err)
	}
	if c := img.RGBAAt(p.X, p.Y); c.R != 0 || c.G != 0 || c.B != 0 {
		t.Fatalf("the client's own window shows as %v, not black", c)
	}
	// A part of it alone: the zoom's capture.
	part := image.Rect(w.Bounds.Min.X*s, w.Bounds.Min.Y*s, w.Bounds.Max.X*s, w.Bounds.Max.Y*s)
	img, err = sh.Take(part, screen.Private{PID: -1})
	if err != nil || img.Bounds().Dx() != part.Dx() {
		t.Fatalf("%v %v", err, img.Bounds())
	}
}

func TestTheWindowsOfTheMacNameTheTestWindowAsTheClientsOwnByItsTitle(t *testing.T) {
	src, err := screen.OpenMac(nil)
	if err != nil {
		t.Fatal(err)
	}
	w := mactest.Open(t, image.Rect(220, 240, 520, 440), 0.9, 0.9, 0.9, "Sleutel client: test")
	_, s, _ := space(t)
	ws, err := src.Windows()
	if err != nil {
		t.Fatal(err)
	}
	win, ok := screen.Find(ws, w.ID)
	if !ok {
		t.Fatalf("the test window %d is not listed: %+v", w.ID, ws)
	}
	if win.PID != os.Getpid() || win.Title != "Sleutel client: test" || !win.Rect.Overlaps(image.Rectangle{Min: w.Bounds.Min.Mul(s), Max: w.Bounds.Max.Mul(s)}) {
		t.Fatalf("%+v", win)
	}
	if !(screen.Private{}).Own(win) {
		t.Fatal("a window titled as the client's own is not the client's own")
	}
	at, _ := screen.At(ws, w.Middle().Mul(s))
	if at.ID != w.ID {
		t.Fatalf("at the window's middle: %+v", at)
	}
}

func TestTheWindowThatHasTheKeyboardIsTheTestWindow(t *testing.T) {
	mactest.NeedInput(t)
	src, err := screen.OpenMac(nil)
	if err != nil {
		t.Fatal(err)
	}
	w := mactest.Open(t, image.Rect(260, 260, 560, 460), 0.9, 0.9, 0.9, "A window with the keyboard")
	w.NeedKeyboard(t)
	id, err := src.Focus()
	if err != nil || id != w.ID {
		t.Fatalf("focus %d %v, want %d", id, err, w.ID)
	}
}

func TestTheLockOfTheRunnersSessionIsRead(t *testing.T) {
	switch st := (screen.MacSession{}).State(); st {
	case screen.LockUnknown:
		t.Skip("this runner's session has no console session to read")
	case screen.Locked:
		t.Fatal("the runner's session reads as locked")
	}
}
