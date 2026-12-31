// The tests of the Mac's screen space (DESIGN device-control §4.4, §6.4): the displays of a Mac in Quartz's global
// points, one space of pixels round them all at the largest backing scale, a pixel of that space as the point Quartz
// clicks, and the space's picture put together from one screencapture of each display. Pure: run on every system.
package screen

import (
	"image"
	"image/color"
	"math"
	"reflect"
	"strings"
	"testing"

	"sleutel/client/internal/fit"
)

// Three displays, as a Mac with a Retina screen and two others may have them: the built-in one is the main display
// (its top left is 0, 0 in Quartz), a 1× display stands left of it and a little higher, and a Retina display stands
// above, reaching past the main one's left edge.
var (
	builtIn = MacDisplay{ID: 1, Bounds: image.Rect(0, 0, 1512, 982), Pixels: image.Pt(3024, 1964), Main: true}
	leftOne = MacDisplay{ID: 2, Bounds: image.Rect(-1920, -98, 0, 982), Pixels: image.Pt(1920, 1080)}
	above   = MacDisplay{ID: 3, Bounds: image.Rect(-200, -1440, 2360, 0), Pixels: image.Pt(5120, 2880)}
)

func TestTheSpaceOfAMacIsEveryDisplayAtTheLargestBackingScale(t *testing.T) {
	for _, c := range []struct {
		name  string
		ds    []MacDisplay
		scale int
		space image.Rectangle
	}{
		{"one 1× display", []MacDisplay{{ID: 9, Bounds: image.Rect(0, 0, 1920, 1080), Pixels: image.Pt(1920, 1080), Main: true}}, 1, image.Rect(0, 0, 1920, 1080)},
		{"one Retina display", []MacDisplay{builtIn}, 2, image.Rect(0, 0, 3024, 1964)},
		{"a 1× display left of a Retina one", []MacDisplay{builtIn, leftOne}, 2, image.Rect(-3840, -196, 3024, 1964)},
		{"three displays, one above", []MacDisplay{builtIn, leftOne, above}, 2, image.Rect(-3840, -2880, 4720, 1964)},
		// A scaled mode (looks like 1680×1050 on a 2880×1800 panel) draws at twice its points: its picture is 3360×2100.
		{"a scaled Retina mode", []MacDisplay{{ID: 4, Bounds: image.Rect(0, 0, 1680, 1050), Pixels: image.Pt(3360, 2100), Main: true}}, 2, image.Rect(0, 0, 3360, 2100)},
		{"no display", nil, 1, image.Rectangle{}},
	} {
		if s := MacScale(c.ds); s != c.scale {
			t.Errorf("%s: scale %d, want %d", c.name, s, c.scale)
		}
		if b := MacBounds(c.ds); b != c.space {
			t.Errorf("%s: space %v, want %v", c.name, b, c.space)
		}
	}
}

func floorDiv(a, b int) int {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}

// Every pixel of the space is the middle of where it shows: inside the very point Quartz names for it, on the display
// that shows it, and the way back gives the same pixel. A pixel between displays is on none.
func TestAPixelOfTheSpaceIsThePointQuartzClicksOnTheDisplayThatShowsIt(t *testing.T) {
	// Small displays of the same shapes, so that every pixel can be tried.
	main := MacDisplay{ID: 1, Bounds: image.Rect(0, 0, 30, 20), Pixels: image.Pt(60, 40), Main: true}
	left := MacDisplay{ID: 2, Bounds: image.Rect(-24, -3, 0, 15), Pixels: image.Pt(24, 18)}
	top := MacDisplay{ID: 3, Bounds: image.Rect(-5, -19, 27, -3), Pixels: image.Pt(64, 32)}
	for _, ds := range [][]MacDisplay{{main}, {main, left}, {main, left, top}, {left, top, main}} {
		s := MacScale(ds)
		space := MacBounds(ds)
		for y := space.Min.Y - 1; y <= space.Max.Y; y++ {
			for x := space.Min.X - 1; x <= space.Max.X; x++ {
				p := image.Pt(x, y)
				pt := image.Pt(floorDiv(x, s), floorDiv(y, s))
				var want *MacDisplay
				for i := range ds {
					if pt.In(ds[i].Bounds) {
						want = &ds[i]
					}
				}
				qx, qy, d, ok := MacQuartz(p, ds)
				if want == nil {
					if ok {
						t.Fatalf("%v: on no display, but Quartz %v, %v on display %d", p, qx, qy, d.ID)
					}
					continue
				}
				if !ok || d.ID != want.ID {
					t.Fatalf("%v: on display %d, got ok=%v display %d", p, want.ID, ok, d.ID)
				}
				if int(math.Floor(qx)) != pt.X || int(math.Floor(qy)) != pt.Y {
					t.Fatalf("%v: Quartz %v, %v is not in the point %v", p, qx, qy, pt)
				}
				// Inside the pixel of the display's own picture too: Quartz puts the pointer at the point times the
				// display's scale, and that is the pixel the space shows there.
				ds2 := want.Pixels.X / want.Bounds.Dx()
				px := int(math.Floor((qx - float64(want.Bounds.Min.X)) * float64(ds2)))
				if wantPx := floorDiv((x - want.Bounds.Min.X*s), s/ds2); s/ds2 >= 1 && px != wantPx {
					t.Fatalf("%v: the display's pixel %d, want %d", p, px, wantPx)
				}
				if back := MacPixel(qx, qy, ds); back != p {
					t.Fatalf("%v: back from Quartz %v, %v gives %v", p, qx, qy, back)
				}
			}
		}
	}
}

// The model's pixel of the last shot is the point Quartz clicks: the shot of the whole space, fitted, maps back through
// fit as on Linux and Windows, then into Quartz, inside the display that shows that pixel; a pixel of the shot that
// shows no display (the space's corner beside a display above) is on none.
func TestTheModelsPixelOfTheLastShotIsThePointQuartzClicks(t *testing.T) {
	for _, c := range []struct {
		ds    []MacDisplay
		pixel image.Point
		on    uint32 // 0: on no display
	}{
		{[]MacDisplay{builtIn, leftOne}, image.Pt(0, 0), 2},
		{[]MacDisplay{builtIn, leftOne}, image.Pt(1455, 457), 1},
		{[]MacDisplay{builtIn, leftOne}, image.Pt(900, 200), 1},
		{[]MacDisplay{builtIn, leftOne}, image.Pt(0, 457), 2},
		{[]MacDisplay{builtIn, leftOne, above}, image.Pt(0, 0), 0},
		{[]MacDisplay{builtIn, leftOne, above}, image.Pt(700, 10), 3},
	} {
		space := MacBounds(c.ds)
		w, h := fit.Size(space.Dx(), space.Dy(), fit.Default)
		shot := fit.Shot{Screen: space, W: w, H: h}
		p, ok := shot.Point(c.pixel.X, c.pixel.Y)
		if !ok {
			t.Fatalf("%v: no point in a shot of %d×%d", c.pixel, w, h)
		}
		qx, qy, d, ok := MacQuartz(p, c.ds)
		if c.on == 0 {
			if ok {
				t.Errorf("%v of the shot: on display %d at %v, %v; no display shows it", c.pixel, d.ID, qx, qy)
			}
			continue
		}
		if !ok || d.ID != c.on {
			t.Errorf("%v of the shot: display %d (ok %v), want %d", c.pixel, d.ID, ok, c.on)
			continue
		}
		if !(image.Pt(int(math.Floor(qx)), int(math.Floor(qy))).In(d.Bounds)) {
			t.Errorf("%v of the shot: Quartz %v, %v is outside its display %v", c.pixel, qx, qy, d.Bounds)
		}
	}
}

func solid(w, h int, c color.RGBA) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, c.A
	}
	return img
}

var (
	red  = color.RGBA{0xe0, 0x10, 0x10, 0xff}
	blue = color.RGBA{0x10, 0x30, 0xe0, 0xff}
	teal = color.RGBA{0x10, 0xa0, 0x90, 0xff}
)

func pixelAt(img *image.RGBA, x, y int) color.RGBA { return img.RGBAAt(x, y) }

// The picture of the space is each display's own screencapture, numbered as screencapture numbers them (-D 1 the
// main display), put where the display is; a 1× display is drawn at twice its size, each of its pixels a square of
// four, and what no display shows is black. Only the displays the part touches are captured.
func TestThePictureOfTheSpaceIsEachDisplaysScreencaptureWhereItIs(t *testing.T) {
	ds := []MacDisplay{builtIn, leftOne, above}
	pics := map[int]*image.RGBA{}
	var asked []int
	capture := func(n int) (*image.RGBA, error) {
		asked = append(asked, n)
		d := MacCaptureOrder(ds)[n-1]
		c := map[uint32]color.RGBA{1: red, 2: blue, 3: teal}[d.ID]
		img := solid(d.Pixels.X, d.Pixels.Y, c)
		if d.ID == 2 { // a mark at the 1× display's pixel 10, 20
			img.SetRGBA(10, 20, color.RGBA{0xff, 0xff, 0xff, 0xff})
		}
		pics[n] = img
		return img, nil
	}
	if o := MacCaptureOrder(ds); o[0].ID != 1 {
		t.Fatalf("screencapture's display 1 is the main one; got %d first", o[0].ID)
	}
	space := MacBounds(ds)
	img, err := MacGrab(space, ds, capture)
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != image.Rect(0, 0, space.Dx(), space.Dy()) {
		t.Fatalf("picture %v for a space of %v", img.Bounds(), space)
	}
	o := space.Min
	for _, c := range []struct {
		p    image.Point // a pixel of the space
		want color.RGBA
	}{
		{image.Pt(0, 0), red}, {image.Pt(3023, 1963), red},
		{image.Pt(-1, 0), blue}, {image.Pt(-3840, -196), blue}, {image.Pt(-3840+20, -196+40), color.RGBA{0xff, 0xff, 0xff, 0xff}},
		{image.Pt(-3840+21, -196+41), color.RGBA{0xff, 0xff, 0xff, 0xff}}, {image.Pt(-3840+22, -196+40), blue},
		{image.Pt(-400, -2880), teal}, {image.Pt(4719, -1), teal},
		{image.Pt(-3840, -2880), color.RGBA{0, 0, 0, 0xff}}, {image.Pt(4719, 0), color.RGBA{0, 0, 0, 0xff}},
	} {
		if got := pixelAt(img, c.p.X-o.X, c.p.Y-o.Y); got != c.want {
			t.Errorf("space pixel %v: %v, want %v", c.p, got, c.want)
		}
	}
	// A part on the main display alone takes only its screencapture.
	asked = nil
	part := image.Rect(100, 100, 400, 300)
	img, err = MacGrab(part, ds, capture)
	if err != nil || !reflect.DeepEqual(asked, []int{1}) || img.Bounds().Dx() != 300 || pixelAt(img, 0, 0) != red {
		t.Fatalf("part %v: asked %v, err %v", part, asked, err)
	}
}

// A screencapture whose picture is not the display's size (the displays changed, or another display was numbered so)
// is refused: its pixels would be put where another display is.
func TestAScreencaptureOfAnotherSizeThanItsDisplayIsRefused(t *testing.T) {
	ds := []MacDisplay{builtIn}
	_, err := MacGrab(MacBounds(ds), ds, func(int) (*image.RGBA, error) { return solid(1512, 982, red), nil })
	if err == nil || !strings.Contains(err.Error(), "not the size") {
		t.Fatalf("%v", err)
	}
}

// screencapture is asked as the design says: no sound (-x), a PNG, one display, into a file of the client's own.
func TestScreencaptureIsAskedForOneDisplayWithoutASoundAsAPNG(t *testing.T) {
	if got, want := ScreencaptureArgs(2, "/private/tmp/x/d2.png"), []string{"-x", "-t", "png", "-D", "2", "/private/tmp/x/d2.png"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("%q", got)
	}
	if ScreencapturePath != "/usr/sbin/screencapture" {
		t.Fatalf("%s", ScreencapturePath)
	}
}
