//go:build darwin && mactest

// The tests of what the Mac client shows and hears that need a Mac (run on macos-latest by
// clients/ci/macos-tests.yml): the frame and the client's own windows are not in the shot and the frame takes no
// click; the take-over tap hears another program's event and not the client's own; the stop key stops; the grants and
// the keyboard's layout are read. And a probe for the owner: what this macOS answers about the grant CGEventPost needs.
package mac_test

import (
	"context"
	"image"
	"image/color"
	"os"
	"os/exec"
	"testing"
	"time"

	"sleutel/client/internal/input"
	"sleutel/client/internal/mactest"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/ui/mac"
)

func TestMain(m *testing.M) { mactest.Main(m) }

func TestTheFrameAndTheClientsOwnWindowsAreNotInTheShot(t *testing.T) {
	mactest.NeedScreen(t)
	src, err := screen.OpenMac(mac.ScreenPermitted)
	if err != nil {
		t.Fatal(err)
	}
	f := mac.NewFrame()
	src.SetFrame(f.Has)
	w := mactest.Open(t, image.Rect(240, 260, 540, 460), 0.1, 0.2, 0.9, "Sleutel client: question")
	if err := f.Show(); err != nil {
		t.Fatal(err)
	}
	defer f.Hide()
	time.Sleep(300 * time.Millisecond)
	ds, _ := screen.MacDisplays()
	s, sp := screen.MacScale(ds), screen.MacBounds(ds)
	var main image.Rectangle
	for _, d := range ds {
		if d.Main {
			main = d.Bounds
		}
	}
	strip := image.Pt(main.Min.X+main.Dx()/2, main.Max.Y-2).Mul(s) // the bottom strip, under no menu bar
	ws, err := src.Windows()
	if err != nil {
		t.Fatal(err)
	}
	if win, _ := screen.At(ws, strip); f.Has(win.ID) {
		t.Fatalf("a click on the frame goes to the frame: %+v", win)
	}
	sh := &screen.Shooter{Src: src, Hide: f.Hidden}
	img, err := sh.Take(image.Rectangle{}, screen.Private{PID: os.Getpid()})
	if err != nil {
		t.Fatal(err)
	}
	if c := img.RGBAAt(strip.X-sp.Min.X, strip.Y-sp.Min.Y); c.R > 180 && c.G < 80 && c.B < 80 {
		t.Fatalf("the frame's red %v is in the shot", c)
	}
	if p := w.Middle().Mul(s).Sub(sp.Min); img.RGBAAt(p.X, p.Y) != (color.RGBA{0, 0, 0, 0xff}) {
		t.Fatalf("the client's own window shows as %v", img.RGBAAt(p.X, p.Y))
	}
}

// postOneMove is the test binary started again as another program: it moves the pointer once.
const postOneMove = "SLEUTEL_MAC_POST_ONE_MOVE"

func TestPostOneMoveAsAnotherProgram(t *testing.T) {
	if os.Getenv(postOneMove) == "" {
		t.Skip("only as the other program of TestTheTapHearsAnotherProgramButNotTheClient")
	}
	dev, err := input.OpenMac(screen.MacDisplays, func() (uint32, error) { return 0, nil }, mac.Layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := dev.Move(image.Pt(100, 100)); err != nil {
		t.Fatal(err)
	}
}

func TestTheTapHearsAnotherProgramButNotTheClient(t *testing.T) {
	mactest.NeedInput(t)
	person, stop := mac.Watcher{}.Watch()
	if person == nil {
		t.Fatal("no event tap, although Accessibility is allowed")
	}
	defer stop()
	dev, err := input.OpenMac(screen.MacDisplays, func() (uint32, error) { return 0, nil }, mac.Layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		dev.Move(image.Pt(200+i*10, 200))
	}
	select {
	case <-person:
		t.Fatal("the client's own moves were heard as the person")
	case <-time.After(500 * time.Millisecond):
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestPostOneMoveAsAnotherProgram$")
	cmd.Env = append(os.Environ(), postOneMove+"=1")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	select {
	case <-person:
	case <-time.After(3 * time.Second):
		t.Fatal("another program's move was not heard as the person")
	}
}

func TestTheStopKeyStopsWhenPressed(t *testing.T) {
	mactest.NeedInput(t)
	stopped := make(chan struct{}, 1)
	if err := mac.StopKey(func() { stopped <- struct{}{} }); err != nil {
		t.Fatal(err)
	}
	src, _ := screen.OpenMac(nil)
	dev, err := input.OpenMac(screen.MacDisplays, src.Focus, mac.Layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	w := mactest.Open(t, image.Rect(320, 320, 620, 520), 1, 1, 1, "A window for the stop key")
	w.NeedKeyboard(t)
	keys, err := input.Keys("ctrl+alt+shift+Escape")
	if err != nil {
		t.Fatal(err)
	}
	if err := dev.Keys(context.Background(), keys, 1, w.ID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("the stop key did not stop")
	}
}

func TestTheGrantsAndTheLayoutAreRead(t *testing.T) {
	g := mac.Grants()
	if !g.Read || g.Version == "" {
		t.Fatalf("%+v", g)
	}
	if k, ok := mac.Layout()['a']; !ok {
		t.Fatalf("the layout has no key for a: %+v", k)
	}
}

// The probe of the first hour (§8, P8): which grant CGEventPost needs on this macOS. On 27.3 and later, if posting
// works while Accessibility is not allowed, or the other way round, the texts that name Accessibility must change.
func TestProbeWhatThisMacOSSaysOfTheGrantsInputNeeds(t *testing.T) {
	g := mac.Grants()
	t.Logf("macOS %s: screen recording %v, posting events %v, Accessibility %v", g.Version, g.Screen, g.PostEvents, g.Trusted)
	if g.PostEvents != g.Trusted {
		t.Logf("posting events and Accessibility answer differently here: check which pane of System Settings governs CGEventPost")
	}
}
