//go:build linux

// The screen of an X server (DESIGN device-control §6.2): the root window's pixels through GetImage, read in the
// server's own pixel format, and its windows from the top-level ones of QueryTree with their WM_CLASS, title and
// _NET_WM_PID. No program is started to take the picture: the client asks the X server itself.
package screen

import (
	"errors"
	"fmt"
	"image"
	"os"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/shape"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/xconn"
)

// X11 is a connection to the X server of DISPLAY, of its own, for screenshots.
type X11 struct {
	c      *xgb.Conn
	root   xproto.Window
	w, h   int // the size when the connection was made, for a moment the server does not say it
	format Format
	atoms  map[string]xproto.Atom
	shapes bool // the server has SHAPE: a window may take the pointer in a part of itself only, or nowhere
}

// OpenX11 connects to the X server of DISPLAY and reads the pixel format of its root window: 24 and 32 bits deep in 32
// bits a pixel (the X servers of today), 30 (ten bits a colour) and 16 and 15 (five and six) alike, in either byte
// order. A screen of 8 bits or fewer, whose pixels are colour-map entries, is refused.
func OpenX11() (*X11, error) {
	if os.Getenv("DISPLAY") == "" {
		return nil, errors.New("no X display")
	}
	c, err := xgb.NewConn()
	if err != nil {
		return nil, err
	}
	go xconn.Drain(c) // events this connection never asked for still come, and unread they stop its replies
	setup := xproto.Setup(c)
	s := setup.DefaultScreen(c)
	f, err := formatOf(setup, s)
	if err != nil {
		c.Close()
		return nil, err
	}
	x := &X11{c: c, root: s.Root, w: int(s.WidthInPixels), h: int(s.HeightInPixels), format: f, atoms: map[string]xproto.Atom{}, shapes: xconn.Shape(c)}
	for _, a := range []string{"_NET_WM_NAME", "_NET_WM_PID", "UTF8_STRING"} {
		r, err := xproto.InternAtom(c, false, uint16(len(a)), a).Reply()
		if err != nil {
			c.Close()
			return nil, err
		}
		x.atoms[a] = r.Atom
	}
	return x, nil
}

// formatOf reads how the root window's pixels are written: bits a pixel, the scan-line pad, the byte order and the
// masks of the root visual.
func formatOf(setup *xproto.SetupInfo, s *xproto.ScreenInfo) (Format, error) {
	f := Format{MSB: setup.ImageByteOrder == xproto.ImageOrderMSBFirst}
	for _, pf := range setup.PixmapFormats {
		if pf.Depth == s.RootDepth {
			f.Bits, f.Pad = int(pf.BitsPerPixel), int(pf.ScanlinePad)
		}
	}
	for _, d := range s.AllowedDepths {
		for _, v := range d.Visuals {
			if v.VisualId == s.RootVisual {
				f.Red, f.Green, f.Blue = v.RedMask, v.GreenMask, v.BlueMask
				if v.Class != xproto.VisualClassTrueColor && v.Class != xproto.VisualClassDirectColor {
					return f, fmt.Errorf("this X server's screen (depth %d) has no true colours, so the client cannot read it", s.RootDepth)
				}
			}
		}
	}
	if !f.ok() {
		return f, fmt.Errorf("this X server's screen (depth %d, %d bits a pixel) is not one the client can read", s.RootDepth, f.Bits)
	}
	return f, nil
}

func (x *X11) Close() { x.c.Close() }

// Bounds is the root window: every screen of the display, as X11 lays them out. It is read anew each time, because a
// monitor plugged in or out, or another resolution chosen, changes it while the client runs: a capture of the old size
// fails once the screen is smaller, and misses a part once it is larger.
func (x *X11) Bounds() image.Rectangle {
	if g, err := xproto.GetGeometry(x.c, xproto.Drawable(x.root)).Reply(); err == nil {
		return image.Rect(0, 0, int(g.Width), int(g.Height))
	}
	return image.Rect(0, 0, x.w, x.h)
}

// Hold holds the X server for the moment of a capture: until the release it gives back, the server does no request of
// any other program's, so that no window moves, maps or comes to the front between the reading of the windows and of
// the pixels, and a blanked app that moves shows nowhere in between. The release lets go before anything else of the
// client's own (the frame, on another connection) asks the server again.
func (x *X11) Hold() (release func()) {
	xproto.GrabServer(x.c)
	xproto.GetInputFocus(x.c).Reply()
	return func() {
		xproto.UngrabServer(x.c)
		xproto.GetInputFocus(x.c).Reply()
	}
}

// Grab reads a part of the screen. It is read in strips of a few megabytes, so that neither the server nor the client
// holds the whole screen twice at once.
func (x *X11) Grab(r image.Rectangle) (*image.RGBA, error) {
	r = r.Intersect(x.Bounds())
	if r.Empty() {
		return nil, errors.New("that part is outside the screen")
	}
	img := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	rows := max(1, (4<<20)/max(1, x.format.Stride(r.Dx())))
	for y := 0; y < r.Dy(); y += rows {
		h := min(rows, r.Dy()-y)
		rep, err := xproto.GetImage(x.c, xproto.ImageFormatZPixmap, xproto.Drawable(x.root), int16(r.Min.X), int16(r.Min.Y+y), uint16(r.Dx()), uint16(h), 0xffffffff).Reply()
		if err != nil {
			return nil, fmt.Errorf("the X server did not give the screen: %v", err)
		}
		if err := x.format.Convert(rep.Data, r.Dx(), h, img, y); err != nil {
			return nil, err
		}
	}
	return img, nil
}

// Windows lists the windows that are on the screen, from the bottom to the top: every top-level window that is shown
// and draws (not one only for input), with the app, title and process of the window it holds (a window manager puts
// each app's window in a frame of its own, which is where it is on the screen).
func (x *X11) Windows() ([]Window, error) {
	tree, err := xproto.QueryTree(x.c, x.root).Reply()
	if err != nil {
		return nil, err
	}
	var out []Window
	for _, top := range tree.Children {
		a, err := xproto.GetWindowAttributes(x.c, top).Reply()
		if err != nil {
			continue // gone since the list was read
		}
		if a.MapState != xproto.MapStateViewable || a.Class == xproto.WindowClassInputOnly {
			continue
		}
		g, err := xproto.GetGeometry(x.c, xproto.Drawable(top)).Reply()
		if err != nil {
			continue
		}
		b := int(g.BorderWidth)
		w := Window{ID: uint32(top), Rect: image.Rect(int(g.X), int(g.Y), int(g.X)+int(g.Width)+2*b, int(g.Y)+int(g.Height)+2*b)}
		x.describe(&w, x.client(top, 4))
		w.Input = x.input(top, image.Pt(int(g.X)+b, int(g.Y)+b))
		out = append(out, w)
	}
	return out, nil
}

// Focus is the top-level window that has the keyboard: where keys go now (xconn.Focus: the window under the pointer
// when the keyboard follows it or the root window has it; 0 when keys go nowhere or to the desktop itself). A window
// manager gives the keyboard to the app's own window inside its frame: the frame, the top-level window, is the one
// Windows names.
func (x *X11) Focus() (uint32, error) {
	w, err := xconn.Focus(x.c, x.root)
	return uint32(w), err
}

// input is where a top-level window takes the pointer, on the screen (origin is where its inside is): its input shape.
// nil means all of it, as without SHAPE; an empty list means nowhere, as an overlay, a dimmer or a notification
// bubble that every click goes through.
func (x *X11) input(w xproto.Window, origin image.Point) []image.Rectangle {
	if !x.shapes {
		return nil
	}
	r, err := shape.GetRectangles(x.c, w, shape.SkInput).Reply()
	if err != nil {
		return nil
	}
	out := []image.Rectangle{}
	for _, q := range r.Rectangles {
		out = append(out, image.Rect(int(q.X), int(q.Y), int(q.X)+int(q.Width), int(q.Y)+int(q.Height)).Add(origin))
	}
	return out
}

// client finds the window of an app in a top-level window: the window itself when it names its app, else the first
// window below it that does, down to depth levels.
func (x *X11) client(win xproto.Window, depth int) xproto.Window {
	queue := []xproto.Window{win}
	for level := 0; level <= depth && len(queue) > 0; level++ {
		var next []xproto.Window
		for _, w := range queue {
			if p, err := xproto.GetProperty(x.c, false, w, xproto.AtomWmClass, xproto.AtomString, 0, 64).Reply(); err == nil && p.ValueLen > 0 {
				return w
			}
			if t, err := xproto.QueryTree(x.c, w).Reply(); err == nil {
				next = append(next, t.Children...)
			}
		}
		queue = next
	}
	return win
}

func (x *X11) prop(w xproto.Window, name xproto.Atom, typ xproto.Atom) []byte {
	p, err := xproto.GetProperty(x.c, false, w, name, typ, 0, 1024).Reply()
	if err != nil || p.ValueLen == 0 {
		return nil
	}
	return p.Value
}

// describe reads the app, the title and the process of a window.
func (x *X11) describe(w *Window, win xproto.Window) {
	if v := x.prop(win, xproto.AtomWmClass, xproto.AtomString); v != nil {
		w.Instance, w.Class = splitClass(v)
	}
	if v := x.prop(win, x.atoms["_NET_WM_NAME"], x.atoms["UTF8_STRING"]); v != nil {
		w.Title = string(v)
	} else if v := x.prop(win, xproto.AtomWmName, xproto.AtomString); v != nil {
		w.Title = string(v)
	}
	if v := x.prop(win, x.atoms["_NET_WM_PID"], xproto.AtomCardinal); len(v) >= 4 {
		w.PID = int(xgb.Get32(v))
	}
}

// splitClass reads WM_CLASS: the instance and the class, each ended by a zero byte.
func splitClass(v []byte) (instance, class string) {
	parts := [][]byte{}
	start := 0
	for i, c := range v {
		if c == 0 {
			parts = append(parts, v[start:i])
			start = i + 1
		}
	}
	if start < len(v) {
		parts = append(parts, v[start:])
	}
	if len(parts) > 0 {
		instance = string(parts[0])
	}
	if len(parts) > 1 {
		class = string(parts[1])
	}
	return instance, class
}
