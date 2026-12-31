//go:build darwin && mactest

// The tests of the Mac client's own windows, its menu-bar item and its notifications that need a Mac (run on
// macos-latest by clients/ci/macos-tests.yml): the first hour's probe of NSApplication, NSStatusItem and NSAlert with
// an accessory view through purego; a press of Allow through performClick:, which is what the Accessibility
// interface's AXPress does, answers nothing, and neither does a click this program posts at Allow; the question ends
// as No when its time is up; the menu-bar item shows the client's line; a program outside an app shows no
// notifications and says so.
package mac_test

import (
	"context"
	"image"
	"testing"
	"time"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/mac"
)

var selPerformClick = objc.RegisterName("performClick:")

func question() ui.Question {
	return ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Test”, from sleutel.example.org. What it prints goes to Anthropic.", "zsh, in ~/Sleutel:"},
		Box: show.Show("echo hello"), Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"},
		Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: time.Minute}
}

// ask shows a question on a goroutine and gives the window once it is up, and the answer once there is one.
func ask(t *testing.T, ctx context.Context, q ui.Question) (mac.Shown, <-chan terms.Answer) {
	t.Helper()
	a := mac.NewAsker()
	shown := make(chan mac.Shown, 1)
	a.OnShown = func(s mac.Shown) { shown <- s }
	res := make(chan terms.Answer, 1)
	go func() { res <- a.Ask(ctx, q) }()
	select {
	case s := <-shown:
		return s, res
	case <-time.After(10 * time.Second):
		t.Fatal("the question's window did not show")
	}
	return mac.Shown{}, nil
}

func button(t *testing.T, s mac.Shown, label string) int {
	for i, l := range s.Labels {
		if l == label {
			return i
		}
	}
	t.Fatalf("no button %q in %q", label, s.Labels)
	return -1
}

func TestProbeAppKitWindowsAndTheMenuBarThroughPurego(t *testing.T) {
	if !mac.Running() {
		t.Fatal("AppKit's event loop does not run on the main thread")
	}
	bar, err := mac.StartMenuBar(func() []ui.MenuItem { return []ui.MenuItem{{Label: "Quit"}} }, nil)
	if err != nil {
		t.Fatalf("NSStatusItem through purego: %v", err)
	}
	bar.SetStatus("Sleutel client: connected to sleutel.example.org. Nothing is happening.", ui.TrayIdle)
	time.Sleep(200 * time.Millisecond)
	if tip := bar.Tip(); tip != "Sleutel client: connected to sleutel.example.org. Nothing is happening." {
		t.Errorf("the menu-bar item's tooltip is %q", tip)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	s, res := ask(t, ctx, question())
	t.Logf("NSAlert with an accessory view through purego: window %d %q, buttons %q at %v", s.Number, s.Title, s.Labels, s.Rects)
	if s.Title != "Sleutel client: question" || len(s.Buttons) != 3 || s.Labels[0] != "Don't allow" {
		t.Errorf("the window %+v", s)
	}
	for _, r := range s.Rects {
		if r.Empty() {
			t.Errorf("a button has no place: %v", s.Rects)
		}
	}
	if got := <-res; got != terms.No {
		t.Errorf("a question nobody answers gives %v", got)
	}
}

func TestAnAXPressOnAllowAnswersNothing(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	s, res := ask(t, ctx, question())
	allow := s.Buttons[button(t, s, "Allow once")]
	time.Sleep(1500 * time.Millisecond) // past the window's first second
	// AXPress on an NSButton is performClick: with no event of the person's behind it.
	mac.Sync(func() { allow.Send(selPerformClick, objc.ID(0)) })
	select {
	case a := <-res:
		t.Fatalf("a press without the person's click answered %v", a)
	case <-time.After(time.Second):
	}
	// A click this program posts at Allow's middle: its source process is this one, not the hardware.
	if postClick(t, s.Rects[button(t, s, "Allow once")]) {
		select {
		case a := <-res:
			t.Fatalf("a click a program posted answered %v", a)
		case <-time.After(1500 * time.Millisecond):
		}
	}
	cancel()
	if got := <-res; got != terms.No {
		t.Errorf("the question ended as %v, want No", got)
	}
}

func TestAQuestionWhoseTimeIsUpIsANo(t *testing.T) {
	q := question()
	q.Timeout = 2 * time.Second
	start := time.Now()
	_, res := ask(t, context.Background(), q)
	if got := <-res; got != terms.No || time.Since(start) > 6*time.Second {
		t.Errorf("after its time the question gives %v (%v)", got, time.Since(start))
	}
}

func TestAProgramOutsideAnAppShowsNoNotificationsAndSaysSo(t *testing.T) {
	n := mac.NewNotes(nil)
	n.Notify("Sleutel client: a test notification.")
	if !n.Off() || n.Shown() {
		t.Errorf("a test binary, which is in no app, shows notifications: off %v, shown %v", n.Off(), n.Shown())
	}
}

// postClick posts a left click at the middle of r with CoreGraphics, as any program allowed under Accessibility can;
// false where this runner does not let the test post events.
func postClick(t *testing.T, r image.Rectangle) bool {
	cg, err := purego.Dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", purego.RTLD_GLOBAL)
	if err != nil {
		t.Logf("no CoreGraphics: %v", err)
		return false
	}
	var preflight func() bool
	var create func(src uintptr, typ uint32, at struct{ X, Y float64 }, button uint32) uintptr
	var post func(tap uint32, ev uintptr)
	purego.RegisterLibFunc(&preflight, cg, "CGPreflightPostEventAccess")
	purego.RegisterLibFunc(&create, cg, "CGEventCreateMouseEvent")
	purego.RegisterLibFunc(&post, cg, "CGEventPost")
	if !preflight() {
		t.Log("this runner does not let the test post events (Accessibility): the posted click is not tried")
		return false
	}
	at := struct{ X, Y float64 }{float64(r.Min.X+r.Max.X) / 2, float64(r.Min.Y+r.Max.Y) / 2}
	for _, typ := range []uint32{1, 2} { // left mouse down, up
		if ev := create(0, typ, at, 0); ev != 0 {
			post(0, ev) // kCGHIDEventTap
		}
		time.Sleep(50 * time.Millisecond)
	}
	return true
}
