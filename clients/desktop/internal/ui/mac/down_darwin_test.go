//go:build darwin && mactest

// The press record of the client's own windows on a Mac (tested only on macos-latest, clients/ci/macos-tests.yml): the
// local event monitor records each press of the left button that reaches a window, with its number, its source
// process and the button it went down on, so that a release over Allow whose press went down on Don't allow, followed
// by a press through the Accessibility interface, answers nothing. The hardware's own drag is on the owner's checklist
// (clients/README.md): a runner cannot make one.
package mac

import (
	"context"
	"image"
	"os"
	"testing"
	"time"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

func TestTheWindowRecordsWhereAPressWentDownAndADragOntoAllowAnswersNothing(t *testing.T) {
	g := Grants()
	if !g.Read || !g.PostEvents {
		t.Skip("this runner does not let the test post events (Accessibility): the press record is not tried")
	}
	a := NewAsker()
	shown := make(chan Shown, 1)
	a.OnShown = func(s Shown) { shown <- s }
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	res := make(chan terms.Answer, 1)
	go func() {
		res <- a.Ask(ctx, ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Test”."},
			Box: show.Show("echo hello"), Buttons: []string{"Allow once", "Don't allow"}, Footer: "", Timeout: time.Minute})
	}()
	var s Shown
	select {
	case s = <-shown:
	case <-time.After(10 * time.Second):
		t.Fatal("the question's window did not show")
	}
	no, allow := -1, -1
	for i, l := range s.Labels {
		switch l {
		case "Don't allow":
			no = i
		case "Allow once":
			allow = i
		}
	}
	if no < 0 || allow < 0 {
		t.Fatalf("buttons %q", s.Labels)
	}
	time.Sleep(1500 * time.Millisecond) // past the window's first second
	// Down on Don't allow, dragged onto Allow, up there: NSButton sends no action for it.
	post(t, 1, middle(s.Rects[no]))
	post(t, 6, middle(s.Rects[allow]))
	post(t, 2, middle(s.Rects[allow]))
	time.Sleep(300 * time.Millisecond)
	d := dialogOf(s.Number)
	if d == nil {
		t.Fatal("the window is not known")
	}
	d.mu.Lock()
	downs := append([]Down(nil), d.downs...)
	d.mu.Unlock()
	t.Logf("presses recorded: %+v", downs)
	if len(downs) == 0 || downs[len(downs)-1].Button != objc.Send[int](s.Buttons[no], selTag) || downs[len(downs)-1].SourcePID != int64(os.Getpid()) {
		t.Fatalf("the press on Don't allow is not recorded as this program's: %+v", downs)
	}
	// An AXPress on Allow right after: performClick: with the drag's release as the current event.
	Sync(func() { s.Buttons[allow].Send(objc.RegisterName("performClick:"), objc.ID(0)) })
	select {
	case got := <-res:
		t.Fatalf("a press without the person's click on Allow answered %v", got)
	case <-time.After(time.Second):
	}
	cancel()
	if got := <-res; got != terms.No {
		t.Errorf("the question ended as %v", got)
	}
}

func middle(r image.Rectangle) image.Point { return image.Pt((r.Min.X+r.Max.X)/2, (r.Min.Y+r.Max.Y)/2) }

// post posts one mouse event of a type (1 down, 6 dragged, 2 up) at a place in Quartz's points, as any program
// allowed under Accessibility can.
func post(t *testing.T, typ uint32, at image.Point) {
	t.Helper()
	cg, err := purego.Dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", purego.RTLD_GLOBAL)
	if err != nil {
		t.Fatal(err)
	}
	var create func(src uintptr, typ uint32, at struct{ X, Y float64 }, button uint32) uintptr
	var postEv func(tap uint32, ev uintptr)
	purego.RegisterLibFunc(&create, cg, "CGEventCreateMouseEvent")
	purego.RegisterLibFunc(&postEv, cg, "CGEventPost")
	if ev := create(0, typ, struct{ X, Y float64 }{float64(at.X), float64(at.Y)}, 0); ev != 0 {
		postEv(0, ev) // kCGHIDEventTap
	}
	time.Sleep(60 * time.Millisecond)
}
