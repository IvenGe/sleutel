//go:build windows && wintest

// The client's own windows on a real Windows desktop (the tag wintest, on windows-latest): a BM_CLICK, a WM_COMMAND
// and button messages sent to the question window, and a click on its Allow sent with SendInput, answer nothing, since
// only the person's own press counts (the runner has no person: the press that counts is tested over given hook events
// in gate_test.go); and the frame and the client's own windows are kept out of captures.
package win

import (
	"context"
	"image"
	"image/color"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/input"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/wintest"
)

var (
	procSendMessageW             = user32.NewProc("SendMessageW")
	procGetWindowDisplayAffinity = user32.NewProc("GetWindowDisplayAffinity")
)

const (
	bmClick       = 0x00f5
	wmCommand     = 0x0111
	idOK          = 1
	wmLButtonDnUp = 0x0201
)

func question() ui.Question {
	return ui.Question{Title: "Sleutel asks to run a command", Lines: []string{"For the chat “Plan the trip”:"}, Box: show.Show("git status"),
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: time.Minute}
}

// asking opens a question and gives its window, its Allow button and its answer to come.
func asking(t *testing.T, d *Display, ctx context.Context) (Shown, <-chan terms.Answer) {
	t.Helper()
	shown := make(chan Shown, 1)
	d.OnShown = func(s Shown) { shown <- s }
	answer := make(chan terms.Answer, 1)
	go func() { answer <- d.Ask(ctx, question()) }()
	select {
	case s := <-shown:
		return s, answer
	case <-time.After(5 * time.Second):
		t.Fatal("the question window did not show")
	}
	return Shown{}, nil
}

func TestABMClickSentToAllowAndAnInjectedClickOnItAnswerNothing(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s, answer := asking(t, d, ctx)
	allow := s.Buttons[0]
	time.Sleep(Guard + 500*time.Millisecond) // past the window's first second, when a press of the person's would count
	hwnd := uintptr(s.Window)
	// What another program can send a window without any input: none of it is a press.
	procSendMessageW.Call(hwnd, bmClick, 0, 0)
	procSendMessageW.Call(hwnd, wmCommand, idOK, 0)
	var client struct{ x, y int32 }
	procClientToScreen.Call(hwnd, uintptr(unsafe.Pointer(&client)))
	lp := uintptr(uint32(allow.X+allow.W/2-int(client.x)) | uint32(allow.Y+allow.H/2-int(client.y))<<16)
	procSendMessageW.Call(hwnd, wmLButtonDnUp, 1, lp)
	procSendMessageW.Call(hwnd, wmLButtonDnUp+1, 0, lp)
	// A click a program sends through SendInput: the hooks see it with the injected flag.
	dev, err := input.OpenWindows()
	if err != nil {
		t.Fatal(err)
	}
	if err := dev.Move(image.Pt(allow.X+allow.W/2, allow.Y+allow.H/2)); err != nil {
		t.Fatal(err)
	}
	dev.Click(input.Left, 1, nil)
	dev.Click(input.Left, 2, nil)
	select {
	case a := <-answer:
		t.Fatalf("the question was answered %q by input no person made", a)
	case <-time.After(time.Second):
	}
	// The question is still open; ended in Sleutel, it answers No.
	cancel()
	if a := <-answer; a != terms.No {
		t.Errorf("ended: %q", a)
	}
}

func TestTheFrameAndTheClientsOwnWindowsAreExcludedFromCapture(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	src, err := screen.OpenWindows()
	if err != nil {
		t.Fatal(err)
	}
	// A green window under it all (made first, so the client's topmost windows come above it).
	main := image.Rect(0, 0, metric(0), metric(1))
	green := color.RGBA{0x20, 0xa0, 0x40, 0xff}
	wintest.Open(t, "Sleutel test: under the frame", main, 0x0040a020)
	f := d.Frame()
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	defer f.Hide()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s, answer := asking(t, d, ctx)
	time.Sleep(500 * time.Millisecond)
	var aff uint32
	procGetWindowDisplayAffinity.Call(uintptr(s.Window), uintptr(unsafe.Pointer(&aff)))
	if aff != wdaExcludeFromCapure {
		t.Errorf("the question window's display affinity is %#x", aff)
	}
	img, err := src.Grab(main)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []image.Point{
		{main.Dx() / 2, 1},                       // the frame's top strip
		{1, main.Dy() / 2},                       // its left strip
		{main.Dx() - 100, frameWidth + 10},       // the label
		{s.Buttons[0].X + 3, s.Buttons[0].Y + 3}, // the question window, its Allow button
	} {
		if got := img.RGBAAt(p.X, p.Y); got != green {
			t.Errorf("%v is %v in a capture, not the window under it", p, got)
		}
	}
	// The question window is among the screen's windows (its clicks are refused as own), the frame is not.
	ws, err := src.Windows()
	if err != nil {
		t.Fatal(err)
	}
	var question bool
	for _, w := range ws {
		if w.ID == s.Window {
			question = true
		}
		if w.Title == "Sleutel client: frame" {
			t.Errorf("the frame is among the windows: %+v", w)
		}
	}
	if !question {
		t.Error("the question window is not among the windows")
	}
	if p := (screen.Private{PID: int(windows.GetCurrentProcessId())}); !p.Own(screen.Window{Title: "Sleutel client: question"}) {
		t.Error("its title is the client's own")
	}
	cancel()
	<-answer
}
