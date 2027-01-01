//go:build linux

// The screen of a Wayland desktop through its Screenshot portal (DESIGN device-control §5.4, §6.2): the picture the
// desktop answers is a file the client reads and removes at once; the client's own windows are hidden for the moment
// of the capture; no screenshot is taken while apps are blanked, which the desktop gives no way to find; the
// desktop's no is a refusal with its words. Over a pretend portal on a private bus too.
package screen

import (
	"context"
	"errors"
	"image"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/portal"
	"sleutel/client/internal/testbus"
)

// writeShot writes a picture as a desktop's portal does, and gives its address.
func writeShot(t *testing.T, dir, name string, img image.Image) (string, string) {
	t.Helper()
	path := filepath.Join(dir, name)
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	png.Encode(f, img)
	f.Close()
	return (&url.URL{Scheme: "file", Path: path}).String(), path
}

func TestAScreenshotOnWaylandIsTheDesktopsPictureReadAndRemovedAtOnce(t *testing.T) {
	dir := t.TempDir()
	want := testbus.TestPicture(64, 40)
	var path string
	w := &Wayland{Shot: func(context.Context) (string, error) {
		var uri string
		uri, path = writeShot(t, dir, "Screenshot from 2026-12-31 10-00-00.png", want)
		return uri, nil
	}}
	if b := w.Bounds(); !b.Empty() {
		t.Errorf("before the first picture the screen's size is not known: %v", b)
	}
	s := &Shooter{Src: w}
	img, err := s.Take(image.Rectangle{}, Private{})
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != want.Bounds() || img.RGBAAt(63, 39) != want.RGBAAt(63, 39) || img.RGBAAt(10, 5) != want.RGBAAt(10, 5) {
		t.Errorf("the picture is %v, its corner %v", img.Bounds(), img.RGBAAt(63, 39))
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("the desktop's file is still there: %v", err)
	}
	if b := w.Bounds(); b != want.Bounds() {
		t.Errorf("the screen's size after a picture: %v", b)
	}
	// A zoom is a part of a fresh picture, read and removed as well.
	part, err := s.Take(image.Rect(10, 5, 30, 25), Private{})
	if err != nil {
		t.Fatal(err)
	}
	if part.Bounds() != image.Rect(0, 0, 20, 20) || part.RGBAAt(0, 0) != want.RGBAAt(10, 5) || part.RGBAAt(19, 19) != want.RGBAAt(29, 24) {
		t.Errorf("the part is %v, %v", part.Bounds(), part.RGBAAt(0, 0))
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("the zoom's file is still there: %v", err)
	}
	if _, err := s.Take(image.Rect(100, 100, 120, 120), Private{}); err == nil {
		t.Error("a part outside the screen")
	}
}

func TestTheClientsOwnWindowsAreHiddenForTheMomentOfAWaylandCapture(t *testing.T) {
	// The desktop tells the client nothing of where windows are, so its own windows (XWayland) cannot be painted black:
	// they are taken away while the desktop takes the picture, and shown again after.
	dir := t.TempDir()
	var order []string
	w := &Wayland{Shot: func(context.Context) (string, error) {
		order = append(order, "shot")
		uri, _ := writeShot(t, dir, "a.png", testbus.TestPicture(8, 8))
		return uri, nil
	}}
	s := &Shooter{Src: w, Hide: func() func() {
		order = append(order, "hide")
		return func() { order = append(order, "show") }
	}}
	if _, err := s.Take(image.Rectangle{}, Private{PID: os.Getpid()}); err != nil {
		t.Fatal(err)
	}
	if strings.Join(order, " ") != "hide shot show" {
		t.Errorf("order %v", order)
	}
}

func TestNoScreenshotIsTakenOnWaylandWhileAppsAreBlanked(t *testing.T) {
	called := false
	w := &Wayland{Shot: func(context.Context) (string, error) { called = true; return "", errors.New("never") }}
	s := &Shooter{Src: w}
	_, err := s.Take(image.Rectangle{}, Private{Blanked: []string{" ", "1Password"}})
	if !errors.Is(err, ErrCannotBlank) || called {
		t.Errorf("err %v, the desktop asked %v", err, called)
	}
	if !strings.Contains(err.Error(), "does not tell apps where other windows are") {
		t.Errorf("words %q", err)
	}
	// An empty name blanks nothing.
	dir := t.TempDir()
	w.Shot = func(context.Context) (string, error) {
		uri, _ := writeShot(t, dir, "b.png", testbus.TestPicture(8, 8))
		return uri, nil
	}
	if _, err := s.Take(image.Rectangle{}, Private{Blanked: []string{"", "  "}}); err != nil {
		t.Errorf("no app blanked: %v", err)
	}
	// The windows the desktop does not tell: a step that needs them cannot be decided.
	if _, err := w.Windows(); err == nil {
		t.Error("a Wayland screen tells no windows")
	}
}

func TestTheDesktopsNoIsARefusalWithItsWords(t *testing.T) {
	for _, c := range []struct {
		err     error
		refused bool
		words   string
	}{
		// xdg-desktop-portal answers the person's Deny in its screenshot dialog, and every later screenshot from the no it
		// keeps, with response 2 (src/screenshot.c): for the Screenshot portal, 2 is a no as 1 is, with the way back.
		{portal.ErrDenied, true, DeniedShotWords},
		{portal.ErrEnded, true, DeniedShotWords},
		{portal.ErrSlow, false, "your desktop did not answer"},
		{portal.ErrMissing, false, "your desktop has no Screenshot portal"},
		{portal.ErrGone, false, "your desktop's portal was restarted while Sleutel waited for it"},
	} {
		w := &Wayland{Shot: func(context.Context) (string, error) { return "", c.err }}
		_, err := (&Shooter{Src: w}).Take(image.Rectangle{}, Private{})
		var r *Refused
		if errors.As(err, &r) != c.refused || !strings.Contains(err.Error(), c.words) {
			t.Errorf("%v: %v (refused %v)", c.err, err, errors.As(err, &r))
		}
		if strings.Contains(err.Error(), "!") {
			t.Errorf("no exclamation marks: %q", err)
		}
	}
}

func TestOnlyAFreshPlainFileOfThePersonsIsReadAndRemoved(t *testing.T) {
	dir := t.TempDir()
	keep := filepath.Join(dir, "keep.png")
	f, _ := os.Create(keep)
	png.Encode(f, testbus.TestPicture(4, 4))
	f.Close()
	link := filepath.Join(dir, "link.png")
	os.Symlink(keep, link)
	old := filepath.Join(dir, "old.png")
	os.Link(keep, old)
	past := time.Now().Add(-10 * time.Minute)
	os.Chtimes(old, past, past)
	sub := filepath.Join(dir, "sub.png")
	os.Mkdir(sub, 0o700)
	for name, uri := range map[string]string{
		"a link":           (&url.URL{Scheme: "file", Path: link}).String(),
		"an old file":      (&url.URL{Scheme: "file", Path: old}).String(),
		"a folder":         (&url.URL{Scheme: "file", Path: sub}).String(),
		"another computer": "file://elsewhere" + keep,
		"not a file":       "https://example.test/a.png",
		"no address":       "",
		"a relative path":  "file:keep.png",
	} {
		w := &Wayland{Shot: func(context.Context) (string, error) { return uri, nil }}
		if _, err := (&Shooter{Src: w}).Take(image.Rectangle{}, Private{}); err == nil {
			t.Errorf("%s (%s) was read", name, uri)
		}
	}
	for _, p := range []string{keep, link, old, sub} {
		if _, err := os.Lstat(p); err != nil {
			t.Errorf("%s was removed: %v", p, err)
		}
	}
	// A picture larger than a screen can be is not decoded.
	big := MaxStillPixels
	MaxStillPixels = 100
	defer func() { MaxStillPixels = big }()
	w := &Wayland{Shot: func(context.Context) (string, error) {
		uri, _ := writeShot(t, dir, "big.png", testbus.TestPicture(20, 20))
		return uri, nil
	}}
	if _, err := (&Shooter{Src: w}).Take(image.Rectangle{}, Private{}); err == nil {
		t.Error("a picture of 400 pixels past a limit of 100 was decoded")
	}
	if _, err := os.Stat(filepath.Join(dir, "big.png")); !os.IsNotExist(err) {
		t.Error("the desktop's file is removed also when it is not used")
	}
}

func TestAScreenshotThroughThePretendPortalOnAPrivateBus(t *testing.T) {
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer b.Stop()
	fake, err := testbus.ServePortal(b.Addr, nil, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer fake.Close()
	conn, err := dbus.Connect(b.Addr)
	if err != nil {
		t.Fatal(err)
	}
	p, err := portal.Open(conn, "io.github.ivenge.sleutel")
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 2 * time.Second
	w := &Wayland{Shot: p.Shot}
	img, err := (&Shooter{Src: w}).Take(image.Rectangle{}, Private{})
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != fake.Picture.Bounds() {
		t.Errorf("picture %v", img.Bounds())
	}
	if left, _ := filepath.Glob(filepath.Join(fake.Dir, "*.png")); len(left) != 0 {
		t.Errorf("the desktop's files are still there: %v", left)
	}
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.ScreenshotDenied)
	var r *Refused
	if _, err := (&Shooter{Src: w}).Take(image.Rectangle{}, Private{}); !errors.As(err, &r) || r.Words != DeniedShotWords {
		t.Errorf("the person's no: %v", err)
	}
	if m := fake.Methods(); m[0] != testbus.RegistryIface+".Register" {
		t.Errorf("calls %v", m)
	}
}

// A capture that the job stops while the desktop's dialog is still open closes the desktop's request at once, and the
// dialog with it: the person's stop is not left waiting for the desktop (§1.8).
func TestAStoppedCaptureClosesTheDesktopsRequestAndItsDialog(t *testing.T) {
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer b.Stop()
	fake, err := testbus.ServePortal(b.Addr, nil, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer fake.Close()
	conn, err := dbus.Connect(b.Addr)
	if err != nil {
		t.Fatal(err)
	}
	p, err := portal.Open(conn, "io.github.ivenge.sleutel")
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Never: true}) // the dialog stays open
	w := &Wayland{Shot: p.Shot}
	ctx, stop := context.WithCancel(context.Background())
	time.AfterFunc(200*time.Millisecond, stop)
	start := time.Now()
	_, err = (&Shooter{Src: w}).TakeWithin(ctx, image.Rectangle{}, Private{})
	if err == nil || time.Since(start) > 5*time.Second {
		t.Fatalf("a stopped capture: %v after %v", err, time.Since(start))
	}
	var handle dbus.ObjectPath
	for _, c := range fake.Calls() {
		if c.Method == testbus.ScreenshotIf+".Screenshot" {
			handle = c.Handle
		}
	}
	closed := false
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end) && !closed; time.Sleep(10 * time.Millisecond) {
		closed = slices.Contains(fake.Methods(), testbus.RequestIface+".Close") && !fake.Open(handle)
	}
	if !closed {
		t.Errorf("the desktop's request is still open: %v", fake.Methods())
	}
}
