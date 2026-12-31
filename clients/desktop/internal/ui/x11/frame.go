//go:build linux

// The red frame that shows while Sleutel acts on the screen (DESIGN device-control §1.8, §6.2): a strip of 4 px along
// each edge of the whole screen and a label in its top right corner, "Sleutel is using this computer ·
// Ctrl+Alt+Shift+Esc stops it". They are windows of the client's own that no window manager places or decorates
// (override-redirect), kept above the others, and every click goes through them to what is below (an empty input
// shape). They are unmapped for the moment of a capture, so that a screenshot never shows them, raised again and again
// while they show, so that a window that comes to the front later does not hide them, and made anew for the screen's
// size when it changed.
package x11

import (
	"image"
	"image/color"
	"sync"
	"time"

	"github.com/jezek/xgb/shape"
	"github.com/jezek/xgb/xproto"
)

// FrameLabel is the label of the frame (§1.8).
const FrameLabel = "Sleutel is using this computer · Ctrl+Alt+Shift+Esc stops it"

const frameWidth = 4

var (
	frameRed  = color.RGBA{0xd7, 0x1f, 0x26, 0xff}
	frameText = color.RGBA{0xff, 0xff, 0xff, 0xff}
)

// keepAbove is how often the frame is raised above the other windows while it shows.
const keepAbove = 200 * time.Millisecond

// A Frame is the frame of one display. Show and Hide may be called from any goroutine.
type Frame struct {
	d     *Display
	mu    sync.Mutex
	wins  []xproto.Window
	size  image.Point // the screen's size the windows were made for
	shown bool
	keep  chan struct{} // closed when the frame goes: ends the raising
}

// Frame gives the display's frame; it is made the first time it shows.
func (d *Display) Frame() *Frame {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.frame == nil {
		d.frame = &Frame{d: d}
	}
	return d.frame
}

// make creates the windows of the frame for a screen of a size: the four strips red, the label a picture of its text.
func (f *Frame) make(sw, sh int) error {
	d := f.d
	f.size = image.Pt(sw, sh)
	label := f.label()
	lw, lh := label.Bounds().Dx(), label.Bounds().Dy()
	rects := []image.Rectangle{
		image.Rect(0, 0, sw, frameWidth), image.Rect(0, sh-frameWidth, sw, sh),
		image.Rect(0, frameWidth, frameWidth, sh-frameWidth), image.Rect(sw-frameWidth, frameWidth, sw, sh-frameWidth),
		image.Rect(sw-frameWidth-lw, frameWidth, sw-frameWidth, frameWidth+lh),
	}
	inputShape := d.shape
	red := uint32(frameRed.R)<<16 | uint32(frameRed.G)<<8 | uint32(frameRed.B) // the server's 32-bit pixels (Open checks them)
	for i, r := range rects {
		w, err := xproto.NewWindowId(d.c)
		if err != nil {
			return err
		}
		mask, values := uint32(xproto.CwBackPixel|xproto.CwOverrideRedirect), []uint32{red, 1}
		var pix xproto.Pixmap
		if i == len(rects)-1 { // the label: its picture is the window's background, which the server draws itself
			if pix, err = f.pixmap(label); err != nil {
				return err
			}
			mask, values = xproto.CwBackPixmap|xproto.CwOverrideRedirect, []uint32{uint32(pix), 1}
		}
		if err := xproto.CreateWindowChecked(d.c, d.screen.RootDepth, w, d.screen.Root, int16(r.Min.X), int16(r.Min.Y), uint16(r.Dx()), uint16(r.Dy()), 0,
			xproto.WindowClassInputOutput, d.screen.RootVisual, mask, values).Check(); err != nil {
			return err
		}
		if pix != 0 {
			xproto.FreePixmap(d.c, pix)
		}
		d.ownWindow(w, "Sleutel client: frame")
		if inputShape { // clicks go to the window below
			shape.Rectangles(d.c, shape.SoSet, shape.SkInput, xproto.ClipOrderingUnsorted, w, 0, 0, nil)
		}
		f.wins = append(f.wins, w)
	}
	return nil
}

// label draws the label: white text on the frame's red.
func (f *Frame) label() *image.RGBA {
	text, _ := f.d.fonts.visible(FrameLabel)
	w := len([]rune(text))*cell + 2*10
	img := image.NewRGBA(image.Rect(0, 0, w, lineH+10))
	fill(img, img.Bounds(), frameRed)
	f.d.fonts.text(img, f.d.fonts.bold, 10, 5+13, text, frameText)
	return img
}

// pixmap puts a picture into a pixmap of the server.
func (f *Frame) pixmap(img *image.RGBA) (xproto.Pixmap, error) {
	d := f.d
	b := img.Bounds()
	pix, err := xproto.NewPixmapId(d.c)
	if err != nil {
		return 0, err
	}
	if err := xproto.CreatePixmapChecked(d.c, d.screen.RootDepth, pix, xproto.Drawable(d.screen.Root), uint16(b.Dx()), uint16(b.Dy())).Check(); err != nil {
		return 0, err
	}
	gc, err := xproto.NewGcontextId(d.c)
	if err != nil {
		return 0, err
	}
	xproto.CreateGC(d.c, gc, xproto.Drawable(pix), 0, nil)
	d.putImage(xproto.Window(pix), gc, img)
	xproto.FreeGC(d.c, gc)
	return pix, nil
}

// Show maps the frame above every window and waits until the server shows it; while it shows, it is raised above the
// others every keepAbove.
func (f *Frame) Show() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	sw, sh := f.d.size()
	if f.wins != nil && f.size != image.Pt(sw, sh) { // made for a screen of another size
		for _, w := range f.wins {
			xproto.DestroyWindow(f.d.c, w)
		}
		f.wins = nil
	}
	if f.wins == nil {
		if err := f.make(sw, sh); err != nil {
			return err
		}
	}
	f.mapLocked()
	if !f.shown {
		f.keep = make(chan struct{})
		go f.raise(f.keep)
	}
	f.shown = true
	return nil
}

// raise keeps the frame above the other windows until stop is closed: a window mapped or raised after it (a
// notification, a menu, an app of the full screen) would hide it, and the person at the computer must see that Sleutel
// acts. While a capture holds the frame hidden, it waits.
func (f *Frame) raise(stop chan struct{}) {
	t := time.NewTicker(keepAbove)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
		}
		f.mu.Lock()
		if f.shown {
			for _, w := range f.wins {
				xproto.ConfigureWindow(f.d.c, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
			}
			f.d.sync()
		}
		f.mu.Unlock()
	}
}

func (f *Frame) mapLocked() {
	for _, w := range f.wins {
		xproto.MapWindow(f.d.c, w)
		xproto.ConfigureWindow(f.d.c, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
	}
	f.d.sync()
}

func (f *Frame) unmapLocked() {
	for _, w := range f.wins {
		xproto.UnmapWindow(f.d.c, w)
	}
	f.d.sync()
}

// Hide takes the frame away; Sleutel no longer acts here.
func (f *Frame) Hide() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.shown {
		f.unmapLocked()
		close(f.keep)
	}
	f.shown = false
}

// Hidden takes the frame away for the moment of a capture, and gives what shows it again. The server has unmapped it
// when Hidden returns: a capture asked for after that, on any connection, does not see it.
func (f *Frame) Hidden() (restore func()) {
	f.mu.Lock()
	if !f.shown {
		f.mu.Unlock()
		return func() {}
	}
	f.unmapLocked()
	return func() {
		defer f.mu.Unlock()
		f.mapLocked()
	}
}

// Shown says whether the frame is up.
func (f *Frame) Shown() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.shown
}
