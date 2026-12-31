//go:build windows && wintest

// What lies over the client's own windows on a real Windows desktop (the tag wintest, on windows-latest): another
// window of the client's own over a question covers it, so that one press counts for one window; a click-through
// overlay of another program over it leaves the mouse only Don't allow, and the window says so; the window can be read
// back to tell whether it shows what the client drew, and a drawing over it is seen. The press that counts is the person's, which a runner has none of: the decisions are
// tested over given events in cover_test.go and gate_test.go.
package win

import (
	"context"
	"image"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"
	"unsafe"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/wintest"
)

// dialogOf is the open window of the client's with that handle, read on the thread of windows.
func dialogOf(d *Display, hwnd uint32, read func(dg *dialog)) {
	d.do(func() {
		if dg := d.dialogs[uintptr(hwnd)]; dg != nil {
			read(dg)
		}
	})
}

func TestAnotherWindowOfTheClientsOwnOverAQuestionCoversIt(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q, answer := asking(t, d, ctx)
	time.Sleep(Guard + 300*time.Millisecond)
	ready := false
	dialogOf(d, q.Window, func(dg *dialog) { ready = dg.gate.ready(time.Now()) })
	if !ready {
		t.Fatal("the question takes no press a second after it showed")
	}
	// The first run's tray hint, as run.go shows it, opens over the question while it waits.
	shown := make(chan Shown, 1)
	d.OnShown = func(s Shown) { shown <- s }
	hint := make(chan bool, 1)
	go func() { hint <- d.Confirm(ctx, ui.TrayHintWindow()) }()
	select {
	case <-shown:
	case <-time.After(5 * time.Second):
		t.Fatal("the tray hint did not show")
	}
	time.Sleep(500 * time.Millisecond) // two ticks of the question's timer
	var covered bool
	dialogOf(d, q.Window, func(dg *dialog) { covered = dg.gate.since.IsZero() })
	if !covered {
		t.Error("the question under the client's own tray hint still takes presses")
	}
	cancel()
	<-answer
	<-hint
}

// TestHelperOverlay is not a test: another process (the test binary started again) that shows an overlay where
// SLEUTEL_OVERLAY says (x,y,w,h), for the test below, until its parent ends it.
func TestHelperOverlay(t *testing.T) {
	at := os.Getenv("SLEUTEL_OVERLAY")
	if at == "" {
		t.Skip("only as the overlay of another process")
	}
	var n [4]int
	for i, s := range strings.Split(at, ",") {
		n[i], _ = strconv.Atoi(s)
	}
	wintest.OpenOverlay(t, "an overlay of another program", image.Rect(n[0], n[1], n[0]+n[2], n[1]+n[3]), 0x00202020)
	time.Sleep(20 * time.Second)
}

func TestAClickThroughOverlayOfAnotherProgramLeavesTheMouseOnlyNo(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q, answer := asking(t, d, ctx)
	allow := q.Buttons[0]
	helper := exec.Command(os.Args[0], "-test.run=^TestHelperOverlay$", "-test.v")
	helper.Env = append(os.Environ(), "SLEUTEL_OVERLAY="+strconv.Itoa(allow.X-20)+","+strconv.Itoa(allow.Y-20)+","+strconv.Itoa(allow.W+40)+","+strconv.Itoa(allow.H+40))
	if err := helper.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { helper.Process.Kill(); helper.Wait() }()
	var overlaid, covered bool
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end) && !overlaid; time.Sleep(100 * time.Millisecond) {
		dialogOf(d, q.Window, func(dg *dialog) { overlaid, covered = dg.overlaid, dg.gate.since.IsZero() })
	}
	if !overlaid {
		t.Fatal("an overlay of another program over Allow once is not seen")
	}
	if covered {
		t.Error("the overlay covers the question: the keyboard could not answer it either")
	}
	// Allow once chosen by the mouse under the overlay is not taken; Don't allow is, and the question ends with No.
	taken := false
	dialogOf(d, q.Window, func(dg *dialog) {
		dg.choose(0, true, time.Now())
		taken = len(dg.result) > 0
	})
	if taken {
		t.Fatal("Allow once chosen by the mouse under another program's overlay was taken")
	}
	dialogOf(d, q.Window, func(dg *dialog) { dg.choose(len(q.Buttons)-1, true, time.Now()) })
	select {
	case a := <-answer:
		if a != terms.No {
			t.Errorf("Don't allow under the overlay answered %q", a)
		}
	case <-time.After(5 * time.Second):
		t.Error("Don't allow under the overlay answered nothing")
	}
}

func TestTheQuestionReadsBackAsDrawnAndADrawingOverItIsSeen(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q, answer := asking(t, d, ctx)
	time.Sleep(500 * time.Millisecond)
	var drawn, readable, after bool
	dialogOf(d, q.Window, func(dg *dialog) {
		drawn = dg.asDrawn()
		// What another program can do to any window: draw on it through GetDC.
		hdc, _, _ := procGetDC.Call(dg.hwnd)
		rc := struct{ l, t, r, b int32 }{0, 0, 200, 40}
		brush, _, _ := procCreateSolidBrush.Call(0x0000ff00)
		procFillRect.Call(hdc, uintptr(unsafe.Pointer(&rc)), brush)
		deleteObject(brush)
		procReleaseDC.Call(dg.hwnd, hdc)
		_, readable = ShowsAsDrawnOfWindow(dg, dg.paintedSize.X, dg.paintedSize.Y)
		after = dg.asDrawn()
	})
	if !drawn {
		t.Error("the question as the client drew it does not read back as drawn")
	}
	if !readable {
		t.Error("Windows does not let the client read its own question back: a drawing over it would not be seen")
	}
	if after {
		t.Error("a drawing of another program over the question still reads as the client's picture")
	}
	cancel()
	<-answer
}

// ShowsAsDrawnOfWindow reads the window back as asDrawn does and gives ShowsAsDrawn's answer against the picture
// Windows painted last.
func ShowsAsDrawnOfWindow(dg *dialog, w, h int) (same, readable bool) {
	W, H := w*dg.scale, h*dg.scale
	hdc, _, _ := procGetDC.Call(dg.hwnd)
	defer procReleaseDC.Call(dg.hwnd, hdc)
	mem, _, _ := procCreateCompatibleDC.Call(hdc)
	defer procDeleteDC.Call(mem)
	bi := bitmapInfo{width: int32(W), height: -int32(H), planes: 1, bitCount: 32}
	bi.size = uint32(unsafe.Sizeof(bi))
	var bits unsafe.Pointer
	bmp, _, _ := procCreateDIBSection.Call(mem, uintptr(unsafe.Pointer(&bi)), dibRGBColors, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 || bits == nil {
		return false, false
	}
	defer deleteObject(bmp)
	old, _, _ := procSelectObject.Call(mem, bmp)
	defer procSelectObject.Call(mem, old)
	procBitBlt.Call(mem, 0, 0, uintptr(W), uintptr(H), hdc, 0, 0, srcCopy)
	return ShowsAsDrawn(unsafe.Slice((*byte)(bits), W*H*4), W*4, dg.painted, w, h, dg.scale)
}
