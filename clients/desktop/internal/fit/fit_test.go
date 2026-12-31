// The tests of fitting a screenshot to what the model takes, of its file and its byte budget, and of mapping the
// coordinates of a shot back to the screen (DESIGN device-control §4.4).
package fit

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"math/rand"
	"runtime"
	"testing"

	"golang.org/x/image/draw"
)

func TestSizeFitsTheEdgeAndTheTokens(t *testing.T) {
	for _, c := range []struct{ w, h, ew, eh int }{
		{1920, 1080, 1456, 819}, // the common screen: the long side to 1456, 52 × 30 = 1560 tokens
		{2560, 1440, 1456, 819},
		{3840, 2160, 1456, 819},
		{1080, 1920, 819, 1456}, // standing
		{1280, 800, 1280, 800},  // fits as it is: 46 × 29 = 1334 tokens; never made larger
		{100, 50, 100, 50},
		{5120, 1440, 1456, 410}, // wide: the edge decides
	} {
		w, h := Size(c.w, c.h, Default)
		if w != c.ew || h != c.eh {
			t.Errorf("%d×%d: %d×%d, want %d×%d", c.w, c.h, w, h, c.ew, c.eh)
		}
	}
}

// For every screen size, the fitted picture keeps the screen's shape, stays within both limits, and is the largest that
// does: one pixel wider would break one of them.
func TestSizeIsTheLargestWithinBothLimits(t *testing.T) {
	sizes := [][2]int{{1920, 1200}, {1366, 768}, {1440, 900}, {2880, 1800}, {3440, 1440}, {1600, 1200}, {2048, 1536}, {800, 600}, {1024, 1366}}
	for _, s := range sizes {
		w, h := Size(s[0], s[1], Default)
		if w > 1456 || h > 1456 || Tokens(w, h) > 1568 {
			t.Errorf("%v: %d×%d breaks a limit (%d tokens)", s, w, h, Tokens(w, h))
		}
		if d := float64(w)/float64(h) - float64(s[0])/float64(s[1]); d > 0.01 || d < -0.01 {
			t.Errorf("%v: %d×%d does not keep the shape", s, w, h)
		}
		if w < s[0] {
			nw := w + 1
			nh := int(float64(s[1])*float64(nw)/float64(s[0]) + 0.5)
			if nw <= 1456 && nh <= 1456 && Tokens(nw, nh) <= 1568 {
				t.Errorf("%v: %d×%d is not the largest: %d×%d fits too", s, w, h, nw, nh)
			}
		}
	}
	if w, h := Size(1920, 1200, Default); w != 1389 || h != 868 {
		t.Errorf("1920×1200: %d×%d, want 1389×868 (50 × 31 = 1550 tokens)", w, h)
	}
}

func TestAFitFromTheJobIsTakenWithinItsBounds(t *testing.T) {
	if f := (Fit{Edge: 800, Tokens: 1568}).Sane(); f != (Fit{800, 1568}) {
		t.Errorf("%+v", f)
	}
	if w, h := Size(1920, 1080, Fit{Edge: 800, Tokens: 1568}); w != 800 || h != 450 {
		t.Errorf("%d×%d", w, h)
	}
	for _, f := range []Fit{{}, {Edge: -5, Tokens: -1}, {Edge: 100000, Tokens: 100000}, {Edge: 10, Tokens: 3}} {
		if got := f.Sane(); got != Default {
			t.Errorf("%+v: %+v, want the default", f, got)
		}
	}
}

func flat(w, h int, c color.RGBA) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, 0xff
	}
	return img
}

func noise(w, h int, seed int64) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	r := rand.New(rand.NewSource(seed))
	r.Read(img.Pix)
	for i := 3; i < len(img.Pix); i += 4 {
		img.Pix[i] = 0xff
	}
	return img
}

func decode(t *testing.T, p Picture) image.Image {
	t.Helper()
	var img image.Image
	var err error
	switch p.Type {
	case "image/png":
		img, err = png.Decode(bytes.NewReader(p.Data))
	case "image/jpeg":
		img, err = jpeg.Decode(bytes.NewReader(p.Data))
	default:
		t.Fatalf("type %q", p.Type)
	}
	if err != nil {
		t.Fatal(err)
	}
	if b := img.Bounds(); b.Dx() != p.W || b.Dy() != p.H {
		t.Fatalf("the picture is %v, the answer says %d×%d", b, p.W, p.H)
	}
	return img
}

func TestMakeFitsAndPicksTheSmallerFileWhenTheJobNamesNone(t *testing.T) {
	// Flat colours, as a desktop of windows mostly is: a PNG is smaller than a JPEG, and exact.
	p, err := Make(flat(1920, 1080, color.RGBA{0x20, 0x60, 0xa0, 0xff}), Default, "")
	if err != nil {
		t.Fatal(err)
	}
	if p.Type != "image/png" || p.W != 1456 || p.H != 819 {
		t.Fatalf("%s %d×%d", p.Type, p.W, p.H)
	}
	if r, g, b, _ := decode(t, p).At(700, 400).RGBA(); r>>8 != 0x20 || g>>8 != 0x60 || b>>8 != 0xa0 {
		t.Errorf("colour %x %x %x", r>>8, g>>8, b>>8)
	}
	// A photo-like picture: the JPEG is smaller.
	p, err = Make(noise(1280, 800, 1), Default, "")
	if err != nil {
		t.Fatal(err)
	}
	if p.Type != "image/jpeg" || p.W != 1280 || p.H != 800 {
		t.Fatalf("%s %d×%d", p.Type, p.W, p.H)
	}
	decode(t, p)
}

func TestMakeGivesTheFormatTheJobAsks(t *testing.T) {
	img := flat(640, 480, color.RGBA{0xff, 0xff, 0xff, 0xff})
	for _, c := range []struct{ format, want string }{{"jpeg", "image/jpeg"}, {"png", "image/png"}} {
		p, err := Make(img, Default, c.format)
		if err != nil {
			t.Fatal(err)
		}
		if p.Type != c.want {
			t.Errorf("%s: %s", c.format, p.Type)
		}
		decode(t, p)
	}
}

// The protocol carries at most 4 MB of base64 for a picture. Noise as large as a fitted screenshot is about 4.8 MB as a
// PNG: asked as a PNG it comes as a JPEG within the budget, whose type says so.
func TestMakeStaysWithinTheByteBudget(t *testing.T) {
	img := noise(1456, 819, 2)
	var raw bytes.Buffer
	png.Encode(&raw, img)
	if base64.StdEncoding.EncodedLen(raw.Len()) <= MaxData {
		t.Fatalf("the test's picture is too small to test the budget: %d", raw.Len())
	}
	p, err := Make(img, Default, "png")
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Base64()) > MaxData || p.Type != "image/jpeg" {
		t.Fatalf("%s, %d characters of base64", p.Type, len(p.Base64()))
	}
	decode(t, p)
	// With a budget a JPEG cannot meet at full size, the picture is made smaller until it fits.
	p, err = make_(img, Default, "jpeg", 200_000)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Base64()) > 200_000 || p.W >= 1456 {
		t.Fatalf("%s %d×%d, %d characters", p.Type, p.W, p.H, len(p.Base64()))
	}
	decode(t, p)
}

func TestKBAndTheLogsWords(t *testing.T) {
	p := Picture{Type: "image/jpeg", Data: make([]byte, 212_345), W: 1456, H: 819}
	if p.KB() != 212 || p.Words() != "1456×819, 212 KB" {
		t.Errorf("%d %q", p.KB(), p.Words())
	}
	if (Picture{Data: make([]byte, 10)}).KB() != 1 {
		t.Error("a picture of a few bytes is 1 KB, not 0")
	}
}

func TestAShotMapsItsPixelsToTheScreen(t *testing.T) {
	s := Shot{Screen: image.Rect(0, 0, 1920, 1080), W: 1456, H: 819}
	for _, c := range []struct{ x, y, sx, sy int }{{0, 0, 0, 0}, {1455, 818, 1919, 1079}, {728, 409, 960, 539}, {412, 300, 543, 396}} {
		p, ok := s.Point(c.x, c.y)
		if !ok || p != (image.Point{c.sx, c.sy}) {
			t.Errorf("%d, %d: %v %v, want %d, %d", c.x, c.y, p, ok, c.sx, c.sy)
		}
	}
	for _, c := range [][2]int{{1456, 0}, {0, 819}, {-1, 5}, {5, -1}} {
		if _, ok := s.Point(c[0], c[1]); ok {
			t.Errorf("%v is outside the shot", c)
		}
	}
	// A screen that does not start at 0, 0 (a display of several): the origin is added.
	o := Shot{Screen: image.Rect(1920, 0, 3840, 1080), W: 1456, H: 819}
	if p, _ := o.Point(0, 0); p != (image.Point{1920, 0}) {
		t.Errorf("%v", p)
	}
	r, ok := s.Region(0, 0, 1456, 819)
	if !ok || r != image.Rect(0, 0, 1920, 1080) {
		t.Errorf("%v %v", r, ok)
	}
	r, ok = s.Region(364, 205, 728, 410)
	if !ok || r != image.Rect(480, 270, 960, 541) {
		t.Errorf("%v %v", r, ok)
	}
	for _, c := range [][4]int{{10, 10, 10, 20}, {0, 0, 1457, 10}, {-1, 0, 5, 5}, {20, 10, 10, 20}} {
		if _, ok := s.Region(c[0], c[1], c[2], c[3]); ok {
			t.Errorf("%v is no region of the shot", c)
		}
	}
}

func TestScaleKeepsColoursWhereTheyAre(t *testing.T) {
	img := flat(1920, 1080, color.RGBA{0, 0, 0, 0xff})
	for y := 100; y < 400; y++ {
		for x := 200; x < 600; x++ {
			img.SetRGBA(x, y, color.RGBA{0xd0, 0x30, 0x20, 0xff})
		}
	}
	out := Scale(img, 1456, 819)
	if out.Bounds() != image.Rect(0, 0, 1456, 819) {
		t.Fatal(out.Bounds())
	}
	if c := out.RGBAAt(303, 189); c.R != 0xd0 || c.G != 0x30 || c.B != 0x20 { // the middle of the window: 400 × 0.758, 250 × 0.758
		t.Errorf("%v", c)
	}
	if c := out.RGBAAt(140, 189); c.R != 0 { // left of it
		t.Errorf("%v", c)
	}
	if Scale(img, 1920, 1080) != img {
		t.Error("a picture of the right size is not drawn again")
	}
}

func TestAPointOfTheScreenIsThePixelOfTheShotThatShowsIt(t *testing.T) {
	s := Shot{Screen: image.Rect(0, 0, 1920, 1080), W: 1456, H: 819}
	for _, c := range [][2]int{{0, 0}, {412, 300}, {1455, 818}, {728, 409}, {1, 817}} {
		p, _ := s.Point(c[0], c[1])
		if x, y := s.Pixel(p); x != c[0] || y != c[1] {
			t.Errorf("%v maps to %v, which is the pixel %d, %d", c, p, x, y)
		}
	}
	if x, y := s.Pixel(image.Pt(543, 396)); x != 412 || y != 300 {
		t.Errorf("543, 396 is %d, %d", x, y)
	}
	// A point outside the part the shot shows is its nearest pixel.
	z := Shot{Screen: image.Rect(100, 100, 500, 300), W: 800, H: 400}
	if x, y := z.Pixel(image.Pt(0, 1000)); x != 0 || y != 399 {
		t.Errorf("%d, %d", x, y)
	}
	if x, y := z.Pixel(image.Pt(300, 200)); x != 400 || y != 200 {
		t.Errorf("%d, %d", x, y)
	}
}

// A screen of 4K or more is fitted without holding a scaler's buffer of the target's width times the screen's height
// (32 bytes a pixel): it is halved first while it is still more than twice the target on both sides, and scaled in
// bands.
func TestABigScreenIsFittedWithoutAGreatBufferAndKeepsItsColoursWhereTheyAre(t *testing.T) {
	img := flat(3840, 2160, color.RGBA{0x10, 0x10, 0x10, 0xff})
	for y := 200; y < 800; y++ {
		for x := 400; x < 1200; x++ {
			img.SetRGBA(x, y, color.RGBA{0xd0, 0x30, 0x20, 0xff})
		}
	}
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	out := Scale(img, 1456, 819)
	runtime.ReadMemStats(&after)
	if grew := (after.TotalAlloc - before.TotalAlloc) >> 20; grew > 80 {
		t.Errorf("fitting a 4K screen took %d MB", grew)
	}
	if c := out.RGBAAt(303, 189); c.R != 0xd0 || c.G != 0x30 || c.B != 0x20 { // the middle of the window: 800 × 0.379, 500 × 0.379
		t.Errorf("%v", c)
	}
	if c := out.RGBAAt(100, 189); c.R != 0x10 { // left of it
		t.Errorf("%v", c)
	}
	// An odd size is halved with its last row and column too.
	if h := half(flat(5, 3, color.RGBA{0x40, 0x80, 0xc0, 0xff})); h.Bounds() != image.Rect(0, 0, 3, 2) || h.RGBAAt(2, 1) != (color.RGBA{0x40, 0x80, 0xc0, 0xff}) {
		t.Errorf("%v %v", h.Bounds(), h.RGBAAt(2, 1))
	}
}

// scaleLimit is the most the scaler may take for a moment besides the picture it draws and the halved copies of a
// screen more than twice its size: it works in bands of the picture's rows, each with the rows of the screen it needs,
// not on the picture's width times the whole screen's height at 32 bytes a pixel (some 140 MB for a fit of edge 2048 of
// a 4K screen).
const scaleLimit = 24 << 20

func TestAFitOfEdge2048OfA4KOr8KScreenTakesLittleMemory(t *testing.T) {
	for _, c := range []struct{ sw, sh int }{{3840, 2160}, {7680, 4320}, {2160, 3840}} {
		img := noise(c.sw, c.sh, 7)
		w, h := Size(c.sw, c.sh, Fit{Edge: 2048, Tokens: 4096})
		var before, after runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		out := Scale(img, w, h)
		runtime.ReadMemStats(&after)
		own := uint64(4 * w * h) // the picture, and the halved copies of the screen
		for hw, hh := c.sw, c.sh; hw > 2*w && hh > 2*h; {
			hw, hh = (hw+1)/2, (hh+1)/2
			own += uint64(4 * hw * hh)
		}
		if took := after.TotalAlloc - before.TotalAlloc - own; out.Bounds() != image.Rect(0, 0, w, h) || took > scaleLimit {
			t.Errorf("%d×%d to %d×%d: %v, the scaler took %d MB (at most %d MB)", c.sw, c.sh, w, h, out.Bounds(), took>>20, scaleLimit>>20)
		}
	}
}

// The scaler in bands draws the very pixels the Catmull-Rom scaler of golang.org/x/image draws in one go, after the same
// halving of a picture more than twice the size: smaller and larger, of every shape, and from a part of a picture.
func TestScaleDrawsWhatTheCatmullRomScalerDraws(t *testing.T) {
	big := noise(700, 500, 3)
	for _, c := range []struct {
		src  *image.RGBA
		w, h int
	}{
		{noise(1920, 1080, 1), 1456, 819},
		{noise(1920, 1080, 2), 1389, 868},
		{noise(301, 211, 4), 150, 97},
		{noise(97, 61, 5), 200, 130},
		{noise(640, 64, 6), 64, 13},
		{noise(13, 400, 8), 5, 333},
		{noise(1, 1, 9), 5, 3},
		{noise(600, 300, 10), 600, 150},
		{big.SubImage(image.Rect(123, 45, 611, 432)).(*image.RGBA), 301, 239},
	} {
		ref := c.src
		for b := ref.Bounds(); b.Dx() > 2*c.w && b.Dy() > 2*c.h; b = ref.Bounds() {
			ref = half(ref)
		}
		want := image.NewRGBA(image.Rect(0, 0, c.w, c.h))
		draw.CatmullRom.Scale(want, want.Bounds(), ref, ref.Bounds(), draw.Src, nil)
		got := Scale(c.src, c.w, c.h)
		if !bytes.Equal(got.Pix, want.Pix) || got.Bounds() != want.Bounds() {
			n := 0
			for i := range got.Pix {
				if i < len(want.Pix) && got.Pix[i] != want.Pix[i] {
					n++
				}
			}
			t.Errorf("%v to %d×%d: %d bytes differ", c.src.Bounds(), c.w, c.h, n)
		}
	}
}
