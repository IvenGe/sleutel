//go:build linux && x11test

// Package testwin draws the test windows of the tests that need an X server (the build tag x11test, under xvfb-run):
// plain windows of one colour, with the app name, title and process the test gives, drawn through xgb by the test
// itself, as any program could draw them. It is built only for those tests.
package testwin

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"math/bits"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/randr"
	"github.com/jezek/xgb/shape"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/xconn"
)

// kept holds one connection to each X server the tests dial, open for the whole run.
var (
	keptMu sync.Mutex
	kept   = map[string]bool{}
)

// An X is the test's own connection to the X server of DISPLAY.
type X struct {
	C      *xgb.Conn
	Screen *xproto.ScreenInfo
	red    uint32
	green  uint32
	blue   uint32

	evOnce sync.Once
	events chan xgb.Event
}

// Dial connects to the X server of DISPLAY; the test fails without one (these tests run only under xvfb-run).
func Dial(t *testing.T) *X {
	t.Helper()
	if os.Getenv("DISPLAY") == "" {
		t.Fatal("the tests of the tag x11test run under xvfb-run, with DISPLAY set")
	}
	// An X server starts again when its last client leaves (between two tests), and a connection that meets it half
	// done fails: one connection stays open for the whole run.
	keptMu.Lock()
	if d := os.Getenv("DISPLAY"); !kept[d] {
		if _, err := xgb.NewConn(); err == nil {
			kept[d] = true
		}
	}
	keptMu.Unlock()
	c, err := xgb.NewConn()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	s := xproto.Setup(c).DefaultScreen(c)
	x := &X{C: c, Screen: s}
	for _, d := range s.AllowedDepths {
		for _, v := range d.Visuals {
			if v.VisualId == s.RootVisual {
				x.red, x.green, x.blue = v.RedMask, v.GreenMask, v.BlueMask
			}
		}
	}
	return x
}

// Bounds is the screen.
func (x *X) Bounds() image.Rectangle {
	return image.Rect(0, 0, int(x.Screen.WidthInPixels), int(x.Screen.HeightInPixels))
}

func part(v uint8, mask uint32) uint32 {
	n := bits.OnesCount32(mask)
	return (uint32(v) * (1<<n - 1) / 255) << bits.TrailingZeros32(mask)
}

// Pixel is a colour as a pixel of this screen's format.
func (x *X) Pixel(c color.RGBA) uint32 {
	return part(c.R, x.red) | part(c.G, x.green) | part(c.B, x.blue)
}

// A Spec is a test window: where, its colour, and what it says of itself (no WM_CLASS for an empty Instance, no
// _NET_WM_PID for 0).
type Spec struct {
	Rect            image.Rectangle
	Color           color.RGBA
	Instance, Class string
	Title           string
	PID             int
}

func (x *X) atom(t *testing.T, name string) xproto.Atom {
	r, err := xproto.InternAtom(x.C, false, uint16(len(name)), name).Reply()
	if err != nil {
		t.Fatal(err)
	}
	return r.Atom
}

// Window draws a test window and waits until the server has it on the screen; it is gone when the test ends.
func (x *X) Window(t *testing.T, s Spec) xproto.Window {
	t.Helper()
	w, err := xproto.NewWindowId(x.C)
	if err != nil {
		t.Fatal(err)
	}
	r := s.Rect
	if err := xproto.CreateWindowChecked(x.C, x.Screen.RootDepth, w, x.Screen.Root, int16(r.Min.X), int16(r.Min.Y), uint16(r.Dx()), uint16(r.Dy()), 0,
		xproto.WindowClassInputOutput, x.Screen.RootVisual, xproto.CwBackPixel, []uint32{x.Pixel(s.Color)}).Check(); err != nil {
		t.Fatal(err)
	}
	if s.Instance != "" {
		class := s.Instance + "\x00" + s.Class + "\x00"
		xproto.ChangeProperty(x.C, xproto.PropModeReplace, w, xproto.AtomWmClass, xproto.AtomString, 8, uint32(len(class)), []byte(class))
	}
	if s.Title != "" {
		xproto.ChangeProperty(x.C, xproto.PropModeReplace, w, x.atom(t, "_NET_WM_NAME"), x.atom(t, "UTF8_STRING"), 8, uint32(len(s.Title)), []byte(s.Title))
	}
	if s.PID > 0 {
		b := make([]byte, 4)
		xgb.Put32(b, uint32(s.PID))
		xproto.ChangeProperty(x.C, xproto.PropModeReplace, w, x.atom(t, "_NET_WM_PID"), xproto.AtomCardinal, 32, 1, b)
	}
	xproto.MapWindow(x.C, w)
	xproto.ConfigureWindow(x.C, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
	x.Sync()
	t.Cleanup(func() { xproto.DestroyWindow(x.C, w); x.Sync() })
	return w
}

// Backdrop covers the whole screen with one colour, below every window the test draws after it: an X server without a
// desktop shows a pattern of its own.
func (x *X) Backdrop(t *testing.T, c color.RGBA) xproto.Window {
	return x.Window(t, Spec{Rect: x.Bounds(), Color: c, Instance: "backdrop", Class: "Backdrop"})
}

// Select asks for events of a test window (xproto.EventMask…): they come on Events, as an app of the person's gets them.
func (x *X) Select(t *testing.T, w xproto.Window, mask uint32) {
	t.Helper()
	if err := xproto.ChangeWindowAttributesChecked(x.C, w, xproto.CwEventMask, []uint32{mask}).Check(); err != nil {
		t.Fatal(err)
	}
}

// Events gives every event the test's connection gets, in the order the server sent them: those of the windows it
// selected, and the changes of the keyboard map, which the server tells every connection.
func (x *X) Events() <-chan xgb.Event {
	x.evOnce.Do(func() {
		x.events = make(chan xgb.Event, 4096)
		go func() {
			defer close(x.events)
			for {
				ev, err := x.C.WaitForEvent()
				if ev == nil && err == nil {
					return
				}
				if ev != nil {
					x.events <- ev
				}
			}
		}()
	})
	return x.events
}

// Focus gives a test window the keyboard, as a window manager does when the person clicks it.
func (x *X) Focus(t *testing.T, w xproto.Window) {
	t.Helper()
	if err := xproto.SetInputFocusChecked(x.C, xproto.InputFocusPointerRoot, w, xproto.TimeCurrentTime).Check(); err != nil {
		t.Fatal(err)
	}
}

// Sync waits until the server has done everything the test asked.
func (x *X) Sync() { xproto.GetInputFocus(x.C).Reply() }

// Server starts an X server of its own for the test, of a given depth, and gives its DISPLAY; it ends with the test.
// The test is skipped where there is no Xvfb.
func Server(t *testing.T, w, h, depth int) string {
	t.Helper()
	d, stop, err := Start(w, h, depth)
	if errors.Is(err, exec.ErrNotFound) {
		t.Skip("no Xvfb here")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stop)
	return d
}

// Start starts an X server of its own (Xvfb) of a size and depth, and gives its DISPLAY and what ends it. A package
// whose tests draw over the whole screen runs them on one of these, so that they do not cover the windows of another
// package's tests, which go test runs at the same time on the X server of xvfb-run. A display number another test took
// meanwhile makes it try the next.
func Start(w, h, depth int) (string, func(), error) {
	bin, err := exec.LookPath("Xvfb")
	if err != nil {
		return "", nil, err
	}
	var why string
	for n := 1000 + os.Getpid()%500; n < 2000; n++ { // well above the numbers xvfb-run -a takes, many of which stay locked
		d := strconv.Itoa(n)
		if _, err := os.Stat("/tmp/.X" + d + "-lock"); err == nil {
			continue
		}
		// -noreset: the server keeps going when the test's last connection closes, as between two of its steps.
		cmd := exec.Command(bin, ":"+d, "-screen", "0", strconv.Itoa(w)+"x"+strconv.Itoa(h)+"x"+strconv.Itoa(depth), "-nolisten", "tcp", "-noreset")
		var said bytes.Buffer
		cmd.Stderr = &said
		if err := cmd.Start(); err != nil {
			return "", nil, err
		}
		ended := make(chan struct{})
		go func() { cmd.Wait(); close(ended) }()
		up := false
		for end := time.Now().Add(10 * time.Second); !up && time.Now().Before(end); {
			select {
			case <-ended:
				end = time.Now()
			case <-time.After(50 * time.Millisecond):
				if c, err := xgb.NewConnDisplay(":" + d); err == nil {
					c.Close()
					up = true
				}
			}
		}
		// Ended with SIGTERM, so that Xvfb removes its lock file and socket: one killed outright leaves them, and
		// keeps the number taken for every later run.
		stop := func() {
			cmd.Process.Signal(syscall.SIGTERM)
			select {
			case <-ended:
			case <-time.After(3 * time.Second):
				cmd.Process.Kill()
				<-ended
			}
		}
		if !up {
			stop()
			why = lastLines(said.String())
			continue
		}
		return ":" + d, stop, nil
	}
	return "", nil, fmt.Errorf("no Xvfb at depth %d could be started: %s", depth, why)
}

func lastLines(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.Join(lines[max(0, len(lines)-3):], " / ")
}

// Remap changes the keyboard map n times from another program, as setxkbmap, xmodmap or a program's own typing of a
// character the map lacks do, and puts it back: the server tells every connection of each change. That program reads
// the events it gets itself, so that it is not the one that stops.
func Remap(t *testing.T, n int) {
	t.Helper()
	c, err := xgb.NewConn()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	go xconn.Drain(c)
	code := xproto.Setup(c).MaxKeycode
	r, err := xproto.GetKeyboardMapping(c, code, 1).Reply()
	if err != nil {
		t.Fatal(err)
	}
	was := r.Keysyms
	syms := make([]xproto.Keysym, r.KeysymsPerKeycode)
	for i := 0; i < n; i++ {
		syms[0] = xproto.Keysym(0x1000000 + i%2)
		xproto.ChangeKeyboardMapping(c, 1, code, r.KeysymsPerKeycode, syms)
		if i%500 == 499 {
			xproto.GetInputFocus(c).Reply()
		}
	}
	if err := xproto.ChangeKeyboardMappingChecked(c, 1, code, r.KeysymsPerKeycode, was).Check(); err != nil {
		t.Fatal(err)
	}
}

// ClickThrough gives a test window an empty input shape, as an overlay, a dimmer or a notification bubble has: it
// shows, and every click goes through it to the window below.
func (x *X) ClickThrough(t *testing.T, w xproto.Window) {
	t.Helper()
	if !xconn.Shape(x.C) {
		t.Skip("this X server has no SHAPE extension")
	}
	if err := shape.RectanglesChecked(x.C, shape.SoSet, shape.SkInput, xproto.ClipOrderingUnsorted, w, 0, 0, nil).Check(); err != nil {
		t.Fatal(err)
	}
	x.Sync()
}

// Resize gives the screen another size, as a monitor plugged in or out or another resolution does (RandR): the
// monitor's output is turned off first, so that any size within the server's range fits.
func (x *X) Resize(t *testing.T, w, h int) {
	t.Helper()
	if !xconn.Extension(x.C, "RANDR") {
		t.Skip("this X server has no RandR")
	}
	if _, err := randr.QueryVersion(x.C, 1, 5).Reply(); err != nil {
		t.Fatal(err)
	}
	root := x.Screen.Root
	res, err := randr.GetScreenResourcesCurrent(x.C, root).Reply()
	if err != nil {
		t.Fatal(err)
	}
	for _, crtc := range res.Crtcs {
		if _, err := randr.SetCrtcConfig(x.C, crtc, 0, res.ConfigTimestamp, 0, 0, 0, randr.RotationRotate0, nil).Reply(); err != nil {
			t.Fatal(err)
		}
	}
	// 96 dots an inch, in millimetres.
	if err := randr.SetScreenSizeChecked(x.C, root, uint16(w), uint16(h), uint32(w*254/960), uint32(h*254/960)).Check(); err != nil {
		t.Fatal(err)
	}
	x.Sync()
}
