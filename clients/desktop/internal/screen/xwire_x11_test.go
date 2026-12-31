//go:build linux && x11test

// The tests of what the screen's own connection to the X server meets on a real one (the tag x11test, under xvfb-run):
// many changes of the keyboard map, which the server tells every connection of; the keyboard of the root window; a
// screen that changes its size; a window that lets every click through; and a blanked app that moves while Sleutel
// takes the screen.
package screen

import (
	"image"
	"os"
	"testing"
	"time"

	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/screen/testwin"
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

func TestAScreenshotStillComesAfterTheKeyboardMapChanged5100Times(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 640, 480, 24))
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	sh := &Shooter{Src: src}
	take := func() error { _, err := sh.Take(image.Rectangle{}, Private{PID: os.Getpid()}); return err }
	if err, ok := within(5*time.Second, take); !ok || err != nil {
		t.Fatalf("the first screenshot: %v %v", ok, err)
	}
	testwin.Remap(t, 5100)
	if err, ok := within(5*time.Second, take); !ok {
		t.Fatal("after 5,100 changes of the keyboard map the screenshot does not come")
	} else if err != nil {
		t.Fatal(err)
	}
	if _, ok := within(5*time.Second, func() error { _, err := src.Windows(); return err }); !ok {
		t.Fatal("the windows cannot be read")
	}
}

func TestWithTheRootWindowAsTheFocusKeysGoToTheWindowUnderThePointer(t *testing.T) {
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	term := x.Window(t, testwin.Spec{Rect: image.Rect(200, 200, 700, 500), Color: leaf, Instance: "xterm", Class: "XTerm", PID: 9001})
	t.Cleanup(func() {
		xproto.SetInputFocus(x.C, xproto.InputFocusPointerRoot, xproto.Window(xproto.InputFocusPointerRoot), xproto.TimeCurrentTime)
		x.Sync()
	})
	xproto.WarpPointer(x.C, 0, x.Screen.Root, 0, 0, 0, 0, 400, 300)
	// A window manager with no window to focus gives the root window the keyboard (dwm does); keys then go to the
	// window under the pointer.
	if err := xproto.SetInputFocusChecked(x.C, xproto.InputFocusNone, x.Screen.Root, xproto.TimeCurrentTime).Check(); err != nil {
		t.Fatal(err)
	}
	x.Sync()
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	if id, err := src.Focus(); err != nil || id != uint32(term) {
		t.Errorf("the keyboard goes to %d (%v), want the terminal under the pointer, %d", id, err, term)
	}
}

func TestTheScreenSizeIsReadAnewWhenAMonitorChangesIt(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 1920, 1080, 24))
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	x := testwin.Dial(t)
	sh := &Shooter{Src: src}
	for _, size := range []image.Point{{1280, 720}, {1920, 1080}, {1024, 768}} {
		x.Resize(t, size.X, size.Y)
		if b := src.Bounds(); b != image.Rect(0, 0, size.X, size.Y) {
			t.Errorf("a screen of %v: the client says %v", size, b)
		}
		img, err := sh.Take(image.Rectangle{}, Private{PID: os.Getpid()})
		if err != nil {
			t.Errorf("a screen of %v: %v", size, err)
			continue
		}
		if img.Bounds().Size() != size {
			t.Errorf("a screen of %v: the screenshot is of %v", size, img.Bounds())
		}
	}
}

func TestAWindowThatLetsClicksThroughIsNotWhereAClickGoes(t *testing.T) {
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	vault := x.Window(t, testwin.Spec{Rect: image.Rect(300, 200, 700, 500), Color: brick, Instance: "1password", Class: "1Password", PID: 9002})
	// An overlay over it that shows and takes no click (conky, a notification bubble, a dimmer).
	over := x.Window(t, testwin.Spec{Rect: image.Rect(250, 150, 750, 550), Color: leaf, Instance: "conky", Class: "Conky", PID: 9003})
	x.ClickThrough(t, over)
	plain := x.Window(t, testwin.Spec{Rect: image.Rect(900, 200, 1100, 400), Color: gold, Instance: "testapp", Class: "TestApp", PID: 9004})
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	ws, err := src.Windows()
	if err != nil {
		t.Fatal(err)
	}
	if w, ok := At(ws, image.Pt(500, 350)); !ok || w.ID != uint32(vault) {
		t.Errorf("a click at 500, 350 goes to %+v, want the window below the overlay, %d", w, vault)
	}
	if w, ok := At(ws, image.Pt(1000, 300)); !ok || w.ID != uint32(plain) {
		t.Errorf("a click at 1000, 300 goes to %+v, want %d", w, plain)
	}
	// What shows is still blanked by where the window is.
	if d := (Private{Blanked: []string{"1Password"}}).Dark(ws); len(d) != 1 || d[0].Rect != image.Rect(300, 200, 700, 500) {
		t.Errorf("dark: %+v", d)
	}
}

func TestABlankedAppMovedWhileTheShotIsTakenNeverShows(t *testing.T) {
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	vault := x.Window(t, testwin.Spec{Rect: image.Rect(200, 300, 600, 600), Color: brick, Instance: "1password", Class: "1Password", PID: 9005})
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	// It jumps about while the screen is read in strips (a drag, a window that places itself again).
	mover := testwin.Dial(t)
	stop := make(chan struct{})
	moved := make(chan struct{})
	go func() {
		defer close(moved)
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			xproto.ConfigureWindow(mover.C, vault, xproto.ConfigWindowX|xproto.ConfigWindowY, []uint32{uint32(100 + (i*97)%1400), uint32(100 + (i*61)%600)})
			mover.Sync()
			time.Sleep(2 * time.Millisecond)
		}
	}()
	defer func() { close(stop); <-moved }()
	sh := &Shooter{Src: src}
	p := Private{Blanked: []string{"1Password"}, PID: os.Getpid()}
	leaks := 0
	for n := 0; n < 30; n++ {
		img, err := sh.Take(image.Rectangle{}, p)
		if err != nil {
			t.Fatal(err)
		}
		seen := 0
		for y := img.Bounds().Min.Y; y < img.Bounds().Max.Y; y += 4 {
			for x := img.Bounds().Min.X; x < img.Bounds().Max.X; x += 4 {
				if near(img.RGBAAt(x, y), brick, 6) {
					seen++
				}
			}
		}
		if seen > 0 {
			leaks++
		}
	}
	if leaks > 0 {
		t.Errorf("the blanked app showed in %d of 30 screenshots", leaks)
	}
}
