//go:build darwin

// The frame of a Mac (DESIGN device-control §1.8, §6.4): while Sleutel acts, four red borderless windows round each
// display and a label in the top right corner of the main one, at the screen saver's level, on every Space, letting
// every click through. They are hidden for the moment of each screenshot (macOS's sharing type none is not relied
// on): Hidden orders them out and waits until the window server no longer lists them. AppKit wants them made and
// moved on the main thread, where Main runs its event loop.
package mac

import (
	"errors"
	"image"
	"sync"
	"time"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/screen"
)

// The selectors and values of AppKit the frame sends.
var (
	selAlloc                 = objc.RegisterName("alloc")
	selInitWindow            = objc.RegisterName("initWithContentRect:styleMask:backing:defer:")
	selSetLevel              = objc.RegisterName("setLevel:")
	selSetIgnoresMouseEvents = objc.RegisterName("setIgnoresMouseEvents:")
	selSetBackgroundColor    = objc.RegisterName("setBackgroundColor:")
	selSetOpaque             = objc.RegisterName("setOpaque:")
	selSetHasShadow          = objc.RegisterName("setHasShadow:")
	selSetCollectionBehavior = objc.RegisterName("setCollectionBehavior:")
	selSetReleasedWhenClosed = objc.RegisterName("setReleasedWhenClosed:")
	selSetTitle              = objc.RegisterName("setTitle:")
	selSetContentView        = objc.RegisterName("setContentView:")
	selOrderFrontRegardless  = objc.RegisterName("orderFrontRegardless")
	selOrderOut              = objc.RegisterName("orderOut:")
	selWindowNumber          = objc.RegisterName("windowNumber")
	selClose                 = objc.RegisterName("close")
	selRelease               = objc.RegisterName("release")
	selColorWithSRGB         = objc.RegisterName("colorWithSRGBRed:green:blue:alpha:")
	selWhiteColor            = objc.RegisterName("whiteColor")
	selStringWithUTF8        = objc.RegisterName("stringWithUTF8String:")
	selLabelWithString       = objc.RegisterName("labelWithString:")
	selSetTextColor          = objc.RegisterName("setTextColor:")
	selSetDrawsBackground    = objc.RegisterName("setDrawsBackground:")
	selFittingSize           = objc.RegisterName("fittingSize")
	selBoldSystemFontOfSize  = objc.RegisterName("boldSystemFontOfSize:")
	selSetFont               = objc.RegisterName("setFont:")
	selMainScreen            = objc.RegisterName("mainScreen")
	selFrame                 = objc.RegisterName("frame")
	selVisibleFrame          = objc.RegisterName("visibleFrame")
)

const (
	nsBorderless          = 0
	nsBackingBuffered     = 2
	nsScreenSaverLevel    = 1000 // kCGScreenSaverWindowLevel
	nsAllSpacesStationary = 1<<0 | 1<<4 | 1<<6 | 1<<8
	// FrameTitle is the title of each of the frame's windows: the client's own by its title too.
	FrameTitle = "Sleutel client: frame"
)

type nsRect struct{ X, Y, W, H float64 }
type nsSize struct{ W, H float64 }

// nsString makes an NSString of a Go string (autoreleased).
func nsString(s string) objc.ID {
	return objc.ID(objc.GetClass("NSString")).Send(selStringWithUTF8, s)
}

// Frame is the red frame of this Mac.
type Frame struct {
	mu    sync.Mutex
	wins  []objc.ID
	ids   map[uint32]bool
	shown bool
}

// NewFrame makes the frame; its windows are made at its first Show, on the displays there are then.
func NewFrame() *Frame { return &Frame{ids: map[uint32]bool{}} }

// Has says whether a window of the window list is one of the frame's (screen.Mac lets clicks through them).
func (f *Frame) Has(id uint32) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.ids[id]
}

// window makes one borderless window at a rectangle of Quartz's points.
func window(r, main image.Rectangle, bg objc.ID) objc.ID {
	c := Cocoa(r, main)
	w := objc.ID(objc.GetClass("NSWindow")).Send(selAlloc)
	w = w.Send(selInitWindow, nsRect{c[0], c[1], c[2], c[3]}, uint(nsBorderless), uint(nsBackingBuffered), false)
	w.Send(selSetReleasedWhenClosed, false)
	w.Send(selSetLevel, nsScreenSaverLevel)
	w.Send(selSetIgnoresMouseEvents, true)
	w.Send(selSetOpaque, true)
	w.Send(selSetHasShadow, false)
	w.Send(selSetCollectionBehavior, uint(nsAllSpacesStationary))
	w.Send(selSetBackgroundColor, bg)
	w.Send(selSetTitle, nsString(FrameTitle))
	return w
}

// build makes the frame's windows for the displays now; on the main thread.
func (f *Frame) build() error {
	ds, err := screen.MacDisplays()
	if err != nil {
		return err
	}
	var main image.Rectangle
	for _, d := range ds {
		if d.Main {
			main = d.Bounds
		}
	}
	if main.Empty() {
		return errors.New("macOS names no main display")
	}
	red := objc.ID(objc.GetClass("NSColor")).Send(selColorWithSRGB, 0.86, 0.13, 0.13, 1.0)
	var wins []objc.ID
	for _, d := range ds {
		for _, r := range Strips(d.Bounds) {
			wins = append(wins, window(r, main, red))
		}
	}
	// The label, under the menu bar: its height is what the main screen keeps out of its visible part at the top.
	label := objc.ID(objc.GetClass("NSTextField")).Send(selLabelWithString, nsString(FrameLabel))
	label.Send(selSetFont, objc.ID(objc.GetClass("NSFont")).Send(selBoldSystemFontOfSize, 13.0))
	label.Send(selSetTextColor, objc.ID(objc.GetClass("NSColor")).Send(selWhiteColor))
	label.Send(selSetDrawsBackground, false)
	size := objc.Send[nsSize](label, selFittingSize)
	menuBar := 24
	if scr := objc.ID(objc.GetClass("NSScreen")).Send(selMainScreen); scr != 0 {
		fr, vis := objc.Send[nsRect](scr, selFrame), objc.Send[nsRect](scr, selVisibleFrame)
		if top := fr.Y + fr.H - (vis.Y + vis.H); top > 0 && top < 100 {
			menuBar = int(top + 0.5)
		}
	}
	lw := window(LabelAt(main, image.Pt(int(size.W)+16, int(size.H)+6), menuBar), main, red)
	lw.Send(selSetContentView, label)
	wins = append(wins, lw)
	ids := map[uint32]bool{}
	for _, w := range wins {
		ids[uint32(objc.Send[int](w, selWindowNumber))] = true
	}
	f.mu.Lock()
	old := f.wins
	f.wins, f.ids = wins, ids
	f.mu.Unlock()
	for _, w := range old { // made with alloc and not released when closed: let go of here
		w.Send(selClose)
		w.Send(selRelease)
	}
	return nil
}

// Show shows the frame, made anew for the displays there are now.
func (f *Frame) Show() error {
	if !Running() {
		return errNoMainThread
	}
	var err error
	Sync(func() {
		if err = f.build(); err != nil {
			return
		}
		f.mu.Lock()
		wins := f.wins
		f.shown = true
		f.mu.Unlock()
		for _, w := range wins {
			w.Send(selOrderFrontRegardless)
			// windowNumber is set once a window is on the screen: read it again for the list.
		}
		ids := map[uint32]bool{}
		for _, w := range wins {
			ids[uint32(objc.Send[int](w, selWindowNumber))] = true
		}
		f.mu.Lock()
		f.ids = ids
		f.mu.Unlock()
	})
	return err
}

// orderOut takes the frame's windows off the screen; on the main thread.
func (f *Frame) orderOut() {
	f.mu.Lock()
	wins := f.wins
	f.mu.Unlock()
	for _, w := range wins {
		w.Send(selOrderOut, objc.ID(0))
	}
}

// Hide takes the frame away.
func (f *Frame) Hide() {
	if !Running() {
		return
	}
	f.mu.Lock()
	f.shown = false
	f.mu.Unlock()
	Sync(f.orderOut)
}

// hideWait is how long Hidden waits at most for the window server to take the frame away.
const hideWait = 500 * time.Millisecond

// Hidden hides the frame for the moment of a capture and gives what shows it again: it waits until the window server
// lists none of its windows on the screen, and a moment more for the screen to be drawn without them.
func (f *Frame) Hidden() func() {
	f.mu.Lock()
	shown := f.shown
	f.mu.Unlock()
	if !shown || !Running() {
		return func() {}
	}
	Sync(f.orderOut)
	for end := time.Now().Add(hideWait); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		listed, err := screen.MacListed()
		if err != nil {
			break
		}
		gone := true
		for _, id := range listed {
			if f.Has(id) {
				gone = false
				break
			}
		}
		if gone {
			break
		}
	}
	time.Sleep(40 * time.Millisecond)
	return func() {
		f.mu.Lock()
		again := f.shown
		wins := f.wins
		f.mu.Unlock()
		if !again {
			return
		}
		Sync(func() {
			for _, w := range wins {
				w.Send(selOrderFrontRegardless)
			}
		})
	}
}
