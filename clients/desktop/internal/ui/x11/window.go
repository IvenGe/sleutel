//go:build linux

package x11

import (
	"context"
	"errors"
	"fmt"
	"image"
	"os"
	"sync"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"

	"sleutel/client/internal/app"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// sentEvent is an event of xgb with the flag xgb drops: whether a program sent it with SendEvent.
type sentEvent struct {
	xgb.Event
	Sent bool
}

func init() {
	// xgb reads the SendEvent flag off the first byte and forgets it; the client must know it for the events that
	// could answer its windows.
	for _, n := range []int{xproto.KeyPress, xproto.ButtonPress, xproto.ButtonRelease, xproto.MotionNotify, xproto.EnterNotify} {
		orig := xgb.NewEventFuncs[n]
		xgb.NewEventFuncs[n] = func(buf []byte) xgb.Event { return sentEvent{orig(buf), buf[0]&0x80 != 0} }
	}
}

// Keysyms the windows read.
const (
	symTab        = 0xff09
	symLeftTab    = 0xfe20
	symReturn     = 0xff0d
	symKPEnter    = 0xff8d
	symEscape     = 0xff1b
	symSpace      = 0x20
	symUp         = 0xff52
	symDown       = 0xff54
	symPrior      = 0xff55
	symNext       = 0xff56
	symHome       = 0xff50
	symEnd        = 0xff57
	shiftMask     = 1
	settleTimeout = 300 * time.Millisecond // how long a press waits for its raw event on the other connection
)

var symNames = map[uint32]string{symTab: "Tab", symLeftTab: "ISO_Left_Tab", symReturn: "Return", symKPEnter: "KP_Enter", symEscape: "Escape", symSpace: "space",
	symUp: "Up", symDown: "Down", symPrior: "Prior", symNext: "Next", symHome: "Home", symEnd: "End"}

// A Place is a button of a window as the test hook learns it: its label and where it is on the screen.
type Place struct {
	Label string
	X, Y  int
	W, H  int
}

// Shown says that a window of the client's own is up: its id, title and buttons, for the test hook.
type Shown struct {
	Window  uint32
	Title   string
	Buttons []Place
}

// A Display is the client's connection to the X server: its own windows, and the stop key.
type Display struct {
	c      *xgb.Conn
	w      *wire
	screen *xproto.ScreenInfo
	fonts  *fonts
	atoms  map[string]xproto.Atom
	syms   map[xproto.Keycode][]uint32
	escape []xproto.Keycode

	// OnShown is told of every window when it is up (the test hook only).
	OnShown func(Shown)

	mu      sync.Mutex
	windows map[xproto.Window]chan xgb.Event
	raws    map[chan Raw]bool
	devs    []device
	stop    func()
	lastKey time.Time
}

// Open connects to the X server of DISPLAY (XWayland too) and checks that it can draw the windows and tell real
// input from a program's: XInput 2.2, and pictures of 32 bits a pixel in the server's byte order.
func Open() (*Display, error) {
	name := os.Getenv("DISPLAY")
	if name == "" {
		return nil, errors.New("no X display")
	}
	f, err := loadFonts()
	if err != nil {
		return nil, err
	}
	w, err := dialWire(name)
	if err != nil {
		return nil, err
	}
	if err := w.openXI(); err != nil {
		w.Close()
		return nil, err
	}
	devs, err := w.devices()
	if err != nil {
		w.Close()
		return nil, err
	}
	if err := w.selectRaw(); err != nil {
		w.Close()
		return nil, err
	}
	c, err := xgb.NewConnDisplay(name)
	if err != nil {
		w.Close()
		return nil, err
	}
	setup := xproto.Setup(c)
	s := setup.DefaultScreen(c)
	ok := setup.ImageByteOrder == xproto.ImageOrderLSBFirst
	for _, pf := range setup.PixmapFormats {
		if pf.Depth == s.RootDepth && pf.BitsPerPixel != 32 {
			ok = false
		}
	}
	if !ok || (s.RootDepth != 24 && s.RootDepth != 32) {
		c.Close()
		w.Close()
		return nil, fmt.Errorf("this X server's pictures (depth %d) are not of a kind the client can draw", s.RootDepth)
	}
	d := &Display{c: c, w: w, screen: s, fonts: f, atoms: map[string]xproto.Atom{}, windows: map[xproto.Window]chan xgb.Event{}, raws: map[chan Raw]bool{}, devs: devs}
	for _, a := range []string{"WM_PROTOCOLS", "WM_DELETE_WINDOW", "_NET_WM_NAME", "UTF8_STRING", "_NET_WM_PID", "_NET_WM_WINDOW_TYPE", "_NET_WM_WINDOW_TYPE_DIALOG", "_NET_WM_STATE", "_NET_WM_STATE_ABOVE", "WM_CLASS", "_NET_ACTIVE_WINDOW"} {
		r, err := xproto.InternAtom(c, false, uint16(len(a)), a).Reply()
		if err != nil {
			d.Close()
			return nil, err
		}
		d.atoms[a] = r.Atom
	}
	if err := d.readKeymap(); err != nil {
		d.Close()
		return nil, err
	}
	go d.events()
	go d.rawEvents()
	return d, nil
}

func (d *Display) Close() {
	d.c.Close()
	d.w.Close()
}

func (d *Display) readKeymap() error {
	setup := xproto.Setup(d.c)
	first, n := setup.MinKeycode, int(setup.MaxKeycode)-int(setup.MinKeycode)+1
	r, err := xproto.GetKeyboardMapping(d.c, first, byte(n)).Reply()
	if err != nil {
		return err
	}
	per := int(r.KeysymsPerKeycode)
	d.syms = map[xproto.Keycode][]uint32{}
	d.escape = nil
	for i := 0; i < n; i++ {
		code := xproto.Keycode(int(first) + i)
		for j := 0; j < per; j++ {
			sym := uint32(r.Keysyms[i*per+j])
			d.syms[code] = append(d.syms[code], sym)
			if j == 0 && sym == symEscape {
				d.escape = append(d.escape, code)
			}
		}
	}
	return nil
}

func (d *Display) symOf(code xproto.Keycode, state uint16) string {
	syms := d.syms[code]
	if len(syms) == 0 {
		return ""
	}
	sym := syms[0]
	if state&shiftMask != 0 && sym == symTab {
		sym = symLeftTab
	}
	return symNames[sym]
}

// events hands each event of xgb to the window it is for; a key of the root window is the stop key.
func (d *Display) events() {
	for {
		ev, err := d.c.WaitForEvent()
		if ev == nil && err == nil {
			return
		}
		if ev == nil {
			continue
		}
		var win xproto.Window
		inner := ev
		if s, ok := ev.(sentEvent); ok {
			inner = s.Event
		}
		switch e := inner.(type) {
		case xproto.KeyPressEvent:
			if e.Event == d.screen.Root {
				d.stopKey()
				continue
			}
			win = e.Event
		case xproto.ButtonPressEvent:
			win = e.Event
		case xproto.ButtonReleaseEvent:
			win = e.Event
		case xproto.MotionNotifyEvent:
			win = e.Event
		case xproto.EnterNotifyEvent:
			win = e.Event
		case xproto.ExposeEvent:
			win = e.Window
		case xproto.VisibilityNotifyEvent:
			win = e.Window
		case xproto.ClientMessageEvent:
			win = e.Window
		case xproto.ConfigureNotifyEvent:
			win = e.Window
		case xproto.MappingNotifyEvent:
			d.readKeymap()
			continue
		default:
			continue
		}
		d.mu.Lock()
		ch := d.windows[win]
		d.mu.Unlock()
		if ch != nil {
			select {
			case ch <- ev:
			default:
			}
		}
	}
}

// rawEvents hands the raw events of XInput2 to every window; a change of the devices reads them again.
func (d *Display) rawEvents() {
	for b := range d.w.events {
		r, ok := parseRaw(d.w.xi, b)
		if !ok {
			continue
		}
		if r.Type == xiHierarchyChanged {
			go func() {
				if ds, err := d.w.devices(); err == nil {
					d.mu.Lock()
					d.devs = ds
					d.mu.Unlock()
				}
			}()
		}
		d.mu.Lock()
		for ch := range d.raws {
			select {
			case ch <- r:
			default:
			}
		}
		d.mu.Unlock()
	}
}

func (d *Display) stopKey() {
	d.mu.Lock()
	fn := d.stop
	repeat := time.Since(d.lastKey) < 500*time.Millisecond
	d.lastKey = time.Now()
	d.mu.Unlock()
	if fn != nil && !repeat {
		go fn()
	}
}

// GrabStopKey takes Ctrl+Alt+Shift+Esc on the root window, whatever Caps Lock and Num Lock are, and calls stop when
// it is pressed. It fails when another program holds that key.
func (d *Display) GrabStopKey(stop func()) error {
	d.mu.Lock()
	d.stop = stop
	d.mu.Unlock()
	if len(d.escape) == 0 {
		return errors.New("this keyboard has no Esc key")
	}
	base := uint16(xproto.ModMaskControl | xproto.ModMask1 | xproto.ModMaskShift)
	for _, code := range d.escape {
		for _, extra := range []uint16{0, xproto.ModMaskLock, xproto.ModMask2, xproto.ModMaskLock | xproto.ModMask2} {
			if err := xproto.GrabKeyChecked(d.c, true, d.screen.Root, base|extra, code, xproto.GrabModeAsync, xproto.GrabModeAsync).Check(); err != nil {
				return fmt.Errorf("another program holds Ctrl+Alt+Shift+Esc (%v)", err)
			}
		}
	}
	return nil
}

// Ask shows the question about a command and gives the person's answer; No when ctx ends first (Stop in the page,
// or the question's time: the caller tells which).
func (d *Display) Ask(ctx context.Context, q ui.Question) terms.Answer {
	switch d.show(ctx, "Sleutel client: question", askDialog(q), q.Timeout) {
	case 0:
		return terms.Once
	case 1:
		if len(q.Buttons) == 3 {
			return terms.Chat
		}
	}
	return terms.No
}

// Confirm shows a yes-or-no window; Yes counts only from the person's own press.
func (d *Display) Confirm(ctx context.Context, c ui.Confirmation) bool {
	return d.show(ctx, "Sleutel client", confirmDialog(c), 0) == 0
}

func (d *Display) prop(win xproto.Window, name, typ string, format byte, data []byte) {
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, win, d.atoms[name], d.atoms[typ], format, uint32(len(data))/uint32(format/8), data)
}

func atomsData(as ...xproto.Atom) []byte {
	b := make([]byte, 4*len(as))
	for i, a := range as {
		xgb.Put32(b[i*4:], uint32(a))
	}
	return b
}

// show runs one window until a button is chosen (its index) or ctx ends (-1).
func (d *Display) show(ctx context.Context, title string, dl Dialog, timeout time.Duration) int {
	deadline := time.Time{}
	if timeout > 0 {
		deadline = time.Now().Add(timeout)
	}
	left := func() int {
		if deadline.IsZero() {
			return -1
		}
		return max(0, int(time.Until(deadline).Round(time.Second)/time.Second))
	}
	focus := keyFocus{focus: dl.Default}
	pressed, scroll := -1, 0
	gate := &Gate{}
	d.mu.Lock()
	gate.Devices(d.devs)
	d.mu.Unlock()
	lay := d.fonts.draw(dl, focus.focus, pressed, scroll, left(), false)
	wid, err := xproto.NewWindowId(d.c)
	if err != nil {
		return -1
	}
	gc, err := xproto.NewGcontextId(d.c)
	if err != nil {
		return -1
	}
	size := lay.img.Bounds().Size()
	sw, sh := int(d.screen.WidthInPixels), int(d.screen.HeightInPixels)
	x, y := max(0, (sw-size.X)/2), max(0, (sh-size.Y)/3)
	evs := make(chan xgb.Event, 64)
	raws := make(chan Raw, 256)
	d.mu.Lock()
	d.windows[wid] = evs
	d.raws[raws] = true
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		delete(d.windows, wid)
		delete(d.raws, raws)
		d.mu.Unlock()
		xproto.FreeGC(d.c, gc)
		xproto.DestroyWindow(d.c, wid)
		d.c.Sync()
	}()
	mask := uint32(xproto.EventMaskExposure | xproto.EventMaskButtonPress | xproto.EventMaskButtonRelease | xproto.EventMaskKeyPress |
		xproto.EventMaskPointerMotion | xproto.EventMaskEnterWindow | xproto.EventMaskVisibilityChange | xproto.EventMaskStructureNotify)
	if err := xproto.CreateWindowChecked(d.c, d.screen.RootDepth, wid, d.screen.Root, int16(x), int16(y), uint16(size.X), uint16(size.Y), 0,
		xproto.WindowClassInputOutput, d.screen.RootVisual, xproto.CwBackPixel|xproto.CwEventMask, []uint32{d.screen.WhitePixel, mask}).Check(); err != nil {
		return -1
	}
	xproto.CreateGC(d.c, gc, xproto.Drawable(wid), 0, nil)
	d.prop(wid, "_NET_WM_NAME", "UTF8_STRING", 8, []byte(title))
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, xproto.AtomWmName, xproto.AtomString, 8, uint32(len(title)), []byte(title))
	class := "sleutel-client\x00" + app.Name + "\x00"
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, xproto.AtomWmClass, xproto.AtomString, 8, uint32(len(class)), []byte(class))
	pid := make([]byte, 4)
	xgb.Put32(pid, uint32(os.Getpid()))
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, d.atoms["_NET_WM_PID"], xproto.AtomCardinal, 32, 1, pid)
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, d.atoms["_NET_WM_WINDOW_TYPE"], xproto.AtomAtom, 32, 1, atomsData(d.atoms["_NET_WM_WINDOW_TYPE_DIALOG"]))
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, d.atoms["_NET_WM_STATE"], xproto.AtomAtom, 32, 1, atomsData(d.atoms["_NET_WM_STATE_ABOVE"]))
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, d.atoms["WM_PROTOCOLS"], xproto.AtomAtom, 32, 1, atomsData(d.atoms["WM_DELETE_WINDOW"]))
	// A window of a fixed size: WM_NORMAL_HINTS with the minimum and the maximum the same.
	hints := make([]byte, 18*4)
	xgb.Put32(hints, 16|32) // PMinSize | PMaxSize
	for i, v := range []int{size.X, size.Y, size.X, size.Y} {
		xgb.Put32(hints[(5+i)*4:], uint32(v))
	}
	xproto.ChangeProperty(d.c, xproto.PropModeReplace, wid, xproto.AtomWmNormalHints, xproto.AtomWmSizeHints, 32, 18, hints)
	xproto.MapWindow(d.c, wid)
	xproto.ConfigureWindow(d.c, wid, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})

	put := func() {
		lay = d.fonts.draw(dl, focus.focus, pressed, scroll, left(), gate.ready(time.Now()))
		d.putImage(wid, gc, lay.img)
	}
	announced := false
	announce := func() {
		if announced || d.OnShown == nil {
			return
		}
		announced = true
		ox, oy := x, y
		if r, err := xproto.TranslateCoordinates(d.c, wid, d.screen.Root, 0, 0).Reply(); err == nil {
			ox, oy = int(r.DstX), int(r.DstY)
		}
		s := Shown{Window: uint32(wid), Title: dl.Title}
		for i, b := range lay.buttons {
			s.Buttons = append(s.Buttons, Place{Label: dl.Buttons[i], X: ox + b.Min.X, Y: oy + b.Min.Y, W: b.Dx(), H: b.Dy()})
		}
		d.OnShown(s)
	}
	hit := func(px, py int) int {
		for i, b := range lay.buttons {
			if (image.Point{px, py}).In(b) {
				return i
			}
		}
		return -1
	}
	type pend struct {
		kind   Kind
		t      uint32
		detail uint32
		button int
		sym    string
		at     time.Time
	}
	var pending []pend
	// Where the window is on the screen: a press counts only where the window stood when its first second began, so
	// that a program that moves the window under the person's pointer gets nothing.
	where := func() image.Point {
		if r, err := xproto.TranslateCoordinates(d.c, wid, d.screen.Root, 0, 0).Reply(); err == nil {
			return image.Point{int(r.DstX), int(r.DstY)}
		}
		return image.Point{-1 << 20, -1 << 20}
	}
	origin, visible := image.Point{}, false
	restart := func(now time.Time) {
		if visible {
			gate.Visible(false, now)
			gate.Visible(true, now)
		}
		origin = where()
		put()
	}
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	lastRaise := time.Time{}
	wasReady := false
	// act carries out a press the gate found real; it gives the chosen button, or -1.
	act := func(p pend) int {
		switch p.kind {
		case Button:
			pressed = p.button
			put()
		case Release:
			if pressed == p.button && p.button >= 0 {
				return p.button
			}
			pressed = -1
			put()
		case Key:
			if b := focus.key(dl, p.sym); b >= 0 {
				if b == dl.Default { // the keyboard can say No; only a click can allow (a program can move the focus and change the keyboard map)
					return b
				}
			}
			put()
		}
		return -1
	}
	judge := func(p pend, sent bool) (int, bool) {
		switch gate.Press(p.kind, p.t, p.detail, sent, p.at) {
		case Real:
			if p.kind != Key && where() != origin {
				restart(time.Now())
				return -1, true
			}
			// Any program may draw on any window of X11: a press on a button other than the default counts only
			// while the window shows what the client drew.
			if p.kind == Button && p.button >= 0 && p.button != dl.Default && !d.showsAsDrawn(wid, lay.img) {
				restart(time.Now())
				return -1, true
			}
			return act(p), true
		case Refused:
			if p.kind != Key && pressed >= 0 {
				pressed = -1
				put()
			}
			return -1, true
		}
		return -1, false
	}
	for {
		select {
		case <-ctx.Done():
			return -1
		case r := <-raws:
			gate.Raw(r)
			rest := pending[:0]
			for _, p := range pending {
				if b, done := judge(p, false); done {
					if b >= 0 {
						return b
					}
					continue
				}
				rest = append(rest, p)
			}
			pending = rest
		case <-tick.C:
			now := time.Now()
			rest := pending[:0]
			for _, p := range pending {
				if now.Sub(p.at) < settleTimeout {
					rest = append(rest, p)
				}
			}
			pending = rest
			if r := gate.ready(now); r != wasReady || !deadline.IsZero() {
				wasReady = r
				put()
			}
		case ev := <-evs:
			sent := false
			if s, ok := ev.(sentEvent); ok {
				ev, sent = s.Event, s.Sent
			}
			now := time.Now()
			switch e := ev.(type) {
			case xproto.ExposeEvent:
				if e.Count == 0 {
					put()
					announce()
				}
			case xproto.VisibilityNotifyEvent:
				if e.State == xproto.VisibilityUnobscured && !visible {
					origin = where()
				}
				visible = e.State == xproto.VisibilityUnobscured
				gate.Visible(visible, now)
				if e.State != xproto.VisibilityUnobscured && now.Sub(lastRaise) > 500*time.Millisecond {
					lastRaise = now
					xproto.ConfigureWindow(d.c, wid, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
				}
				put()
			case xproto.ConfigureNotifyEvent:
				if where() != origin {
					restart(now)
				}
			case xproto.EnterNotifyEvent:
				gate.Pointer(uint32(e.Time), sent)
			case xproto.MotionNotifyEvent:
				gate.Pointer(uint32(e.Time), sent)
			case xproto.ButtonPressEvent:
				if e.Detail == 4 || e.Detail == 5 { // the wheel scrolls the box: it changes nothing
					if (image.Point{int(e.EventX), int(e.EventY)}).In(lay.box) {
						scroll = scrollBy(scroll, map[xproto.Button]int{4: -3, 5: 3}[e.Detail], lay)
						put()
					}
					continue
				}
				if e.Detail != 1 {
					continue
				}
				p := pend{kind: Button, t: uint32(e.Time), button: hit(int(e.EventX), int(e.EventY)), at: now}
				if p.button < 0 {
					continue
				}
				if b, done := judge(p, sent); done {
					if b >= 0 {
						return b
					}
				} else {
					pending = append(pending, p)
				}
			case xproto.ButtonReleaseEvent:
				if e.Detail != 1 || pressed < 0 {
					continue
				}
				p := pend{kind: Release, t: uint32(e.Time), button: hit(int(e.EventX), int(e.EventY)), at: now}
				if b, done := judge(p, sent); done {
					if b >= 0 {
						return b
					}
				} else {
					pending = append(pending, p)
				}
			case xproto.KeyPressEvent:
				sym := d.symOf(e.Detail, e.State)
				switch sym {
				case "Up", "Down", "Prior", "Next", "Home", "End":
					step := map[string]int{"Up": -1, "Down": 1, "Prior": -boxRows, "Next": boxRows, "Home": -1 << 20, "End": 1 << 20}[sym]
					scroll = scrollBy(scroll, step, lay)
					put()
					continue
				case "":
					continue
				}
				p := pend{kind: Key, t: uint32(e.Time), detail: uint32(e.Detail), sym: sym, at: now}
				if b, done := judge(p, sent); done {
					if b >= 0 {
						return b
					}
				} else {
					pending = append(pending, p)
				}
			case xproto.ClientMessageEvent:
				// Closing the window through the window manager is Don't allow, which only narrows.
				if e.Format == 32 && xproto.Atom(e.Data.Data32[0]) == d.atoms["WM_DELETE_WINDOW"] {
					return dl.Default
				}
			}
		}
	}
}

// showsAsDrawn says whether the window holds the picture the client put there last (in the server's BGRX).
func (d *Display) showsAsDrawn(wid xproto.Window, img *image.RGBA) bool {
	b := img.Bounds()
	r, err := xproto.GetImage(d.c, xproto.ImageFormatZPixmap, xproto.Drawable(wid), 0, 0, uint16(b.Dx()), uint16(b.Dy()), 0xffffffff).Reply()
	if err != nil || len(r.Data) < b.Dx()*b.Dy()*4 {
		return false
	}
	for y := 0; y < b.Dy(); y++ {
		src, got := img.Pix[y*img.Stride:], r.Data[y*b.Dx()*4:]
		for x := 0; x < b.Dx(); x++ {
			if got[x*4] != src[x*4+2] || got[x*4+1] != src[x*4+1] || got[x*4+2] != src[x*4] {
				return false
			}
		}
	}
	return true
}

// ready says whether the window takes a press now: seen whole for more than the first second.
func (g *Gate) ready(now time.Time) bool { return !g.since.IsZero() && now.Sub(g.since) >= Guard }

// putImage sends the picture in strips that fit the server's longest request.
func (d *Display) putImage(wid xproto.Window, gc xproto.Gcontext, img *image.RGBA) {
	b := img.Bounds()
	w := b.Dx()
	limit := int(xproto.Setup(d.c).MaximumRequestLength)*4 - 64
	rows := max(1, min(b.Dy(), limit/(w*4)))
	for y0 := 0; y0 < b.Dy(); y0 += rows {
		h := min(rows, b.Dy()-y0)
		data := make([]byte, w*h*4)
		for y := 0; y < h; y++ {
			src := img.Pix[(y0+y)*img.Stride : (y0+y)*img.Stride+w*4]
			dst := data[y*w*4:]
			for x := 0; x < w; x++ { // RGBA to the server's BGRX
				dst[x*4], dst[x*4+1], dst[x*4+2], dst[x*4+3] = src[x*4+2], src[x*4+1], src[x*4], 0
			}
		}
		xproto.PutImage(d.c, xproto.ImageFormatZPixmap, xproto.Drawable(wid), gc, uint16(w), uint16(h), 0, int16(y0), 0, d.screen.RootDepth, data)
	}
}
