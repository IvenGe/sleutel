//go:build linux && x11test

// The tests of the client's own windows against what a real X server does while they show (the tag x11test, under
// xvfb-run): a window that comes to the front over the frame, a screen that changes its size, the tables of xgb that
// every connection shares, and an X server that goes away.
package x11

import (
	"context"
	"image"
	"image/color"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/ui"
)

func redIn(img *image.RGBA, r image.Rectangle) int {
	n := 0
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			if c := img.RGBAAt(x, y); c.R > 0xb0 && c.G < 0x50 && c.B < 0x50 {
				n++
			}
		}
	}
	return n
}

func grabAll(t *testing.T) *image.RGBA {
	t.Helper()
	src, err := screen.OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	img, err := src.Grab(src.Bounds())
	if err != nil {
		t.Fatal(err)
	}
	return img
}

func TestTheFrameStaysAboveAWindowThatComesToTheFrontWhileItShows(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 1920, 1080, 24))
	x := testwin.Dial(t)
	x.Backdrop(t, color.RGBA{0x40, 0x60, 0x80, 0xff})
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
	// A notification in the top right corner, mapped after the frame showed.
	x.Window(t, testwin.Spec{Rect: image.Rect(1400, 0, 1920, 120), Color: color.RGBA{0xf0, 0xf0, 0xf0, 0xff}, Instance: "notify", Class: "Notify"})
	time.Sleep(700 * time.Millisecond)
	if n := redIn(grabAll(t), image.Rect(1400, 0, 1920, 40)); n == 0 {
		t.Error("a window that came to the front covers the frame's label and edge")
	}
}

func TestTheFrameAndTheQuestionFollowTheScreensSize(t *testing.T) {
	t.Setenv("DISPLAY", testwin.Server(t, 1920, 1080, 24))
	x := testwin.Dial(t)
	x.Backdrop(t, color.RGBA{0x40, 0x60, 0x80, 0xff})
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	f := d.Frame()
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	f.Hide()
	x.Resize(t, 1024, 768) // a monitor unplugged
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	img := grabAll(t)
	if b := img.Bounds(); b.Dx() != 1024 {
		t.Fatalf("the screen is %v", b)
	}
	for _, p := range []image.Point{{1022, 384}, {512, 766}, {1, 384}, {512, 1}} {
		if n := redIn(img, image.Rectangle{Min: p, Max: p.Add(image.Pt(1, 1))}); n == 0 {
			t.Errorf("no frame at %v of the smaller screen", p)
		}
	}
	f.Hide()
	shown := make(chan Shown, 2)
	d.OnShown = func(s Shown) { shown <- s }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan termsAnswer, 1)
	go func() {
		done <- termsAnswer(d.Ask(ctx, ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic."},
			Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Timeout: 30 * time.Second}))
	}()
	select {
	case s := <-shown:
		for _, b := range s.Buttons {
			if !(image.Rect(b.X, b.Y, b.X+b.W, b.Y+b.H)).In(image.Rect(0, 0, 1024, 768)) {
				t.Errorf("the button %q is at %d, %d (%d×%d), off the screen of 1024×768", b.Label, b.X, b.Y, b.W, b.H)
			}
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the question did not show")
	}
	cancel()
	<-done
}

func TestTheClientsWindowsLeaveTheTablesEveryConnectionSharesAlone(t *testing.T) {
	xvfb(t)
	c, err := xgb.NewConn()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	q, err := xproto.QueryExtension(c, uint16(len("SHAPE")), "SHAPE").Reply()
	if err != nil || !q.Present {
		t.Skip("no SHAPE")
	}
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	f := d.Frame()
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	f.Hide()
	// The reader of every open connection reads xgb.NewEventFuncs at each event: a write meanwhile is a data race.
	if _, ok := xgb.NewEventFuncs[int(q.FirstEvent)]; ok {
		t.Error("the frame wrote SHAPE's event into xgb's table that every connection reads")
	}
}

type termsAnswer = any
