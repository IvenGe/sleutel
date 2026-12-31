// The screen space of a Mac (DESIGN device-control §4.4, §6.4): its displays in Quartz's global points, and one space
// of pixels round them all at the largest backing scale, so that a Retina display shows every pixel it has and the
// space has whole pixels everywhere. A screenshot is that space (each display's screencapture put where the display
// is), the model's coordinates map back to it through internal/fit as on Linux and Windows, and a pixel of it is the
// point Quartz clicks. Pure, so that several displays, a display left of or above the main one and Retina scales are
// tested on every system; source_darwin.go reads the displays and runs screencapture.
package screen

import (
	"errors"
	"fmt"
	"image"
	"image/draw"
	"math"

	xdraw "golang.org/x/image/draw"
)

// A MacDisplay is one display as Quartz names it: where it is in the global display space (points; the main
// display's top left is 0, 0 and y grows down) and the size of its picture in pixels (its mode's pixel size, what
// screencapture gives).
type MacDisplay struct {
	ID     uint32
	Bounds image.Rectangle
	Pixels image.Point
	Main   bool
}

// scale is how many pixels a point of the display is, rounded up to a whole one (macOS's HiDPI modes are 2).
func (d MacDisplay) scale() int {
	if d.Bounds.Dx() <= 0 {
		return 1
	}
	return max(1, (d.Pixels.X+d.Bounds.Dx()-1)/d.Bounds.Dx())
}

// MacScale is how many pixels of the space a point is: the largest scale of the displays, at least 1.
func MacScale(ds []MacDisplay) int {
	s := 1
	for _, d := range ds {
		s = max(s, d.scale())
	}
	return s
}

// MacBounds is the space: the rectangle round every display, in its pixels.
func MacBounds(ds []MacDisplay) image.Rectangle {
	s := MacScale(ds)
	var r image.Rectangle
	for _, d := range ds {
		r = r.Union(image.Rectangle{Min: d.Bounds.Min.Mul(s), Max: d.Bounds.Max.Mul(s)})
	}
	return r
}

// spaceOf is the part of the space a display shows.
func spaceOf(d MacDisplay, s int) image.Rectangle {
	return image.Rectangle{Min: d.Bounds.Min.Mul(s), Max: d.Bounds.Max.Mul(s)}
}

// MacQuartz is the point of the global display space that a pixel of the space is, at the pixel's middle, and the
// display that shows it; false for a pixel that no display shows (beside a display of another size). Quartz takes the
// pointer's place in points, as fractions: the middle lands inside the very pixel whatever the display's scale.
func MacQuartz(p image.Point, ds []MacDisplay) (x, y float64, d MacDisplay, ok bool) {
	s := MacScale(ds)
	for _, d := range ds {
		if p.In(spaceOf(d, s)) {
			return (float64(p.X) + 0.5) / float64(s), (float64(p.Y) + 0.5) / float64(s), d, true
		}
	}
	return 0, 0, MacDisplay{}, false
}

// MacPixel is the pixel of the space a point of the global display space is in: where the pointer is, in the space.
func MacPixel(x, y float64, ds []MacDisplay) image.Point {
	s := float64(MacScale(ds))
	return image.Pt(int(math.Floor(x*s)), int(math.Floor(y*s)))
}

// MacCaptureOrder is the displays in screencapture's numbering of -D: the main display is 1, the others follow in the
// order macOS lists the active displays. MacGrab checks each picture's size, so a numbering that differs is refused, not
// put in the wrong place.
func MacCaptureOrder(ds []MacDisplay) []MacDisplay {
	out := make([]MacDisplay, 0, len(ds))
	for _, d := range ds {
		if d.Main {
			out = append(out, d)
		}
	}
	for _, d := range ds {
		if !d.Main {
			out = append(out, d)
		}
	}
	return out
}

// MacGrab makes the picture of a part r of the space: each display r touches captured by its number (capture(n),
// screencapture -D n), drawn where the display is at the space's scale, and black where no display is. A display of a
// smaller scale is drawn larger, each of its pixels a square of whole pixels; a picture that is not its display's size
// is refused.
func MacGrab(r image.Rectangle, ds []MacDisplay, capture func(n int) (*image.RGBA, error)) (*image.RGBA, error) {
	s := MacScale(ds)
	out := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	draw.Draw(out, out.Bounds(), image.Black, image.Point{}, draw.Src)
	for i, d := range MacCaptureOrder(ds) {
		part := spaceOf(d, s).Intersect(r)
		if part.Empty() {
			continue
		}
		pic, err := capture(i + 1)
		if err != nil {
			return nil, err
		}
		if pic.Bounds().Size() != d.Pixels {
			return nil, fmt.Errorf("the screenshot of display %d is %v, not the size of the display (%v): its displays changed while it was taken", i+1, pic.Bounds().Size(), d.Pixels)
		}
		at := spaceOf(d, s)
		if pic.Bounds().Dx() == at.Dx() && pic.Bounds().Dy() == at.Dy() {
			draw.Draw(out, part.Sub(r.Min), pic, pic.Bounds().Min.Add(part.Min.Sub(at.Min)), draw.Src)
			continue
		}
		big := image.NewRGBA(image.Rect(0, 0, at.Dx(), at.Dy()))
		if k := at.Dx() / pic.Bounds().Dx(); k*pic.Bounds().Dx() == at.Dx() && k*pic.Bounds().Dy() == at.Dy() {
			xdraw.NearestNeighbor.Scale(big, big.Bounds(), pic, pic.Bounds(), draw.Src, nil)
		} else {
			xdraw.CatmullRom.Scale(big, big.Bounds(), pic, pic.Bounds(), draw.Src, nil)
		}
		draw.Draw(out, part.Sub(r.Min), big, part.Min.Sub(at.Min), draw.Src)
	}
	return out, nil
}

// ErrNoDisplays: Quartz names no display (none is active, or the client runs where there is no window server).
var ErrNoDisplays = errors.New("macOS names no display")

// ScreencapturePath is macOS's own screenshot program, which macOS counts against the client's grant to record the
// screen (§6.4).
const ScreencapturePath = "/usr/sbin/screencapture"

// ScreencaptureArgs are screencapture's arguments for display n (from 1) into file: no sound, a PNG, that display.
func ScreencaptureArgs(n int, file string) []string {
	return []string{"-x", "-t", "png", "-D", fmt.Sprint(n), file}
}
