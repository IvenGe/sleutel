//go:build darwin && mactest

// The test windows and the main thread of the Mac's tests (doc.go). A test binary's TestMain hands its tests to Main,
// which runs them on a goroutine while AppKit's event loop runs on the main thread (internal/ui/mac), as in the client.
package mactest

import (
	"image"
	"os"
	"runtime"
	"testing"
	"time"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui/mac"
)

func init() { runtime.LockOSThread() }

// Main runs the tests with AppKit's event loop on the main thread, and ends the binary with their result.
func Main(m *testing.M) {
	mac.Main(func() { os.Exit(m.Run()) })
}

var (
	selAlloc                 = objc.RegisterName("alloc")
	selInitWindow            = objc.RegisterName("initWithContentRect:styleMask:backing:defer:")
	selInitFrame             = objc.RegisterName("initWithFrame:")
	selSetTitle              = objc.RegisterName("setTitle:")
	selSetBackgroundColor    = objc.RegisterName("setBackgroundColor:")
	selSetLevel              = objc.RegisterName("setLevel:")
	selSetReleasedWhenClosed = objc.RegisterName("setReleasedWhenClosed:")
	selSetContentView        = objc.RegisterName("setContentView:")
	selMakeKeyAndOrderFront  = objc.RegisterName("makeKeyAndOrderFront:")
	selMakeFirstResponder    = objc.RegisterName("makeFirstResponder:")
	selOrderFrontRegardless  = objc.RegisterName("orderFrontRegardless")
	selClose                 = objc.RegisterName("close")
	selWindowNumber          = objc.RegisterName("windowNumber")
	selString                = objc.RegisterName("string")
	selUTF8String            = objc.RegisterName("UTF8String")
	selStringWithUTF8        = objc.RegisterName("stringWithUTF8String:")
	selColorWithSRGB         = objc.RegisterName("colorWithSRGBRed:green:blue:alpha:")
	selSharedApplication     = objc.RegisterName("sharedApplication")
	selActivate              = objc.RegisterName("activateIgnoringOtherApps:")
	selSetRichText           = objc.RegisterName("setRichText:")
	selSetDrawsBackground    = objc.RegisterName("setDrawsBackground:")
	selIsKeyWindow           = objc.RegisterName("isKeyWindow")
)

// nsTitled is NSWindowStyleMaskTitled: only a window with a title bar (or a resize bar) can become the key window
// (NSWindow.canBecomeKeyWindow), and only the key window gets the keyboard.
const nsTitled = 1

type nsRect struct{ X, Y, W, H float64 }

// A Window is a test window of the test binary's own: one colour, a title, and a text view that keeps what is typed.
type Window struct {
	ID     uint32
	Bounds image.Rectangle // in Quartz's points
	win    objc.ID
	text   objc.ID
}

// Open makes a titled window of a colour whose content is a rectangle of Quartz's points on the main display (its title
// bar above it), in front, with the keyboard where the runner lets the test binary be the active app; it closes when
// the test ends.
func Open(t *testing.T, at image.Rectangle, r, g, b float64, title string) *Window {
	t.Helper()
	if !mac.Running() {
		t.Fatal("the tests do not run with AppKit's event loop: TestMain must call mactest.Main")
	}
	ds, err := screen.MacDisplays()
	if err != nil {
		t.Fatal(err)
	}
	var main image.Rectangle
	for _, d := range ds {
		if d.Main {
			main = d.Bounds
		}
	}
	w := &Window{Bounds: at}
	mac.Sync(func() {
		c := mac.Cocoa(at, main)
		w.win = objc.ID(objc.GetClass("NSWindow")).Send(selAlloc).Send(selInitWindow, nsRect{c[0], c[1], c[2], c[3]}, uint(nsTitled), uint(2), false)
		w.win.Send(selSetReleasedWhenClosed, false)
		w.win.Send(selSetTitle, objc.ID(objc.GetClass("NSString")).Send(selStringWithUTF8, title))
		w.win.Send(selSetLevel, 3) // floating: over the runner's other windows; MacFocus finds it by its frame
		w.win.Send(selSetBackgroundColor, objc.ID(objc.GetClass("NSColor")).Send(selColorWithSRGB, r, g, b, 1.0))
		w.text = objc.ID(objc.GetClass("NSTextView")).Send(selAlloc).Send(selInitFrame, nsRect{0, 0, c[2], c[3]})
		w.text.Send(selSetRichText, false)
		w.text.Send(selSetDrawsBackground, false)
		w.win.Send(selSetContentView, w.text)
		objc.ID(objc.GetClass("NSApplication")).Send(selSharedApplication).Send(selActivate, true)
		w.win.Send(selMakeKeyAndOrderFront, objc.ID(0))
		w.win.Send(selOrderFrontRegardless)
		w.win.Send(selMakeFirstResponder, w.text)
		w.ID = uint32(objc.Send[int](w.win, selWindowNumber))
	})
	time.Sleep(300 * time.Millisecond) // the window server draws it
	t.Cleanup(func() { mac.Sync(func() { w.win.Send(selClose) }) })
	return w
}

// NeedKeyboard skips a test whose window did not become the key window: the runner did not let the test binary be the
// active app, so neither typing nor the stop key nor the focus can be shown with it there.
func (w *Window) NeedKeyboard(t *testing.T) {
	t.Helper()
	var key bool
	mac.Sync(func() { key = objc.Send[bool](w.win, selIsKeyWindow) })
	if !key {
		t.Skip("the test window did not become the key window: this runner does not let the test binary be the active app")
	}
}

// Text is what was typed into the window's text view.
func (w *Window) Text() string {
	var s string
	mac.Sync(func() {
		ns := w.text.Send(selString)
		s = objc.Send[string](ns, selUTF8String)
	})
	return s
}

// Middle is the middle of the window, in Quartz's points.
func (w *Window) Middle() image.Point {
	return image.Pt((w.Bounds.Min.X+w.Bounds.Max.X)/2, (w.Bounds.Min.Y+w.Bounds.Max.Y)/2)
}

// NeedScreen skips a test where macOS does not let this test binary record the screen; NeedInput where it does not
// let it use the mouse and keyboard. A runner that grants neither shows only that the calls build and start.
func NeedScreen(t *testing.T) {
	t.Helper()
	if w := mac.Grants().ScreenWords(); w != "" {
		t.Skip("this runner does not let the test record the screen: " + w)
	}
}

func NeedInput(t *testing.T) {
	t.Helper()
	g := mac.Grants()
	if !g.Read || !g.PostEvents || !g.Trusted {
		t.Skip("this runner does not let the test use the mouse and keyboard (Accessibility)")
	}
}
