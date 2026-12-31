// Package fit makes a screenshot what the model takes, and maps the model's coordinates back to the screen (DESIGN
// device-control §4.4). A picture is fitted to at most fit.Edge pixels on its long side and fit.Tokens visual tokens
// (ceil(w/28) × ceil(h/28)), 1456 and 1568 unless the job names others, so that it fits both of Claude's tiers as it is
// (the toolset's pictures are not scaled by the service) and costs about 1,500 input tokens. It goes as a JPEG of
// quality 80, or as a PNG when that is smaller, within the protocol's 4 MB of base64. A Shot says how a picture was
// made, so that a point of it is a point of the screen. Pure: pictures in, bytes and points out.
package fit

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"math"

	"golang.org/x/image/draw"
)

// A Fit is what a picture is fitted to: its long side in pixels and its visual tokens.
type Fit struct {
	Edge   int `json:"edge"`
	Tokens int `json:"tokens"`
}

// Default is the fit of every screenshot whose job names none (PROTOCOL.md, A job).
var Default = Fit{Edge: 1456, Tokens: 1568}

// The fits a job may ask: a picture of a few pixels says nothing, and a very large one would be refused for its size
// before the model could see it (the page takes for Claude at most 1568 a side). Outside them the default holds.
const (
	minEdge, maxEdge     = 64, 2048
	minTokens, maxTokens = 16, 4096
)

// MaxData is the most a picture may hold as base64 in an answer (PROTOCOL.md, A result).
const MaxData = 4_000_000

// Sane is the fit as the job asks it, each part within its bounds, else the default's.
func (f Fit) Sane() Fit {
	out := Default
	if f.Edge >= minEdge && f.Edge <= maxEdge {
		out.Edge = f.Edge
	}
	if f.Tokens >= minTokens && f.Tokens <= maxTokens {
		out.Tokens = f.Tokens
	}
	return out
}

// Tokens counts the visual tokens of a picture: one per square of 28 pixels or part of one.
func Tokens(w, h int) int { return ((w + 27) / 28) * ((h + 27) / 28) }

// Size is the largest size of a screen of w×h, of the same shape, within the fit: never larger than the screen.
func Size(w, h int, f Fit) (int, int) {
	if w <= 0 || h <= 0 {
		return 0, 0
	}
	f = f.Sane()
	long, short, wide := w, h, w >= h
	if !wide {
		long, short = h, w
	}
	for l := min(long, f.Edge); l >= 1; l-- {
		s := max(1, (2*short*l+long)/(2*long)) // short × l / long, rounded
		tw, th := l, s
		if !wide {
			tw, th = s, l
		}
		if Tokens(tw, th) <= f.Tokens {
			return tw, th
		}
	}
	return 1, 1
}

// Scale draws a picture at another size (Catmull-Rom, which keeps small text readable). A picture of that size already
// is given back as it is. A picture more than twice the size on both sides is halved first, as often as it is. The
// scaler draws the target in bands of its rows, each from the rows of the source it needs: a scaler of the whole would
// hold the target's width times the source's height at 32 bytes a pixel, some 140 MB for a fit of edge 2048 of a 4K
// screen.
func Scale(src *image.RGBA, w, h int) *image.RGBA {
	if b := src.Bounds(); b.Dx() == w && b.Dy() == h {
		return src
	}
	for b := src.Bounds(); b.Dx() > 2*w && b.Dy() > 2*h; b = src.Bounds() {
		src = half(src)
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	catmullRom(dst, src)
	return dst
}

// band is how many rows of the target one pass of the scaler draws.
const band = 64

// catmullRom draws src over all of dst as draw.CatmullRom.Scale does (Src, no masks), pixel for pixel the same: the
// same weights, summed in the same order. Only it goes in bands of the target's rows: for each band it scales the
// source rows the band needs across (their kernel's margin included), then down.
func catmullRom(dst, src *image.RGBA) {
	sr, dw, dh := src.Bounds(), dst.Bounds().Dx(), dst.Bounds().Dy()
	if sr.Empty() || dw <= 0 || dh <= 0 {
		return
	}
	across, down := spread(int32(dw), int32(sr.Dx())), spread(int32(dh), int32(sr.Dy()))
	// The source rows each band needs, lo to hi, and the most of them: one buffer of that many rows serves every band.
	type rows struct{ lo, hi int32 }
	var bands []rows
	most := 0
	for y0 := 0; y0 < dh; y0 += band {
		r := rows{int32(sr.Dy()), 0}
		for _, s := range down.sources[y0:min(y0+band, dh)] {
			for _, c := range down.contribs[s.i:s.j] {
				r.lo, r.hi = min(r.lo, c.coord), max(r.hi, c.coord+1)
			}
		}
		r.hi = max(r.hi, r.lo)
		bands, most = append(bands, r), max(most, int(r.hi-r.lo))
	}
	buf := make([][4]float64, most*dw)
	for b, r := range bands {
		y0, y1, lo, hi := b*band, min(b*band+band, dh), r.lo, r.hi
		tmp := buf[:int(hi-lo)*dw]
		// Across: as kernelScaler.scaleX_RGBA, for the rows lo to hi.
		t := 0
		for y := lo; y < hi; y++ {
			row := (sr.Min.Y+int(y)-src.Rect.Min.Y)*src.Stride + (sr.Min.X-src.Rect.Min.X)*4
			for _, s := range across.sources {
				var pr, pg, pb, pa float64
				for _, c := range across.contribs[s.i:s.j] {
					pi := row + int(c.coord)*4
					pru := uint32(src.Pix[pi+0]) * 0x101
					pgu := uint32(src.Pix[pi+1]) * 0x101
					pbu := uint32(src.Pix[pi+2]) * 0x101
					pau := uint32(src.Pix[pi+3]) * 0x101
					pr += float64(float64(pru) * c.weight)
					pg += float64(float64(pgu) * c.weight)
					pb += float64(float64(pbu) * c.weight)
					pa += float64(float64(pau) * c.weight)
				}
				tmp[t] = [4]float64{pr * s.invTotalWeightFFFF, pg * s.invTotalWeightFFFF, pb * s.invTotalWeightFFFF, pa * s.invTotalWeightFFFF}
				t++
			}
		}
		// Down: as kernelScaler.scaleY_RGBA_Src, for the rows y0 to y1 of the target.
		for dx := 0; dx < dw; dx++ {
			d := dst.PixOffset(dst.Rect.Min.X+dx, dst.Rect.Min.Y+y0)
			for _, s := range down.sources[y0:y1] {
				var pr, pg, pb, pa float64
				for _, c := range down.contribs[s.i:s.j] {
					p := &tmp[int(c.coord-lo)*dw+dx]
					pr += float64(p[0] * c.weight)
					pg += float64(p[1] * c.weight)
					pb += float64(p[2] * c.weight)
					pa += float64(p[3] * c.weight)
				}
				if pr > pa {
					pr = pa
				}
				if pg > pa {
					pg = pa
				}
				if pb > pa {
					pb = pa
				}
				dst.Pix[d+0] = uint8(ftou(pr*s.invTotalWeight) >> 8)
				dst.Pix[d+1] = uint8(ftou(pg*s.invTotalWeight) >> 8)
				dst.Pix[d+2] = uint8(ftou(pb*s.invTotalWeight) >> 8)
				dst.Pix[d+3] = uint8(ftou(pa*s.invTotalWeight) >> 8)
				d += dst.Stride
			}
		}
	}
}

// A source is the range of contribs of one column or row of the target, and their inverse total weight (also divided
// by 0xffff); a contrib is the weight of a column or row of the source. As golang.org/x/image/draw has them.
type (
	source struct {
		i, j               int32
		invTotalWeight     float64
		invTotalWeightFFFF float64
	}
	contrib struct {
		coord  int32
		weight float64
	}
	distrib struct {
		sources  []source
		contribs []contrib
	}
)

// spread is how sw columns (or rows) of the source go over dw of the target under the Catmull-Rom kernel, as
// golang.org/x/image/draw's newDistrib works it out: shrinking, the kernel is widened, so that every source pixel
// counts.
func spread(dw, sw int32) distrib {
	q := draw.CatmullRom
	scale := float64(sw) / float64(dw)
	halfWidth, kernelArgScale := q.Support, 1.0
	if scale > 1 {
		halfWidth *= scale
		kernelArgScale = 1 / scale
	}
	n, sources := int32(0), make([]source, dw)
	for x := range sources {
		center := float64((float64(x)+0.5)*scale) - 0.5
		i := int32(math.Floor(center - halfWidth))
		if i < 0 {
			i = 0
		}
		j := int32(math.Ceil(center + halfWidth))
		if j > sw {
			j = sw
			if j < i {
				j = i
			}
		}
		sources[x] = source{i: i, j: j, invTotalWeight: center}
		n += j - i
	}
	contribs := make([]contrib, 0, n)
	for k, b := range sources {
		totalWeight := 0.0
		l := int32(len(contribs))
		for coord := b.i; coord < b.j; coord++ {
			t := (b.invTotalWeight - float64(coord)) * kernelArgScale
			if t < 0 {
				t = -t
			}
			if t >= q.Support {
				continue
			}
			weight := q.At(t)
			if weight == 0 {
				continue
			}
			totalWeight += weight
			contribs = append(contribs, contrib{coord, weight})
		}
		totalWeight = 1 / totalWeight
		sources[k] = source{i: l, j: int32(len(contribs)), invTotalWeight: totalWeight, invTotalWeightFFFF: totalWeight / 0xffff}
	}
	return distrib{sources, contribs}
}

// ftou turns 0.0 to 1.0 into 0 to 0xffff, as golang.org/x/image/draw does.
func ftou(f float64) uint16 {
	i := int32(float64(0xffff*f) + 0.5)
	if i > 0xffff {
		return 0xffff
	}
	if i > 0 {
		return uint16(i)
	}
	return 0
}

// half is a picture at half the size, each pixel the mean of the four it covers; of an odd size, the last row or column
// is counted twice.
func half(src *image.RGBA) *image.RGBA {
	b := src.Bounds()
	w, h := (b.Dx()+1)/2, (b.Dy()+1)/2
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		y0 := b.Min.Y + 2*y
		y1 := min(y0+1, b.Max.Y-1)
		for x := 0; x < w; x++ {
			x0 := b.Min.X + 2*x
			x1 := min(x0+1, b.Max.X-1)
			a, c := src.PixOffset(x0, y0), src.PixOffset(x1, y0)
			e, g := src.PixOffset(x0, y1), src.PixOffset(x1, y1)
			d := dst.PixOffset(x, y)
			for k := 0; k < 4; k++ {
				dst.Pix[d+k] = uint8((int(src.Pix[a+k]) + int(src.Pix[c+k]) + int(src.Pix[e+k]) + int(src.Pix[g+k]) + 2) / 4)
			}
		}
	}
	return dst
}

// A Picture is a fitted screenshot as its file: image/jpeg or image/png, and its size.
type Picture struct {
	Type string
	Data []byte
	W, H int
}

// Base64 is the picture as the answer carries it.
func (p Picture) Base64() string { return base64.StdEncoding.EncodeToString(p.Data) }

// KB is the size of the file in kilobytes, at least 1.
func (p Picture) KB() int { return max(1, (len(p.Data)+500)/1000) }

// Words are the size and the bytes, as the log writes them: 1456×819, 212 KB.
func (p Picture) Words() string { return fmt.Sprintf("%d×%d, %d KB", p.W, p.H, p.KB()) }

// Make fits a screenshot and makes its file: format is what the job asks (jpeg or png), or empty for whichever of the
// two is smaller. A file over the byte budget is made again as a JPEG of a lower quality, then at a smaller size.
func Make(src *image.RGBA, f Fit, format string) (Picture, error) {
	return make_(src, f, format, MaxData)
}

func make_(src *image.RGBA, f Fit, format string, budget int) (Picture, error) {
	b := src.Bounds()
	w, h := Size(b.Dx(), b.Dy(), f)
	if w == 0 {
		return Picture{}, errors.New("the screen has no size")
	}
	for {
		img := Scale(src, w, h)
		p, err := within(img, format, budget)
		if err != nil || p.Data != nil {
			return p, err
		}
		if w < 64 || h < 64 {
			return Picture{}, errors.New("the screenshot does not fit in the size an answer may have")
		}
		w, h = w*3/4, h*3/4
	}
}

// within makes the file of one size, the format asked first, then JPEGs of a lower quality; nothing (no error, no
// data) when none fits the budget.
func within(img *image.RGBA, format string, budget int) (Picture, error) {
	fits := func(p Picture) bool { return base64.StdEncoding.EncodedLen(len(p.Data)) <= budget }
	qualities := []int{80, 60, 40}
	switch format {
	case "jpeg":
	case "png":
		p, err := encode(img, "image/png", 0)
		if err != nil || fits(p) {
			return p, err
		}
	default: // the smaller of the two; when it does not fit, the larger does not either
		j, err := encode(img, "image/jpeg", 80)
		if err != nil {
			return Picture{}, err
		}
		p, err := encode(img, "image/png", 0)
		if err != nil {
			return Picture{}, err
		}
		if len(p.Data) < len(j.Data) {
			j = p
		}
		if fits(j) {
			return j, nil
		}
		qualities = qualities[1:]
	}
	for _, q := range qualities {
		p, err := encode(img, "image/jpeg", q)
		if err != nil || fits(p) {
			return p, err
		}
	}
	return Picture{}, nil
}

func encode(img *image.RGBA, typ string, quality int) (Picture, error) {
	var buf bytes.Buffer
	var err error
	if typ == "image/png" {
		err = (&png.Encoder{CompressionLevel: png.DefaultCompression}).Encode(&buf, img)
	} else {
		err = jpeg.Encode(&buf, img, &jpeg.Options{Quality: quality})
	}
	b := img.Bounds()
	return Picture{Type: typ, Data: buf.Bytes(), W: b.Dx(), H: b.Dy()}, err
}

// A Shot is how a screenshot was made: the part of the screen it shows, and the size it was fitted to. The model's
// coordinates are pixels of the shot; the device maps them back (x_screen = round(x × screenW / shotW) + originX).
type Shot struct {
	Screen image.Rectangle
	W, H   int
}

// Point is the screen's point of a pixel of the shot; false when the pixel is outside the shot.
func (s Shot) Point(x, y int) (image.Point, bool) {
	if s.W <= 0 || s.H <= 0 || x < 0 || y < 0 || x >= s.W || y >= s.H {
		return image.Point{}, false
	}
	sw, sh := s.Screen.Dx(), s.Screen.Dy()
	px := min((2*x*sw+s.W)/(2*s.W), sw-1)
	py := min((2*y*sh+s.H)/(2*s.H), sh-1)
	return image.Pt(px+s.Screen.Min.X, py+s.Screen.Min.Y), true
}

// Region is the part of the screen a region of the shot covers ([x0, y0, x1, y1], the corners left top first, as a
// zoom names it), every screen pixel it touches included; false when it is no region of the shot.
func (s Shot) Region(x0, y0, x1, y1 int) (image.Rectangle, bool) {
	if s.W <= 0 || s.H <= 0 || x0 < 0 || y0 < 0 || x0 >= x1 || y0 >= y1 || x1 > s.W || y1 > s.H {
		return image.Rectangle{}, false
	}
	sw, sh := s.Screen.Dx(), s.Screen.Dy()
	r := image.Rect(x0*sw/s.W, y0*sh/s.H, (x1*sw+s.W-1)/s.W, (y1*sh+s.H-1)/s.H)
	return r.Add(s.Screen.Min).Intersect(s.Screen), true
}

// Pixel is the pixel of the shot that shows a point of the screen (the way back of Point): where the pointer is, in the
// pixels the model knows. A point outside the part the shot shows is given as the nearest pixel of it.
func (s Shot) Pixel(p image.Point) (int, int) {
	sw, sh := s.Screen.Dx(), s.Screen.Dy()
	if sw <= 0 || sh <= 0 || s.W <= 0 || s.H <= 0 {
		return 0, 0
	}
	x := (2*(p.X-s.Screen.Min.X)*s.W + sw) / (2 * sw)
	y := (2*(p.Y-s.Screen.Min.Y)*s.H + sh) / (2 * sh)
	if p.X < s.Screen.Min.X {
		x = 0
	}
	if p.Y < s.Screen.Min.Y {
		y = 0
	}
	return min(max(x, 0), s.W-1), min(max(y, 0), s.H-1)
}
