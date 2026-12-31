// The tests of what a screenshot paints black and of reading every pixel format, without an X server: a pretend
// screen stands in for one (x11_test.go, under xvfb-run with the tag x11test, uses a real one).
package screen

import (
	"errors"
	"image"
	"image/color"
	"strings"
	"testing"
)

func TestEveryPixelFormatIsReadInItsColours(t *testing.T) {
	// One pixel of #d03020 in each format, and a second of white, as the X server would send them.
	cases := []struct {
		name string
		f    Format
		data []byte
		want [2]color.RGBA
		tol  uint8
	}{
		{"32 bits, depth 24, LSB first", Format{Bits: 32, Pad: 32, Red: 0xff0000, Green: 0xff00, Blue: 0xff},
			[]byte{0x20, 0x30, 0xd0, 0x00, 0xff, 0xff, 0xff, 0x00}, [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 0},
		{"32 bits, depth 32 with alpha", Format{Bits: 32, Pad: 32, Red: 0xff0000, Green: 0xff00, Blue: 0xff},
			[]byte{0x20, 0x30, 0xd0, 0x80, 0xff, 0xff, 0xff, 0xff}, [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 0},
		{"32 bits, MSB first", Format{Bits: 32, Pad: 32, MSB: true, Red: 0xff0000, Green: 0xff00, Blue: 0xff},
			[]byte{0x00, 0xd0, 0x30, 0x20, 0x00, 0xff, 0xff, 0xff}, [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 0},
		{"24 bits packed", Format{Bits: 24, Pad: 32, Red: 0xff0000, Green: 0xff00, Blue: 0xff},
			[]byte{0x20, 0x30, 0xd0, 0xff, 0xff, 0xff, 0, 0}, [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 0},
		// 16 bits, 5-6-5: #d03020 is 11010 001100 00100 = 0xd184
		{"16 bits, depth 16", Format{Bits: 16, Pad: 32, Red: 0xf800, Green: 0x07e0, Blue: 0x001f},
			[]byte{0x84, 0xd1, 0xff, 0xff}, [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 8},
		// 30 bits, 10-10-10: #d03020 as 0x340 0x0c0 0x080
		{"32 bits, depth 30", Format{Bits: 32, Pad: 32, Red: 0x3ff00000, Green: 0xffc00, Blue: 0x3ff},
			le32(0x340<<20|0x0c0<<10|0x080, 0x3fffffff), [2]color.RGBA{{0xd0, 0x30, 0x20, 0xff}, {0xff, 0xff, 0xff, 0xff}}, 0},
	}
	for _, c := range cases {
		img := image.NewRGBA(image.Rect(0, 0, 2, 1))
		if err := c.f.Convert(c.data, 2, 1, img, 0); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		for i, want := range c.want {
			if got := img.RGBAAt(i, 0); !near(got, want, c.tol) {
				t.Errorf("%s, pixel %d: %v, want %v", c.name, i, got, want)
			}
		}
	}
	// A screen of colour-map entries (8 bits) is no format the client reads.
	if (Format{Bits: 8, Pad: 32, Red: 0xe0, Green: 0x1c, Blue: 0x03}).Convert([]byte{1, 2, 3, 4}, 2, 1, image.NewRGBA(image.Rect(0, 0, 2, 1)), 0) == nil {
		t.Error("8 bits a pixel was read")
	}
	// Fewer bytes than the lines need is an error, not a picture of what memory held.
	if (Format{Bits: 32, Pad: 32, Red: 0xff0000, Green: 0xff00, Blue: 0xff}).Convert(make([]byte, 7), 2, 1, image.NewRGBA(image.Rect(0, 0, 2, 1)), 0) == nil {
		t.Error("a short line was read")
	}
}

func le32(vs ...uint32) []byte {
	var out []byte
	for _, v := range vs {
		out = append(out, byte(v), byte(v>>8), byte(v>>16), byte(v>>24))
	}
	return out
}

func near(a, b color.RGBA, tol uint8) bool {
	d := func(x, y uint8) uint8 {
		if x > y {
			return x - y
		}
		return y - x
	}
	return d(a.R, b.R) <= tol && d(a.G, b.G) <= tol && d(a.B, b.B) <= tol
}

func TestWhatIsDark(t *testing.T) {
	p := Private{Blanked: []string{"1Password", " KeePassXC "}, PID: 4242}
	ws := []Window{
		{ID: 1, Instance: "1password", Class: "1Password", PID: 100}, // a blanked app, by its class in another case
		{ID: 2, PID: 100}, // a menu of that app, with no WM_CLASS of its own
		{ID: 3, Instance: "keepassxc", Class: "KeePassXC", PID: 101}, // the other one, by its instance
		{ID: 4, Instance: "firefox", Class: "firefox", Title: "Plan the trip — Mozilla Firefox", PID: 102},
		{ID: 5, Instance: "firefox", Class: "firefox", Title: TermsTitle + " — Mozilla Firefox", PID: 102}, // the Terms page
		{ID: 6, Instance: OwnClass, Class: "Sleutel client", PID: 4242},                                    // the client's question
		{ID: 7, Instance: "frame", PID: 4242},                                                              // any other window of the client's process
		{ID: 8, Instance: "xterm", Class: "XTerm", PID: 103},
	}
	var got []uint32
	for _, w := range p.Dark(ws) {
		got = append(got, w.ID)
	}
	// The Terms page darkens its own window only: the other windows of the browser are not the client's.
	if want := []uint32{1, 2, 3, 5, 6, 7}; !equal(got, want) {
		t.Errorf("dark %v, want %v", got, want)
	}
	if app, ok := p.App(ws[0]); !ok || app != "1Password" {
		t.Errorf("%q %v", app, ok)
	}
	if _, ok := (Private{}).App(Window{Class: ""}); ok {
		t.Error("an empty name blanks every window without a class")
	}
}

func equal(a, b []uint32) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// A pretend screen: grey, with the windows the test gives; it writes down what was done in order.
type pretend struct {
	size    image.Rectangle
	before  []Window
	after   []Window
	reads   int
	fail    error
	did     *[]string
	pattern color.RGBA
}

func (p *pretend) Bounds() image.Rectangle { return p.size }
func (p *pretend) Windows() ([]Window, error) {
	*p.did = append(*p.did, "windows")
	if p.fail != nil {
		return nil, p.fail
	}
	p.reads++
	if p.reads == 1 {
		return p.before, nil
	}
	return p.after, nil
}
func (p *pretend) Grab(r image.Rectangle) (*image.RGBA, error) {
	*p.did = append(*p.did, "grab")
	img := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = p.pattern.R, p.pattern.G, p.pattern.B, 0xff
	}
	return img, nil
}

func TestTakeHidesTheFrameOnlyForTheCaptureAndBlanksWhatOpenedMeanwhile(t *testing.T) {
	var did []string
	src := &pretend{size: image.Rect(0, 0, 400, 300), did: &did, pattern: color.RGBA{0x80, 0x80, 0x80, 0xff},
		before: []Window{{ID: 1, Rect: image.Rect(10, 10, 60, 60), Class: "1Password"}},
		after:  []Window{{ID: 2, Rect: image.Rect(200, 100, 260, 160), Instance: OwnClass}}} // a question that opened while it was taken
	s := &Shooter{Src: src, Hide: func() func() { did = append(did, "hide"); return func() { did = append(did, "show") } }}
	img, err := s.Take(image.Rectangle{}, Private{Blanked: []string{"1Password"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(did, ","); got != "hide,windows,grab,windows,show" {
		t.Errorf("order %s", got)
	}
	for _, c := range []struct {
		x, y int
		dark bool
	}{{30, 30, true}, {230, 130, true}, {100, 30, false}, {300, 250, false}} {
		if got := img.RGBAAt(c.x, c.y).R == 0; got != c.dark {
			t.Errorf("%d, %d: dark %v, want %v", c.x, c.y, got, c.dark)
		}
	}
	// A part of the screen (a zoom): the windows are where they are on the screen, the picture starts at the part.
	did = nil
	src.reads = 0
	img, err = s.Take(image.Rect(0, 0, 100, 100), Private{Blanked: []string{"1Password"}})
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != image.Rect(0, 0, 100, 100) || img.RGBAAt(30, 30).R != 0 || img.RGBAAt(80, 80).R == 0 {
		t.Errorf("%v %v %v", img.Bounds(), img.RGBAAt(30, 30), img.RGBAAt(80, 80))
	}
	did = nil
	src.reads = 0
	img, err = s.Take(image.Rect(5, 5, 50, 50), Private{Blanked: []string{"1Password"}})
	if err != nil || img.RGBAAt(5, 5).R != 0 || img.RGBAAt(4, 4).R == 0 { // the window starts at 10, 10 of the screen: 5, 5 of the part
		t.Errorf("an offset part: %v %v %v", err, img.RGBAAt(5, 5), img.RGBAAt(4, 4))
	}
}

func TestNoScreenshotWhenTheWindowsCannotBeRead(t *testing.T) {
	var did []string
	src := &pretend{size: image.Rect(0, 0, 400, 300), did: &did, fail: errors.New("no")}
	img, err := (&Shooter{Src: src}).Take(image.Rectangle{}, Private{Blanked: []string{"1Password"}})
	if !errors.Is(err, ErrNoWindows) || img != nil {
		t.Fatalf("%v %v", err, img)
	}
	for _, d := range did {
		if d == "grab" {
			t.Error("the screen was read although nothing could be blanked")
		}
	}
	if _, err := (&Shooter{Src: &pretend{size: image.Rect(0, 0, 400, 300), did: &did}}).Take(image.Rect(500, 500, 600, 600), Private{}); err == nil {
		t.Error("a part outside the screen was taken")
	}
}
