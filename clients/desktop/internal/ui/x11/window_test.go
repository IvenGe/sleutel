//go:build linux

package x11

import (
	"bufio"
	"context"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// keeper is a connection to the X server of DISPLAY that stays open for the whole run: an X server starts again when
// its last client leaves (between two tests), and a test whose first connection meets it half done fails.
var keeper sync.Once

// xvfb gives the test an X server: the one of DISPLAY when the test runs under xvfb-run, else one it starts with
// xvfb-run itself. It skips when there is none to be had.
func xvfb(t *testing.T) {
	t.Helper()
	if os.Getenv("DISPLAY") != "" {
		keeper.Do(func() { xgb.NewConn() })
		return
	}
	if _, err := exec.LookPath("xvfb-run"); err != nil {
		t.Skip("no X server and no xvfb-run")
	}
	cmd := exec.Command("xvfb-run", "-a", "-s", "-screen 0 1280x800x24 -nolisten tcp", "sh", "-c", `echo "$DISPLAY $XAUTHORITY"; exec sleep 600`)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Skip("xvfb-run does not start:", err)
	}
	t.Cleanup(func() { syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); cmd.Wait() })
	line, err := bufio.NewReader(out).ReadString('\n')
	f := strings.Fields(line)
	if err != nil || len(f) != 2 {
		t.Fatalf("xvfb-run said %q %v", line, err)
	}
	t.Setenv("DISPLAY", f[0])
	t.Setenv("XAUTHORITY", f[1])
}

// A program of the test that sends input as any program could: XTEST, and SendEvent.
type sender struct {
	c    *xgb.Conn
	root xproto.Window
	keys map[uint32]xproto.Keycode
}

func newSender(t *testing.T) *sender {
	c, err := xgb.NewConn()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	if err := xtest.Init(c); err != nil {
		t.Fatal(err)
	}
	setup := xproto.Setup(c)
	s := &sender{c: c, root: setup.DefaultScreen(c).Root, keys: map[uint32]xproto.Keycode{}}
	n := int(setup.MaxKeycode) - int(setup.MinKeycode) + 1
	r, err := xproto.GetKeyboardMapping(c, setup.MinKeycode, byte(n)).Reply()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < n; i++ {
		sym := uint32(r.Keysyms[i*int(r.KeysymsPerKeycode)])
		if _, ok := s.keys[sym]; !ok && sym != 0 {
			s.keys[sym] = xproto.Keycode(int(setup.MinKeycode) + i)
		}
	}
	return s
}

func (s *sender) click(x, y int) {
	xtest.FakeInput(s.c, xproto.MotionNotify, 0, 0, s.root, int16(x), int16(y), 0)
	xtest.FakeInput(s.c, xproto.ButtonPress, 1, 0, s.root, 0, 0, 0)
	xtest.FakeInput(s.c, xproto.ButtonRelease, 1, 0, s.root, 0, 0, 0)
	s.c.Sync()
}

func (s *sender) keys_(syms ...uint32) {
	for _, k := range syms {
		xtest.FakeInput(s.c, xproto.KeyPress, byte(s.keys[k]), 0, s.root, 0, 0, 0)
	}
	for i := len(syms) - 1; i >= 0; i-- {
		xtest.FakeInput(s.c, xproto.KeyRelease, byte(s.keys[syms[i]]), 0, s.root, 0, 0, 0)
	}
	s.c.Sync()
}

// sendClick sends a press and a release straight to the window with SendEvent, at the time of now on the server.
func (s *sender) sendClick(win uint32, x, y int) {
	for _, typ := range []byte{xproto.ButtonPress, xproto.ButtonRelease} {
		ev := xproto.ButtonPressEvent{Detail: 1, Time: 0, Root: s.root, Event: xproto.Window(win), RootX: int16(x), RootY: int16(y), EventX: 10, EventY: 10, SameScreen: true}
		b := ev.Bytes()
		b[0] = typ
		xproto.SendEvent(s.c, false, xproto.Window(win), xproto.EventMaskButtonPress|xproto.EventMaskButtonRelease, string(b))
	}
	s.c.Sync()
}

func question() ui.Question {
	return ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Plan the trip”, from sleutel.example.org. What it prints goes to Anthropic.", "bash, in ~/Sleutel:"},
		Box: show.Show("git status"), Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: 60 * time.Second}
}

func open(t *testing.T) (*Display, chan Shown) {
	xvfb(t)
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	shown := make(chan Shown, 4)
	// The window tells of every new word it draws, and a test may not read them all: the hook never makes the window
	// wait (that would stop it, and a test of it would pass for nothing), and keeps the newest when the channel is full.
	d.OnShown = func(s Shown) {
		for {
			select {
			case shown <- s:
				return
			default:
				select {
				case <-shown:
				default:
				}
			}
		}
	}
	return d, shown
}

func center(b Place) (int, int) { return b.X + b.W/2, b.Y + b.H/2 }

func TestAnXTESTClickOrASentEventOnAllowAnswersNothing(t *testing.T) {
	d, shown := open(t)
	s := newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	answer := make(chan terms.Answer, 1)
	start := time.Now()
	go func() { answer <- d.Ask(ctx, question()) }()
	var w Shown
	select {
	case w = <-shown:
	case <-time.After(5 * time.Second):
		t.Fatal("the window did not come")
	}
	if len(w.Buttons) != 3 || w.Buttons[0].Label != "Allow once" || w.Buttons[2].Label != "Don't allow" {
		t.Fatalf("the buttons: %+v", w.Buttons)
	}
	time.Sleep(1300 * time.Millisecond) // past the first second, when a real press would count
	x, y := center(w.Buttons[0])
	s.click(x, y)
	s.click(x+3, y+1)
	s.sendClick(w.Window, x, y)
	s.keys_(symTab, symSpace) // through XTEST: the focus moves nowhere, nothing is pressed
	s.keys_(symTab)           // and the window's word, typed through XTEST, allows nothing either
	for _, r := range w.Word {
		s.keys_(uint32(r))
	}
	s.keys_(symSpace)
	s.keys_(symReturn)
	x, y = center(w.Buttons[1])
	s.click(x, y)
	select {
	case a := <-answer:
		t.Fatalf("the question was answered %q after %v by input a program sent", a, time.Since(start))
	case <-ctx.Done():
	}
	if a := <-answer; a != terms.No {
		t.Fatalf("at its end the question gives %q", a)
	}
}

func TestTheWindowSaysWhoItIsAndStaysAbove(t *testing.T) {
	d, shown := open(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan terms.Answer, 1)
	go func() { done <- d.Ask(ctx, question()) }()
	w := <-shown
	c := newSender(t).c
	get := func(name string) string {
		a, _ := xproto.InternAtom(c, true, uint16(len(name)), name).Reply()
		r, err := xproto.GetProperty(c, false, xproto.Window(w.Window), a.Atom, xproto.GetPropertyTypeAny, 0, 1024).Reply()
		if err != nil {
			t.Fatal(err)
		}
		return string(r.Value)
	}
	if got := get("_NET_WM_NAME"); got != "Sleutel client: question" {
		t.Errorf("title %q", got)
	}
	if got := get("WM_CLASS"); got != "sleutel-client\x00Sleutel client\x00" {
		t.Errorf("class %q", got)
	}
	above, _ := xproto.InternAtom(c, true, uint16(len("_NET_WM_STATE_ABOVE")), "_NET_WM_STATE_ABOVE").Reply()
	if got := get("_NET_WM_STATE"); len(got) != 4 || xgb.Get32([]byte(got)) != uint32(above.Atom) {
		t.Errorf("state %q", got)
	}
	// What the window shows is the picture the client drew: the text is there, in dark ink on white.
	geo, _ := xproto.GetGeometry(c, xproto.Drawable(w.Window)).Reply()
	img, err := xproto.GetImage(c, xproto.ImageFormatZPixmap, xproto.Drawable(w.Window), 0, 0, geo.Width, geo.Height, 0xffffffff).Reply()
	if err != nil {
		t.Fatal(err)
	}
	dark := 0
	for i := 0; i+3 < len(img.Data); i += 4 {
		if img.Data[i] < 0x40 && img.Data[i+1] < 0x40 && img.Data[i+2] < 0x40 {
			dark++
		}
	}
	if dark < 500 {
		t.Errorf("the window holds %d dark pixels: no text was drawn", dark)
	}
	cancel()
	if a := <-done; a != terms.No {
		t.Errorf("a window closed by Stop gives %q", a)
	}
}

func TestAConfirmationTakesNoClickOfAProgram(t *testing.T) {
	d, shown := open(t)
	s := newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	done := make(chan bool, 1)
	go func() {
		done <- d.Confirm(ctx, ui.Confirmation{Title: "Pair this computer with sleutel.example.org?", Lines: []string{"Sleutel there can then ask to use this computer."}, Yes: "Pair", No: "Cancel"})
	}()
	w := <-shown
	if w.Buttons[0].Label != "Pair" || w.Buttons[1].Label != "Cancel" {
		t.Fatalf("%+v", w.Buttons)
	}
	time.Sleep(1200 * time.Millisecond)
	s.click(center(w.Buttons[0]))
	s.sendClick(w.Window, w.Buttons[0].X+5, w.Buttons[0].Y+5)
	select {
	case v := <-done:
		t.Fatalf("answered %v by a program", v)
	case <-ctx.Done():
	}
	if <-done {
		t.Fatal("Yes")
	}
}

func TestTheStopKeyIsCtrlAltShiftEscOnTheWholeScreen(t *testing.T) {
	d, _ := open(t)
	stopped := make(chan struct{}, 4)
	if err := d.GrabStopKey(func() { stopped <- struct{}{} }); err != nil {
		t.Fatal(err)
	}
	// A second program cannot take the key while the client holds it, and says so.
	other, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if err := other.GrabStopKey(func() {}); err == nil || !strings.Contains(err.Error(), "another program holds Ctrl+Alt+Shift+Esc") {
		t.Errorf("a second grab: %v", err)
	}
	s := newSender(t)
	s.keys_(symEscape) // Esc alone is not the stop key
	s.keys_(0xffe3, 0xffe9, 0xffe1, symEscape)
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("the stop key did nothing")
	}
	select {
	case <-stopped:
		t.Fatal("one press stopped twice, or Esc alone stopped")
	case <-time.After(300 * time.Millisecond):
	}
}

// xgb forgets the flag that marks an event a program sent with SendEvent; the client's windows read it back.
func TestEventsAProgramSentAreKnownAsSuch(t *testing.T) {
	for _, n := range []int{xproto.KeyPress, xproto.ButtonPress, xproto.ButtonRelease, xproto.MotionNotify, xproto.EnterNotify} {
		b := make([]byte, 32)
		b[0] = byte(n)
		if ev, ok := xgb.NewEventFuncs[n](b).(sentEvent); !ok || ev.Sent {
			t.Errorf("event %d from the server: %#v", n, ev)
		}
		b[0] |= 0x80
		if ev, ok := xgb.NewEventFuncs[n](b).(sentEvent); !ok || !ev.Sent {
			t.Errorf("event %d sent by a program is not marked: %#v", n, ev)
		}
	}
}
