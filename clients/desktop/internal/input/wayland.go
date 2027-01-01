// The mouse and keyboard of a Wayland desktop through its RemoteDesktop portal (DESIGN device-control §2.7, §6.2, step
// P9), as GNOME and KDE give them after their own dialog: NotifyPointerMotionAbsolute on a stream the desktop shares
// with the session, NotifyPointerButton with evdev codes, NotifyPointerAxisDiscrete and NotifyKeyboardKeysym. Each
// session lives only while a batch acts, so the desktop's sharing mark shows exactly then. The device decides nothing:
// the agent decides each step by the terms first, and the desktop's no is the person's answer, which the device only
// says in its words. What is decided from given values (the codes, the keysyms, the point of a stream that a pixel of
// the desktop's screenshot is) is pure here; the session itself is the portal's (internal/portal).
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"slices"
	"sync"
	"time"

	"sleutel/client/internal/portal"
)

// The evdev codes of the mouse buttons (linux/input-event-codes.h), as NotifyPointerButton takes them.
const (
	BtnLeft   int32 = 0x110
	BtnRight  int32 = 0x111
	BtnMiddle int32 = 0x112
)

// EvdevOf is the evdev code of a button of a click.
func EvdevOf(b Button) (int32, bool) {
	switch b {
	case Left:
		return BtnLeft, true
	case Right:
		return BtnRight, true
	case Middle:
		return BtnMiddle, true
	}
	return 0, false
}

// AxisOf is how NotifyPointerAxisDiscrete scrolls a way: its axis (0 vertical, 1 horizontal) and one step's sign,
// positive down and to the right. A scroll of n notches is n steps of one: an older GNOME reads only the sign of steps.
func AxisOf(dir string) (axis uint32, step int32, ok bool) {
	switch dir {
	case "up":
		return 0, -1, true
	case "down":
		return 0, 1, true
	case "left":
		return 1, -1, true
	case "right":
		return 1, 1, true
	}
	return 0, 0, false
}

// WaylandSym is the keysym the desktop is sent for one the X11 client would press: a character's Unicode keysym is its
// keysym of its own where it has one (a Greek layout's key is Greek_alpha, not U+03B1), every other keysym itself.
func WaylandSym(s uint32) int32 {
	if s >= 0x1000100 && s <= 0x110ffff {
		if own, ok := unicodeKeysyms[rune(s-0x1000000)]; ok {
			return int32(own)
		}
	}
	return int32(s)
}

// WaylandSyms are the keysyms that type a text on a Wayland desktop, one a character (Syms, then WaylandSym).
func WaylandSyms(text string) ([]int32, error) {
	syms, err := Syms(text)
	if err != nil {
		return nil, err
	}
	out := make([]int32, len(syms))
	for i, s := range syms {
		out[i] = WaylandSym(s)
	}
	return out, nil
}

// A Stream is a screen the desktop shares with a RemoteDesktop session (Start's streams): its PipeWire node id, where it
// is and its size, both in the desktop's logical pixels.
type Stream struct {
	ID         uint32
	X, Y, W, H int32
}

// A Place is a point for NotifyPointerMotionAbsolute: the stream and the point in its logical size.
type Place struct {
	Stream uint32
	X, Y   float64
}

// shapeSlack is how much the screenshot's scale may differ across and down: a picture of whole pixels of a screen of
// logical size at 125 % rounds each way by a pixel at most.
const shapeSlack = 0.01

// PlaceOf is PlaceOn where the client cannot count the desktop's screens.
func PlaceOf(pic image.Rectangle, streams []Stream, p image.Point) (Place, error) {
	return PlaceOn(pic, streams, p, 0)
}

// errSomeScreens: the desktop shares fewer screens with the session than its screenshot shows.
var errSomeScreens = errors.New("your desktop shares other screens with Sleutel than its screenshot shows; choose every screen in its dialog")

// PlaceOn is the stream and the point of its logical size that a pixel p of the desktop's screenshot shows (pic the
// screenshot's size), on a desktop of screens screens (0 where the client cannot count them). The screenshot shows
// every screen, in pixels; the streams cover the same screens in logical pixels, so the scale is the screenshot's size
// over the size the streams cover together, the same across and down, also at 125 % or 150 %. The pixel's middle is
// the point. The person may share only some screens in the desktop's dialog: the streams must then still start where
// the desktop's layout does (0, 0, as GNOME and KDE lay screens out), be as many as the screens, and have the
// screenshot's shape; else the screenshot shows screens no stream does, and its pixels are no place. A point between
// screens of other sizes, no screen shared, and a pixel outside the screenshot are no place either.
func PlaceOn(pic image.Rectangle, streams []Stream, p image.Point, screens int) (Place, error) {
	if pic.Empty() {
		return Place{}, errors.New("Sleutel has no screenshot of this screen yet, so it cannot tell where that is; take one first")
	}
	if !p.In(pic) {
		return Place{}, fmt.Errorf("%d, %d is outside the screen (%d×%d)", p.X, p.Y, pic.Dx(), pic.Dy())
	}
	var all image.Rectangle
	shared := 0
	for _, s := range streams {
		if s.W <= 0 || s.H <= 0 {
			continue
		}
		shared++
		r := image.Rect(int(s.X), int(s.Y), int(s.X)+int(s.W), int(s.Y)+int(s.H))
		if all.Empty() {
			all = r
		} else {
			all = all.Union(r)
		}
	}
	if all.Empty() {
		return Place{}, errors.New("your desktop shared no screen with Sleutel, so it cannot tell where to point")
	}
	if all.Min != (image.Point{}) || (screens > 0 && shared != screens) {
		return Place{}, errSomeScreens
	}
	sx, sy := float64(pic.Dx())/float64(all.Dx()), float64(pic.Dy())/float64(all.Dy())
	if d := sx/sy - 1; d > shapeSlack || d < -shapeSlack {
		return Place{}, errSomeScreens
	}
	lx := float64(all.Min.X) + (float64(p.X-pic.Min.X)+0.5)/sx
	ly := float64(all.Min.Y) + (float64(p.Y-pic.Min.Y)+0.5)/sy
	for _, s := range streams {
		if s.W <= 0 || s.H <= 0 {
			continue
		}
		x, y := lx-float64(s.X), ly-float64(s.Y)
		if x >= 0 && y >= 0 && x < float64(s.W) && y < float64(s.H) {
			return Place{Stream: s.ID, X: x, Y: y}, nil
		}
	}
	return Place{}, fmt.Errorf("%d, %d is between your screens, where none shows", p.X, p.Y)
}

// A Remote is one RemoteDesktop session as the device uses it (internal/portal's): the streams it was given, the Notify
// methods, and its end on either side.
type Remote interface {
	Streams() []Stream
	Motion(stream uint32, x, y float64) error
	Button(code int32, down bool) error
	Axis(axis uint32, steps int32) error
	Keysym(sym int32, down bool) error
	// Done is closed when the session ended, the desktop's doing (the person stopped the sharing) or the client's.
	Done() <-chan struct{}
	Close() error
}

// A Starter starts a session, the desktop's dialog first where it has no choice of the person's to go by, with the
// restore token of the session before ("" for none). It gives the session and the token to keep: a token is good for one
// Start, so after a Start that did not give a new one there is none, and a session that never reached Start gives the
// one it was given back.
type Starter func(ctx context.Context, token string) (Remote, string, error)

// ErrNoSession: the device sends nothing outside a session, which a batch begins (Begin) before its first step of the
// mouse and keyboard.
var ErrNoSession = errors.New("the mouse and keyboard are not open for Sleutel now")

// ErrEnded: the desktop ended the session while Sleutel acted: the person stopped the sharing it shows.
var ErrEnded = errors.New("your desktop ended the sharing with Sleutel")

// ErrOwnWindow: a window of the client's own is open (a question, a confirmation, the pairing, Resume, the first-run
// screen), so nothing of Sleutel's is sent (§2.8, rule 1 on Wayland): the desktop's own input reaches those windows
// through XWayland as the person's would, and a click of Sleutel's could answer them.
var ErrOwnWindow = errors.New("a window of the Sleutel client is open, so Sleutel sends no input now")

// A Refused is the desktop's no to the mouse and keyboard, in the words a step's answer carries (refused-by-os, §2.7).
type Refused struct{ Words string }

func (r *Refused) Error() string { return r.Words }

// The desktop's no to the mouse and keyboard, as a step's answer says it.
const (
	DeniedWords    = "refused by your desktop: it did not let Sleutel client use the mouse and keyboard. If that was not your choice, allow Sleutel client again in your desktop's privacy settings."
	ClosedWords    = "refused by your desktop: its dialog was closed without an answer, so Sleutel did not use the mouse and keyboard."
	NoDevicesWords = "refused by your desktop: it shared the screen with Sleutel client but not the mouse and keyboard, so Sleutel did not use them."
)

// beginError says why a session did not start, in the words a step's answer carries.
func beginError(err error, timeout time.Duration) error {
	switch {
	case errors.Is(err, portal.ErrDenied):
		return &Refused{Words: DeniedWords}
	case errors.Is(err, portal.ErrEnded):
		return &Refused{Words: ClosedWords}
	case errors.Is(err, portal.ErrNoDevices):
		return &Refused{Words: NoDevicesWords}
	case errors.Is(err, portal.ErrSlow), errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("your desktop did not answer within %d seconds, so Sleutel did not use the mouse and keyboard", int(timeout.Seconds()))
	case errors.Is(err, portal.ErrMissing):
		return errors.New("your desktop has no RemoteDesktop portal, so Sleutel cannot use the mouse and keyboard here")
	case errors.Is(err, portal.ErrGone):
		return errors.New("your desktop's portal was restarted while Sleutel waited for it, so Sleutel did not use the mouse and keyboard")
	case errors.Is(err, context.Canceled):
		return err
	}
	return fmt.Errorf("your desktop did not open the mouse and keyboard for Sleutel: %w", err)
}

// A Wayland is the mouse and keyboard of a Wayland desktop. Its points are pixels of the desktop's last screenshot (the
// screen of screen.Wayland), mapped to the session's streams at each move.
type Wayland struct {
	Start Starter
	// Picture is the size of the desktop's last screenshot, whose pixels the points are in (screen.Wayland.Bounds).
	Picture func() image.Rectangle
	// Token and Keep read and keep the restore token with the terms (agent.Agent.RestoreToken, KeepRestoreToken).
	Token func() string
	Keep  func(string)
	// Timeout is how long a session's start may take, the desktop's dialog included (portal.DefaultTimeout for 0),
	// for the words of a desktop that did not answer.
	Timeout time.Duration
	// Pause is the time between two characters or chords, for an app that drops keys that come faster than a hand
	// types; 0 for none.
	Pause time.Duration
	// Busy says whether a window of the client's own is open now (ui.Showing of the desk's asker): it is asked before
	// each thing sent, and while it says yes nothing is (ErrOwnWindow). What Sleutel holds is still let go of.
	Busy func() bool
	// Screens counts the desktop's screens (the XWayland server's monitors), read as a session begins; nil or an error
	// where the client cannot count them. A session that shares fewer takes no move (PlaceOn).
	Screens func() (int, error)
	// Desk reads the keyboard the desktop types with now (its XWayland server's map, layout and Caps Lock), at each type
	// step; nil or an error where the client cannot read it (TypeSyms).
	Desk func() (XDesk, error)

	mu      sync.Mutex
	s       Remote
	ending  bool // the client is closing the session: its end is no take-over
	keys    []int32
	buttons []int32
	at      image.Point
	known   bool // at is where Sleutel put the pointer in this session (the desktop tells nobody where it is)
	screens int  // the desktop's screens when the session began; 0 where they could not be counted
	person  chan struct{}
}

func (w *Wayland) pause() {
	if w.Pause > 0 {
		time.Sleep(w.Pause)
	}
}

// Begin opens the mouse and keyboard for a batch: a session, after the desktop's dialog where it has no choice of the
// person's to go by. The restore token kept with the terms is sent, and the desktop's new one kept. A session that is
// open already is used.
func (w *Wayland) Begin(ctx context.Context) error {
	w.mu.Lock()
	if w.s != nil {
		w.mu.Unlock()
		return nil
	}
	w.mu.Unlock()
	token := ""
	if w.Token != nil {
		token = w.Token()
	}
	s, next, err := w.Start(ctx, token)
	if next != token && w.Keep != nil {
		w.Keep(next)
	}
	if err != nil {
		timeout := w.Timeout
		if timeout <= 0 {
			timeout = portal.DefaultTimeout
		}
		return beginError(err, timeout)
	}
	screens := 0
	if w.Screens != nil {
		if n, err := w.Screens(); err == nil {
			screens = n
		}
	}
	w.mu.Lock()
	w.s, w.ending, w.known, w.screens = s, false, false, screens
	w.keys, w.buttons = nil, nil
	w.mu.Unlock()
	go func() {
		<-s.Done()
		w.mu.Lock()
		ours, person := w.ending || w.s != s, w.person
		w.mu.Unlock()
		if !ours && person != nil {
			select {
			case person <- struct{}{}:
			default:
			}
		}
	}()
	return nil
}

// End lets go of everything Sleutel holds and closes the session: the desktop takes its sharing mark away. The pointer
// is no longer known where Sleutel put it.
func (w *Wayland) End() {
	w.Release()
	w.mu.Lock()
	s := w.s
	w.ending = true
	w.s, w.known = nil, false
	w.mu.Unlock()
	if s != nil {
		s.Close()
	}
}

// Watch hears the desktop end a session while Sleutel acts: the person stopped the sharing in their desktop's own
// mark, which is them taking the mouse and keyboard back. The desktop tells apps nothing else of what the person does.
func (w *Wayland) Watch() (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	w.mu.Lock()
	w.person = ch
	w.mu.Unlock()
	return ch, func() {
		w.mu.Lock()
		if w.person == ch {
			w.person = nil
		}
		w.mu.Unlock()
	}
}

// session is the open session, or why there is none: none begun, or the desktop ended it.
func (w *Wayland) session() (Remote, error) {
	w.mu.Lock()
	s := w.s
	w.mu.Unlock()
	if s == nil {
		return nil, ErrNoSession
	}
	select {
	case <-s.Done():
		return nil, ErrEnded
	default:
	}
	return s, nil
}

// endedGrace is how long a failed Notify call waits for the session's end: a desktop that ends a session refuses the
// calls still on their way before its Closed signal reaches the client.
const endedGrace = 250 * time.Millisecond

// failed is a Notify call that failed: an ended session says so, else the desktop's error.
func failed(s Remote, err error) error {
	select {
	case <-s.Done():
		return ErrEnded
	case <-time.After(endedGrace):
	}
	return err
}

// own says whether a window of the client's own is open now, when nothing of Sleutel's may be sent.
func (w *Wayland) own() error {
	if w.Busy != nil && w.Busy() {
		return ErrOwnWindow
	}
	return nil
}

func (w *Wayland) move(s Remote, p image.Point) error {
	if err := w.own(); err != nil {
		return err
	}
	var pic image.Rectangle
	if w.Picture != nil {
		pic = w.Picture()
	}
	w.mu.Lock()
	screens := w.screens
	w.mu.Unlock()
	pl, err := PlaceOn(pic, s.Streams(), p, screens)
	if err != nil {
		return err
	}
	if err := s.Motion(pl.Stream, pl.X, pl.Y); err != nil {
		return failed(s, err)
	}
	w.mu.Lock()
	w.at, w.known = p, true
	w.mu.Unlock()
	return nil
}

// key presses or lets go of a keysym, and keeps what is held. A press waits for no window of the client's own to be
// open; letting go of what Sleutel holds does not.
func (w *Wayland) key(s Remote, sym int32, down bool) error {
	if down {
		if err := w.own(); err != nil {
			return err
		}
	}
	if err := s.Keysym(sym, down); err != nil {
		return failed(s, err)
	}
	w.mu.Lock()
	if down {
		w.keys = append(w.keys, sym)
	} else if i := slices.Index(w.keys, sym); i >= 0 {
		w.keys = slices.Delete(w.keys, i, i+1)
	}
	w.mu.Unlock()
	return nil
}

func (w *Wayland) button(s Remote, code int32, down bool) error {
	if down {
		if err := w.own(); err != nil {
			return err
		}
	}
	if err := s.Button(code, down); err != nil {
		return failed(s, err)
	}
	w.mu.Lock()
	if down {
		w.buttons = append(w.buttons, code)
	} else if i := slices.Index(w.buttons, code); i >= 0 {
		w.buttons = slices.Delete(w.buttons, i, i+1)
	}
	w.mu.Unlock()
	return nil
}

// hold presses the keys held during a click, a drag or a scroll; let lets go of them in the other order.
func (w *Wayland) hold(s Remote, mods []uint32) (let func() error, err error) {
	var down []int32
	let = func() error {
		var first error
		for i := len(down) - 1; i >= 0; i-- {
			if err := w.key(s, down[i], false); err != nil && first == nil {
				first = err
			}
		}
		return first
	}
	for _, m := range mods {
		sym := WaylandSym(m)
		if err := w.key(s, sym, true); err != nil {
			let()
			return nil, err
		}
		down = append(down, sym)
	}
	return let, nil
}

// Move puts the pointer at a pixel of the last screenshot.
func (w *Wayland) Move(p image.Point) error {
	s, err := w.session()
	if err != nil {
		return err
	}
	return w.move(s, p)
}

// Click presses a button at the pointer, 1 to 3 times, with keys held.
func (w *Wayland) Click(b Button, times int, mods []uint32) error {
	code, ok := EvdevOf(b)
	if !ok || times < 1 || times > 3 {
		return errors.New("no such click")
	}
	s, err := w.session()
	if err != nil {
		return err
	}
	let, err := w.hold(s, mods)
	if err != nil {
		return err
	}
	for i := 0; i < times; i++ {
		if err = w.button(s, code, true); err == nil {
			err = w.button(s, code, false)
		}
		if err != nil {
			break
		}
	}
	if lerr := let(); err == nil {
		err = lerr
	}
	return err
}

// waylandDragSteps are the moves of the pointer between a drag's ends, as on X11: an app follows the pointer, not only
// its ends.
const waylandDragSteps = 12

// Drag moves from one pixel to another with the left button down and keys held.
func (w *Wayland) Drag(from, to image.Point, mods []uint32) error {
	s, err := w.session()
	if err != nil {
		return err
	}
	if err := w.move(s, from); err != nil {
		return err
	}
	let, err := w.hold(s, mods)
	if err != nil {
		return err
	}
	err = w.button(s, BtnLeft, true)
	for i := 1; i <= waylandDragSteps && err == nil; i++ {
		err = w.move(s, from.Add(to.Sub(from).Mul(i).Div(waylandDragSteps)))
		time.Sleep(5 * time.Millisecond)
	}
	if err == nil {
		err = w.button(s, BtnLeft, false)
	}
	if lerr := let(); err == nil {
		err = lerr
	}
	return err
}

// Scroll scrolls a way by notches at the pointer, with keys held: one discrete step a notch.
func (w *Wayland) Scroll(dir string, amount int, mods []uint32) error {
	axis, step, ok := AxisOf(dir)
	if !ok || amount < 1 || amount > 20 {
		return errors.New("no such scroll")
	}
	s, err := w.session()
	if err != nil {
		return err
	}
	let, err := w.hold(s, mods)
	if err != nil {
		return err
	}
	for i := 0; i < amount && err == nil; i++ {
		if err = w.own(); err != nil {
			break
		}
		if err = s.Axis(axis, step); err != nil {
			err = failed(s, err)
		}
	}
	if lerr := let(); err == nil {
		err = lerr
	}
	return err
}

// Type types a text, a keysym down and up for each character, but only a text the desktop types as asked with the
// keyboard it has now (TypeSyms): else nothing of it, and a NoKeys says why. The desktop tells no app which window has
// the keyboard (into is 0 here): the agent decides every key on Wayland as typed into a terminal.
func (w *Wayland) Type(ctx context.Context, text string, into uint32) error {
	syms, err := TypeSyms(text, w.desk())
	if err != nil {
		return err
	}
	s, err := w.session()
	if err != nil {
		return err
	}
	for _, sym := range syms {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := w.key(s, sym, true); err != nil {
			return err
		}
		if err := w.key(s, sym, false); err != nil {
			return err
		}
		w.pause()
	}
	return nil
}

// Keys presses keys: each group together, in order, let go in the other order; the groups in turn, repeat times.
// What is held when the step stops half way is let go of by Release.
func (w *Wayland) Keys(ctx context.Context, groups [][]uint32, repeat int, into uint32) error {
	s, err := w.session()
	if err != nil {
		return err
	}
	if err := KeysOn(groups, w.desk()); err != nil {
		return err
	}
	for r := 0; r < max(repeat, 1); r++ {
		for _, g := range groups {
			if err := ctx.Err(); err != nil {
				return err
			}
			var down []int32
			for _, k := range g {
				sym := WaylandSym(k)
				if err := w.key(s, sym, true); err != nil {
					return err
				}
				down = append(down, sym)
			}
			for i := len(down) - 1; i >= 0; i-- {
				if err := w.key(s, down[i], false); err != nil {
					return err
				}
			}
			w.pause()
		}
	}
	return nil
}

// desk is the keyboard the desktop types with now, as its XWayland server says it; nil where the client cannot read it.
func (w *Wayland) desk() *XDesk {
	if w.Desk == nil {
		return nil
	}
	d, err := w.Desk()
	if err != nil {
		return nil
	}
	return &d
}

// Pointer is where Sleutel put the pointer in this session: a Wayland desktop tells no app where the pointer is.
func (w *Wayland) Pointer() (image.Point, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.known {
		return image.Point{}, errors.New("your desktop does not tell Sleutel where the pointer is until Sleutel has moved it")
	}
	return w.at, nil
}

// Release lets go of every key and button Sleutel holds, the last pressed first.
func (w *Wayland) Release() {
	w.mu.Lock()
	s := w.s
	keys, buttons := slices.Clone(w.keys), slices.Clone(w.buttons)
	w.keys, w.buttons = nil, nil
	w.mu.Unlock()
	if s == nil {
		return
	}
	for i := len(buttons) - 1; i >= 0; i-- {
		s.Button(buttons[i], false)
	}
	for i := len(keys) - 1; i >= 0; i-- {
		s.Keysym(keys[i], false)
	}
}
