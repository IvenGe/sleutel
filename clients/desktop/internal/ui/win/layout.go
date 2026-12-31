// Where the client's own windows stand on a Windows monitor and how large they are drawn (DESIGN device-control §1.6,
// §6.1, §6.3), as a pure function of what Windows says of the monitor: tested on every system.
package win

import "image"

// A Layout is how one of the client's windows is shown: its picture drawn Scale times, and the window's place on the
// screen, frame and caption included.
type Layout struct {
	Scale  int
	Window image.Rectangle
}

// LayoutFor places a window whose picture (drawn at 96 dpi, as on X11) is picture large: at the whole multiple nearest to
// the monitor's DPI times Windows' text size (Settings › Accessibility › Text size, 100 to 225 %), halfway going up, at
// least 1; whole multiples keep the drawn text sharp. It is no larger than the work area of the monitor (the screen
// without the taskbar) allows with the window's border (what AdjustWindowRectExForDpi adds at that DPI), and stands
// in the middle of that work area. Where even the picture at 1 is wider or higher than the work area, the window
// starts at its left or its top, so that its caption, by which it is moved, stays on the screen.
func LayoutFor(picture image.Point, dpi, textPercent int, border image.Point, work image.Rectangle) Layout {
	if dpi <= 0 {
		dpi = 96
	}
	textPercent = max(100, min(textPercent, 225))
	scale := max(1, (2*dpi*textPercent+9600)/19200) // round(dpi/96 × text/100), in whole numbers
	size := func(s int) image.Point { return image.Pt(picture.X*s+border.X, picture.Y*s+border.Y) }
	for scale > 1 && (size(scale).X > work.Dx() || size(scale).Y > work.Dy()) {
		scale--
	}
	s := size(scale)
	at := func(lo, room, n int) int {
		if n >= room {
			return lo
		}
		return lo + (room-n)/2
	}
	min := image.Pt(at(work.Min.X, work.Dx(), s.X), at(work.Min.Y, work.Dy(), s.Y))
	return Layout{Scale: scale, Window: image.Rectangle{Min: min, Max: min.Add(s)}}
}
