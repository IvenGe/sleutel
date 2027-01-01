// The mouse and keyboard of a Wayland desktop over a pretend RemoteDesktop session (DESIGN device-control §6.2, step
// P9): nothing is sent outside a session; the restore token kept with the terms is sent and the desktop's new one
// kept; points are moved on the stream that shows them; buttons are their evdev codes, scrolls discrete steps, typing
// keysyms; what a step held when it stopped half way is let go of; the desktop's no is a refusal in its words; and
// the desktop ending the session, the person's stop in its sharing mark, is heard as the person taking over.
package input

import (
	"context"
	"errors"
	"fmt"
	"image"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sleutel/client/internal/portal"
)

// A pretend session: every Notify call, in order.
type remote struct {
	mu      sync.Mutex
	calls   []string
	streams []Stream
	done    chan struct{}
	once    sync.Once
	failAt  int // the call number from which every call fails (0: none)
	// endsLate: the failing call is the desktop's refusal of a session it is ending, whose Closed comes this long after
	endsLate time.Duration
	closed   int
}

func newRemote(streams ...Stream) *remote {
	if streams == nil {
		streams = []Stream{{ID: 51, W: 1920, H: 1080}}
	}
	return &remote{streams: streams, done: make(chan struct{})}
}

func (r *remote) add(s string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, s)
	if r.failAt > 0 && len(r.calls) >= r.failAt {
		if r.endsLate > 0 {
			time.AfterFunc(r.endsLate, r.end)
			return errors.New("Invalid session")
		}
		return errors.New("the desktop failed")
	}
	return nil
}
func (r *remote) Streams() []Stream { return r.streams }
func (r *remote) Motion(stream uint32, x, y float64) error {
	return r.add(fmt.Sprintf("motion %d %.1f,%.1f", stream, x, y))
}
func (r *remote) Button(code int32, down bool) error {
	return r.add(fmt.Sprintf("button %#x %v", code, down))
}
func (r *remote) Axis(axis uint32, steps int32) error {
	return r.add(fmt.Sprintf("axis %d %d", axis, steps))
}
func (r *remote) Keysym(sym int32, down bool) error {
	return r.add(fmt.Sprintf("key %#x %v", sym, down))
}
func (r *remote) Done() <-chan struct{} { return r.done }
func (r *remote) Close() error {
	r.mu.Lock()
	r.closed++
	r.mu.Unlock()
	r.once.Do(func() { close(r.done) })
	return nil
}
func (r *remote) end() { r.once.Do(func() { close(r.done) }) } // the desktop ends it
func (r *remote) seen() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.calls)
}

// device is a Wayland device whose sessions are the given ones in turn, its token kept in kept.
type device struct {
	*Wayland
	sent []string // the token each Start was given
	kept *string
}

func newDevice(rs ...*remote) *device {
	kept := ""
	d := &device{kept: &kept}
	n := 0
	d.Wayland = &Wayland{
		Picture: func() image.Rectangle { return image.Rect(0, 0, 1920, 1080) },
		Token:   func() string { return kept },
		Keep:    func(t string) { kept = t },
		Start: func(ctx context.Context, token string) (Remote, string, error) {
			d.sent = append(d.sent, token)
			if n >= len(rs) {
				return nil, "", portal.ErrDenied
			}
			n++
			return rs[n-1], fmt.Sprintf("restore-%d", n), nil
		},
	}
	return d
}

func TestNothingIsSentOutsideASession(t *testing.T) {
	r := newRemote()
	d := newDevice(r)
	if err := d.Move(image.Pt(10, 10)); !errors.Is(err, ErrNoSession) {
		t.Fatalf("a move before the batch began its session: %v", err)
	}
	if err := d.Type(context.Background(), "x", 0); !errors.Is(err, ErrNoSession) {
		t.Fatalf("typing before: %v", err)
	}
	if len(r.seen()) != 0 || len(d.sent) != 0 {
		t.Fatalf("%v %v", r.seen(), d.sent)
	}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	d.End()
	if err := d.Click(Left, 1, nil); !errors.Is(err, ErrNoSession) {
		t.Fatalf("a click after the batch ended its session: %v", err)
	}
	if r.closed != 1 {
		t.Errorf("the session was closed %d times", r.closed)
	}
}

func TestTheRestoreTokenIsSentAgainAndTheDesktopsNewOneKept(t *testing.T) {
	d := newDevice(newRemote(), newRemote())
	for i := 0; i < 2; i++ {
		if err := d.Begin(context.Background()); err != nil {
			t.Fatal(err)
		}
		d.End()
	}
	if !slices.Equal(d.sent, []string{"", "restore-1"}) || *d.kept != "restore-2" {
		t.Fatalf("sent %q, kept %q", d.sent, *d.kept)
	}
	// The desktop's no: the token sent was used once, so none is kept.
	err := d.Begin(context.Background())
	var refused *Refused
	if !errors.As(err, &refused) || refused.Words != DeniedWords || *d.kept != "" {
		t.Fatalf("%v, kept %q", err, *d.kept)
	}
}

func TestTheDesktopsAnswersAreSaidInTheirWords(t *testing.T) {
	for _, c := range []struct {
		err     error
		refused bool
		says    string
	}{
		{portal.ErrDenied, true, DeniedWords},
		{portal.ErrEnded, true, ClosedWords},
		{portal.ErrNoDevices, true, NoDevicesWords},
		{portal.ErrSlow, false, "your desktop did not answer within 60 seconds, so Sleutel did not use the mouse and keyboard"},
		{portal.ErrMissing, false, "your desktop has no RemoteDesktop portal, so Sleutel cannot use the mouse and keyboard here"},
		{portal.ErrGone, false, "your desktop's portal was restarted while Sleutel waited for it, so Sleutel did not use the mouse and keyboard"},
	} {
		w := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return nil, "", c.err }}
		err := w.Begin(context.Background())
		var refused *Refused
		if errors.As(err, &refused) != c.refused || err == nil || err.Error() != c.says {
			t.Errorf("%v: %v (refused %v)", c.err, err, refused != nil)
		}
	}
	// A session that never reached Start gives the token back: it is kept as it was.
	kept := "restore-7"
	w := &Wayland{Token: func() string { return kept }, Keep: func(s string) { kept = s },
		Start: func(_ context.Context, token string) (Remote, string, error) { return nil, token, errors.New("no bus") }}
	if err := w.Begin(context.Background()); err == nil || kept != "restore-7" {
		t.Errorf("%v, kept %q", err, kept)
	}
}

func TestAClickMovesOnTheStreamThenPressesTheButtonsEvdevCode(t *testing.T) {
	r := newRemote()
	d := newDevice(r)
	d.Begin(context.Background())
	defer d.End()
	if err := d.Move(image.Pt(412, 300)); err != nil {
		t.Fatal(err)
	}
	if err := d.Click(Right, 1, nil); err != nil {
		t.Fatal(err)
	}
	if err := d.Click(Left, 2, []uint32{SymControl, SymShift}); err != nil {
		t.Fatal(err)
	}
	want := []string{"motion 51 412.5,300.5", "button 0x111 true", "button 0x111 false",
		"key 0xffe3 true", "key 0xffe1 true", "button 0x110 true", "button 0x110 false", "button 0x110 true", "button 0x110 false",
		"key 0xffe1 false", "key 0xffe3 false"}
	if got := r.seen(); !slices.Equal(got, want) {
		t.Fatalf("%q\nwant %q", got, want)
	}
	if p, err := d.Pointer(); err != nil || p != image.Pt(412, 300) {
		t.Errorf("the pointer is where Sleutel put it: %v %v", p, err)
	}
	if err := d.Click(Button(4), 1, nil); err == nil {
		t.Error("the wheel is no button of a click")
	}
}

func TestADragMovesWithTheLeftButtonDownAndAScrollIsOneStepANotch(t *testing.T) {
	r := newRemote()
	d := newDevice(r)
	d.Begin(context.Background())
	defer d.End()
	if err := d.Drag(image.Pt(0, 0), image.Pt(120, 0), nil); err != nil {
		t.Fatal(err)
	}
	got := r.seen()
	if len(got) != 1+1+12+1 || got[0] != "motion 51 0.5,0.5" || got[1] != "button 0x110 true" || got[2] != "motion 51 10.5,0.5" ||
		got[13] != "motion 51 120.5,0.5" || got[14] != "button 0x110 false" {
		t.Fatalf("%q", got)
	}
	if err := d.Scroll("up", 3, []uint32{SymControl}); err != nil {
		t.Fatal(err)
	}
	if got := r.seen()[15:]; !slices.Equal(got, []string{"key 0xffe3 true", "axis 0 -1", "axis 0 -1", "axis 0 -1", "key 0xffe3 false"}) {
		t.Fatalf("%q", got)
	}
	if err := d.Scroll("right", 1, nil); err != nil || r.seen()[len(r.seen())-1] != "axis 1 1" {
		t.Fatalf("%v %q", err, r.seen())
	}
	if err := d.Scroll("sideways", 1, nil); err == nil {
		t.Error("no such scroll")
	}
}

func TestTypingIsAKeysymDownAndUpACharacterAndKeysArePressedTogetherInTurn(t *testing.T) {
	r := newRemote()
	d := newDevice(r)
	// A layout with €, as the desktop types only what the layout the person is in has (layout_test.go).
	d.Desk = func() (XDesk, error) {
		return XDesk{Map: layout(0, map[int][]uint32{38: {'a', 'A', 'a', 'A'}, 26: {'e', 'E', 'e', 'E', 0x20ac, 0}, 36: {0xff0d, 0, 0xff0d, 0},
			37: {0xffe3, 0, 0xffe3, 0}, 119: {0xffff, 0, 0xffff, 0}})}, nil
	}
	d.Begin(context.Background())
	defer d.End()
	if err := d.Type(context.Background(), "a€\n", 0); err != nil {
		t.Fatal(err)
	}
	keys, _ := Keys("ctrl+a Delete")
	if err := d.Keys(context.Background(), keys, 2, 0); err != nil {
		t.Fatal(err)
	}
	want := []string{"key 0x61 true", "key 0x61 false", "key 0x20ac true", "key 0x20ac false", "key 0xff0d true", "key 0xff0d false"}
	for i := 0; i < 2; i++ {
		want = append(want, "key 0xffe3 true", "key 0x61 true", "key 0x61 false", "key 0xffe3 false", "key 0xffff true", "key 0xffff false")
	}
	if got := r.seen(); !slices.Equal(got, want) {
		t.Fatalf("%q\nwant %q", got, want)
	}
	if err := d.Type(context.Background(), "\x00", 0); err == nil {
		t.Error("a control character cannot be typed")
	}
}

func TestWhatAWaylandStepThatStoppedHalfWayHoldsIsLetGoOf(t *testing.T) {
	r := newRemote()
	d := newDevice(r)
	d.Begin(context.Background())
	r.failAt = 3 // ctrl down, shift down, then the desktop fails at the button
	if err := d.Click(Left, 1, []uint32{SymControl, SymShift}); err == nil {
		t.Fatal("the click failed half way")
	}
	r.failAt = 0
	n := len(r.seen())
	d.End()
	if got := r.seen()[n:]; !slices.Equal(got, []string{"key 0xffe1 false", "key 0xffe3 false"}) {
		t.Fatalf("let go of %q", got)
	}
	// A chord whose step is stopped (its context ends) in the middle of its keys holds them until Release.
	r2 := newRemote()
	d2 := newDevice(r2)
	d2.Begin(context.Background())
	ctx, cancel := context.WithCancel(context.Background())
	r2.failAt = 2
	keys, _ := Keys("ctrl+shift+t")
	d2.Keys(ctx, keys, 1, 0)
	cancel()
	r2.failAt = 0
	n = len(r2.seen())
	d2.Release()
	if got := r2.seen()[n:]; !slices.Equal(got, []string{"key 0xffe3 false"}) {
		t.Fatalf("let go of %q (saw %q)", got, r2.seen())
	}
	if err := d2.Keys(ctx, keys, 1, 0); !errors.Is(err, context.Canceled) {
		t.Errorf("a stopped step sends nothing more: %v", err)
	}
	d2.End()
}

func TestTheDesktopEndingTheSessionIsThePersonTakingOverButTheClientsOwnEndIsNot(t *testing.T) {
	r := newRemote()
	d := newDevice(r, newRemote())
	person, stop := d.Watch()
	defer stop()
	d.Begin(context.Background())
	r.end() // the person stopped the sharing in the desktop's top bar
	select {
	case <-person:
	case <-time.After(2 * time.Second):
		t.Fatal("the desktop's end of the session was not heard")
	}
	if err := d.Move(image.Pt(1, 1)); !errors.Is(err, ErrEnded) {
		t.Errorf("a move after the desktop ended the session: %v", err)
	}
	d.End()
	d.Begin(context.Background())
	d.End()
	select {
	case <-person:
		t.Fatal("the client's own close is no take-over")
	case <-time.After(100 * time.Millisecond):
	}
}

// The desktop ends a session and refuses the calls still on their way before its Closed signal arrives: the step that
// met that refusal stopped because the person ended the sharing, not because the desktop failed.
func TestACallRefusedJustBeforeTheDesktopsEndIsThePersonTakingOver(t *testing.T) {
	r := newRemote()
	r.failAt, r.endsLate = 2, 40*time.Millisecond
	d := newDevice(r)
	d.Begin(context.Background())
	defer d.End()
	d.Move(image.Pt(10, 10))
	if err := d.Click(Left, 1, nil); !errors.Is(err, ErrEnded) {
		t.Fatalf("a click whose button the desktop refused as it ended the session: %v", err)
	}
	r2 := newRemote()
	r2.failAt = 2
	d2 := newDevice(r2)
	d2.Begin(context.Background())
	defer d2.End()
	d2.Move(image.Pt(10, 10))
	if err := d2.Click(Left, 1, nil); err == nil || errors.Is(err, ErrEnded) {
		t.Fatalf("a desktop that fails while its session lasts: %v", err)
	}
}

func TestAPointTheStreamsDoNotShowIsNotMovedTo(t *testing.T) {
	r := newRemote(Stream{ID: 51, W: 1920, H: 1080})
	d := newDevice(r)
	d.Picture = func() image.Rectangle { return image.Rect(0, 0, 3840, 1080) } // two screens in the shot, one shared
	d.Begin(context.Background())
	defer d.End()
	if err := d.Move(image.Pt(100, 100)); err == nil || !strings.Contains(err.Error(), "every screen") {
		t.Fatalf("%v", err)
	}
	if len(r.seen()) != 0 {
		t.Fatalf("%q", r.seen())
	}
	if _, err := d.Pointer(); err == nil {
		t.Error("the pointer is not known until Sleutel moved it")
	}
}

// While a window of the client's own is open (Busy), nothing of Sleutel's is sent to the desktop (§2.8, rule 1 on
// Wayland): the desktop's own input reaches the client's windows through XWayland as the person's would, so a click of
// Sleutel's could answer them. What Sleutel holds is still let go of.
func TestNothingIsSentWhileAWindowOfTheClientsOwnIsOpen(t *testing.T) {
	r := newRemote()
	var busy atomic.Bool
	d := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return r, "", nil }, Picture: func() image.Rectangle { return image.Rect(0, 0, 192, 108) },
		Busy: busy.Load}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	busy.Store(true)
	for name, do := range map[string]func() error{
		"move":   func() error { return d.Move(image.Pt(10, 10)) },
		"click":  func() error { return d.Click(Left, 1, nil) },
		"drag":   func() error { return d.Drag(image.Pt(1, 1), image.Pt(20, 20), nil) },
		"scroll": func() error { return d.Scroll("down", 2, nil) },
		"type":   func() error { return d.Type(context.Background(), "hello", 0) },
		"keys":   func() error { return d.Keys(context.Background(), [][]uint32{{'a'}}, 1, 0) },
	} {
		if err := do(); !errors.Is(err, ErrOwnWindow) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if got := r.seen(); len(got) != 0 {
		t.Errorf("sent while a window of the client's own is open: %q", got)
	}
	// A window that opens half way through a click: Ctrl, held already, is let go of; the button is not pressed.
	calls := 0
	d.Busy = func() bool { calls++; return calls > 1 }
	if err := d.Click(Left, 1, []uint32{0xffe3}); !errors.Is(err, ErrOwnWindow) {
		t.Errorf("click: %v", err)
	}
	if got := r.seen(); !slices.Equal(got, []string{"key 0xffe3 true", "key 0xffe3 false"}) {
		t.Errorf("what was held is let go of, nothing more is pressed: %q", got)
	}
	d.End()
}

// The device counts the desktop's screens when the session begins (Screens, the XWayland server's monitors), and
// sends no move onto a session that shares fewer.
func TestTheDeviceSendsNoMoveWhenTheDesktopSharedFewerScreensThanItHas(t *testing.T) {
	r := newRemote(Stream{ID: 7, W: 1920, H: 1080})
	d := &Wayland{Start: func(context.Context, string) (Remote, string, error) { return r, "", nil }, Picture: func() image.Rectangle { return image.Rect(0, 0, 3840, 2160) },
		Screens: func() (int, error) { return 4, nil }}
	if err := d.Begin(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := d.Move(image.Pt(100, 100)); err == nil || !strings.Contains(err.Error(), "choose every screen") {
		t.Errorf("%v", err)
	}
	if got := r.seen(); len(got) != 0 {
		t.Errorf("sent %q", got)
	}
}
