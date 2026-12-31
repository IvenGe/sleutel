//go:build linux && x11test

// The tests of screenshots on a real X server (xvfb-run -a -s '-screen 0 1920x1080x24' go test -tags x11test): test
// windows the test draws itself through xgb, taken as Sleutel takes them, fitted as the model gets them.
package screen

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"testing"
	"time"

	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/screen/testwin"
	"sleutel/client/internal/ui"
	uix11 "sleutel/client/internal/ui/x11"
)

var (
	slate = color.RGBA{0x40, 0x60, 0x80, 0xff}
	brick = color.RGBA{0xd0, 0x30, 0x20, 0xff}
	leaf  = color.RGBA{0x20, 0xa0, 0x40, 0xff}
	gold  = color.RGBA{0xf0, 0xc0, 0x20, 0xff}
	black = color.RGBA{0, 0, 0, 0xff}
)

// TestMain runs these tests on an X server of their own, of the size of the step's (1920×1080, 24 bits): they draw over
// the whole screen, and go test runs the tests of internal/ui/x11 at the same time on the X server of xvfb-run.
func TestMain(m *testing.M) {
	d, stop, err := testwin.Start(1920, 1080, 24)
	if err != nil {
		fmt.Fprintln(os.Stderr, "no X server of their own for the screen's tests:", err)
		os.Exit(1)
	}
	os.Setenv("DISPLAY", d)
	os.Setenv("XAUTHORITY", "/dev/null")
	code := m.Run()
	stop()
	os.Exit(code)
}

// shoot takes a screenshot as the client does and makes the picture the model gets; it gives the picture decoded and
// how it maps to the screen.
func shoot(t *testing.T, r image.Rectangle, p Private) (fit.Picture, image.Image, fit.Shot) {
	t.Helper()
	src, err := OpenX11()
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	if r.Empty() {
		r = src.Bounds()
	}
	img, err := (&Shooter{Src: src}).Take(r, p)
	if err != nil {
		t.Fatal(err)
	}
	pic, err := fit.Make(img, fit.Default, "")
	if err != nil {
		t.Fatal(err)
	}
	var dec image.Image
	if pic.Type == "image/png" {
		dec, err = png.Decode(bytes.NewReader(pic.Data))
	} else {
		dec, err = jpeg.Decode(bytes.NewReader(pic.Data))
	}
	if err != nil {
		t.Fatal(err)
	}
	return pic, dec, fit.Shot{Screen: r, W: pic.W, H: pic.H}
}

// at is the colour of the picture where a point of the screen is.
func at(img image.Image, s fit.Shot, x, y int) color.RGBA {
	px := (x - s.Screen.Min.X) * s.W / s.Screen.Dx()
	py := (y - s.Screen.Min.Y) * s.H / s.Screen.Dy()
	r, g, b, _ := img.At(px, py).RGBA()
	return color.RGBA{uint8(r >> 8), uint8(g >> 8), uint8(b >> 8), 0xff}
}

func want(t *testing.T, img image.Image, s fit.Shot, x, y int, c color.RGBA, what string) {
	t.Helper()
	if got := at(img, s, x, y); !near(got, c, 6) {
		t.Errorf("%s at %d, %d of the screen: %v, want %v", what, x, y, got, c)
	}
}

func TestAScreenshotShowsTheTestWindowsColoursWhereTheyAreFittedTo1456Px(t *testing.T) {
	x := testwin.Dial(t)
	b := x.Bounds()
	x.Backdrop(t, slate)
	x.Window(t, testwin.Spec{Rect: image.Rect(200, 100, 600, 400), Color: brick, Instance: "testapp", Class: "TestApp", PID: 9999})
	far := image.Rect(b.Max.X-500, b.Max.Y-300, b.Max.X-200, b.Max.Y-100)
	x.Window(t, testwin.Spec{Rect: far, Color: leaf, Instance: "other", Class: "Other", PID: 9998})
	pic, img, s := shoot(t, image.Rectangle{}, Private{PID: os.Getpid()})
	ew, eh := fit.Size(b.Dx(), b.Dy(), fit.Default)
	if pic.W != ew || pic.H != eh {
		t.Fatalf("%d×%d, want %d×%d", pic.W, pic.H, ew, eh)
	}
	if b.Dx() >= 1456 && pic.W != 1456 {
		t.Errorf("a screen %d wide fits to 1456, not %d", b.Dx(), pic.W)
	}
	if fit.Tokens(pic.W, pic.H) > 1568 || pic.Type != "image/png" {
		t.Errorf("%d tokens, %s", fit.Tokens(pic.W, pic.H), pic.Type)
	}
	want(t, img, s, 400, 250, brick, "the middle of the first window")
	want(t, img, s, 210, 110, brick, "inside its top left corner")
	want(t, img, s, 190, 250, slate, "left of it")
	want(t, img, s, 610, 250, slate, "right of it")
	want(t, img, s, 400, 90, slate, "above it")
	want(t, img, s, far.Min.X+150, far.Min.Y+100, leaf, "the middle of the second window")
	want(t, img, s, far.Min.X-10, far.Min.Y+100, slate, "left of the second")
	want(t, img, s, 1000, 700, slate, "the backdrop")
}

func TestABlankedAppsWindowIsBlackInTheShotAndInAZoom(t *testing.T) {
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	vault := image.Rect(300, 200, 700, 500)
	x.Window(t, testwin.Spec{Rect: vault, Color: gold, Instance: "1password", Class: "1Password", Title: "1Password — Personal", PID: 777})
	menu := image.Rect(720, 200, 820, 260) // a menu of that app, which names no app of its own
	x.Window(t, testwin.Spec{Rect: menu, Color: gold, PID: 777})
	next := image.Rect(800, 520, 1000, 700)
	x.Window(t, testwin.Spec{Rect: next, Color: leaf, Instance: "notes", Class: "Notes", PID: 778})

	// Not blanked: the app shows as it is.
	_, img, s := shoot(t, image.Rectangle{}, Private{PID: os.Getpid()})
	want(t, img, s, 500, 350, gold, "the app before it is blanked")

	blanked := Private{Blanked: []string{"1Password"}, PID: os.Getpid()}
	_, img, s = shoot(t, image.Rectangle{}, blanked)
	want(t, img, s, 500, 350, black, "the blanked app")
	want(t, img, s, 310, 210, black, "its corner")
	want(t, img, s, 770, 230, black, "its menu")
	want(t, img, s, 900, 610, leaf, "the window next to it")
	want(t, img, s, 290, 350, slate, "the backdrop left of it")

	// A zoom: a fresh capture of the part, blanked, then fitted. The part holds the app and the backdrop around it.
	region, ok := s.Region(at2(s, 250, 150), at2y(s, 250, 150), at2(s, 760, 560), at2y(s, 760, 560))
	if !ok {
		t.Fatal("no region")
	}
	_, zimg, zs := shoot(t, region, blanked)
	want(t, zimg, zs, 500, 350, black, "the blanked app in the zoom")
	want(t, zimg, zs, 270, 350, slate, "the backdrop in the zoom")
	if zs.W <= 500 {
		t.Errorf("the zoom is %d×%d: a part is shown larger than in the shot", zs.W, zs.H)
	}
}

// at2 and at2y give the pixel of the shot of a point of the screen, as the model would name it.
func at2(s fit.Shot, x, _ int) int  { return (x - s.Screen.Min.X) * s.W / s.Screen.Dx() }
func at2y(s fit.Shot, _, y int) int { return (y - s.Screen.Min.Y) * s.H / s.Screen.Dy() }

func TestTheClientsOwnQuestionWindowIsBlackInTheShot(t *testing.T) {
	x := testwin.Dial(t)
	x.Backdrop(t, slate)
	d, err := uix11.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	shown := make(chan uix11.Shown, 4)
	d.OnShown = func(s uix11.Shown) { shown <- s }
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() {
		d.Ask(ctx, ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic."},
			Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Timeout: 30 * time.Second})
		close(done)
	}()
	var sh uix11.Shown
	select {
	case sh = <-shown:
	case <-time.After(10 * time.Second):
		t.Fatal("the question window did not show")
	}
	g, err := xproto.GetGeometry(x.C, xproto.Drawable(sh.Window)).Reply()
	if err != nil {
		t.Fatal(err)
	}
	win := image.Rect(int(g.X), int(g.Y), int(g.X)+int(g.Width), int(g.Y)+int(g.Height))
	// The browser's window of the Terms page, and another window of the same browser.
	terms := image.Rect(40, 40, 240, 200)
	x.Window(t, testwin.Spec{Rect: terms, Color: leaf, Instance: "Navigator", Class: "firefox", Title: TermsTitle + " — Mozilla Firefox", PID: 4321})
	page := image.Rect(40, 700, 240, 900)
	x.Window(t, testwin.Spec{Rect: page, Color: leaf, Instance: "Navigator", Class: "firefox", Title: "Plan the trip — Mozilla Firefox", PID: 4321})

	_, img, s := shoot(t, image.Rectangle{}, Private{PID: os.Getpid()})
	want(t, img, s, win.Min.X+win.Dx()/2, win.Min.Y+win.Dy()/2, black, "the middle of the client's question")
	want(t, img, s, win.Min.X+20, win.Min.Y+20, black, "its title")
	if len(sh.Buttons) > 0 {
		b := sh.Buttons[0]
		want(t, img, s, b.X+b.W/2, b.Y+b.H/2, black, "its Allow once button")
	}
	want(t, img, s, win.Min.X-10, win.Min.Y+win.Dy()/2, slate, "left of it")
	want(t, img, s, 140, 120, black, "the Terms page in the browser")
	want(t, img, s, 140, 800, leaf, "another page of the browser")
	cancel()
	<-done
}

func TestScreensOf16And30BitsAreReadInTheirColours(t *testing.T) {
	for _, depth := range []int{16, 30} {
		t.Run(map[int]string{16: "16 bits", 30: "30 bits"}[depth], func(t *testing.T) {
			t.Setenv("DISPLAY", testwin.Server(t, 640, 480, depth))
			t.Setenv("XAUTHORITY", "/dev/null")
			x := testwin.Dial(t)
			if int(x.Screen.RootDepth) != depth {
				t.Fatalf("the server is %d bits deep", x.Screen.RootDepth)
			}
			x.Backdrop(t, slate)
			x.Window(t, testwin.Spec{Rect: image.Rect(100, 100, 300, 250), Color: brick, Instance: "testapp", Class: "TestApp", PID: 9999})
			_, img, s := shoot(t, image.Rectangle{}, Private{PID: os.Getpid()})
			tol := uint8(0)
			if depth == 16 {
				tol = 8 // five and six bits a colour
			}
			for _, c := range []struct {
				x, y int
				c    color.RGBA
			}{{200, 175, brick}, {50, 50, slate}, {400, 400, slate}} {
				if got := at(img, s, c.x, c.y); !near(got, c.c, tol+2) {
					t.Errorf("at %d, %d: %v, want %v", c.x, c.y, got, c.c)
				}
			}
		})
	}
}
