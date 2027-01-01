//go:build linux

// The screen of a Wayland desktop (DESIGN device-control §5.4, §6.2, step P9): a still of the whole screen through the
// desktop's Screenshot portal (GNOME, KDE, xdg-desktop-portal-wlr on Sway and the other wlroots desktops,
// xdg-desktop-portal-hyprland on Hyprland), after the desktop's own dialog the first time. The desktop writes the
// picture to a file and answers its address; the client reads that file and removes it at once, so that no picture of
// the screen stays on the disk. Only a plain file of the person's, written just now, is read or removed: the address
// comes over the bus.
package screen

import (
	"context"
	"errors"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg" // a desktop may write a JPEG
	_ "image/png"  // the portal's usual picture
	"io"
	"net/url"
	"os"
	"sync"
	"syscall"
	"time"

	"sleutel/client/internal/portal"
)

// MaxStillPixels is the largest picture a desktop's file is decoded at: more than any set of screens has (eight 8K
// screens), so that a file that claims more is not read into memory.
var MaxStillPixels = 8 * 7680 * 4320

// maxStillBytes is the largest file read.
const maxStillBytes = 512 << 20

// stillFresh is how long before the request the desktop's file may have been written.
const stillFresh = 5 * time.Second

// A Wayland is the screen of a Wayland desktop seen through its Screenshot portal. Its size is known from the first
// picture on.
type Wayland struct {
	// Shot asks the desktop for a still and gives the address of its file (portal.Portal.Shot).
	Shot func(ctx context.Context) (string, error)
	// Timeout is how long a still may take, the desktop's dialog included; 0 for portal.DefaultTimeout.
	Timeout time.Duration

	mu     sync.Mutex
	bounds image.Rectangle
}

// Bounds is the screen as the last picture showed it; empty before the first.
func (w *Wayland) Bounds() image.Rectangle {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.bounds
}

// Windows cannot be read on Wayland.
func (w *Wayland) Windows() ([]Window, error) { return nil, ErrNoWindowList }

// Grab is a part of a fresh still.
func (w *Wayland) Grab(r image.Rectangle) (*image.RGBA, error) {
	img, err := w.Still(context.Background())
	if err != nil || r.Empty() {
		return img, err
	}
	r = r.Intersect(img.Bounds())
	out := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	draw.Draw(out, out.Bounds(), img, r.Min, draw.Src)
	return out, nil
}

// Still asks the desktop for a picture of the whole screen and reads it; the desktop's no is a Refused. It waits for
// the desktop until ctx ends (a stop of the job): the request is then closed, and the desktop's dialog with it.
func (w *Wayland) Still(stop context.Context) (*image.RGBA, error) {
	timeout := w.Timeout
	if timeout <= 0 {
		timeout = portal.DefaultTimeout
	}
	ctx, cancel := context.WithTimeout(stop, timeout)
	defer cancel()
	asked := time.Now()
	uri, err := w.Shot(ctx)
	if err != nil {
		return nil, stillError(err, timeout)
	}
	img, err := ReadStill(uri, asked)
	if err != nil {
		return nil, err
	}
	w.mu.Lock()
	w.bounds = img.Bounds()
	w.mu.Unlock()
	return img, nil
}

// DeniedShotWords are the desktop's no to a screenshot, as a job's answer says it (refused-by-os, §2.7), with the way
// to allow it again.
const DeniedShotWords = "refused by your desktop: it did not let Sleutel client take a screenshot (you said no in its dialog, now or earlier, or closed it). To allow it, turn on screenshots for Sleutel client in your desktop's privacy settings."

// stillError says why the desktop gave no picture, in the words a job's answer carries.
func stillError(err error, timeout time.Duration) error {
	switch {
	// xdg-desktop-portal answers the person's Deny in its screenshot dialog with 2, and every later screenshot from the
	// no it keeps with 2 as well (src/screenshot.c): for the Screenshot portal, 2 is the person's no as 1 is.
	case errors.Is(err, portal.ErrDenied), errors.Is(err, portal.ErrEnded):
		return &Refused{Words: DeniedShotWords}
	case errors.Is(err, portal.ErrSlow), errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("your desktop did not answer within %d seconds, so no screenshot was taken", int(timeout.Seconds()))
	case errors.Is(err, portal.ErrMissing):
		return errors.New("your desktop has no Screenshot portal, so the client cannot see the screen")
	case errors.Is(err, portal.ErrGone):
		return errors.New("your desktop's portal was restarted while Sleutel waited for it, so no screenshot was taken")
	case errors.Is(err, context.Canceled):
		return fmt.Errorf("the screenshot was stopped before your desktop gave it: %w", err)
	}
	return fmt.Errorf("your desktop gave no screenshot: %w", err)
}

// ReadStill reads the picture a desktop wrote for a request made at asked, and removes its file: a plain file (no link,
// no folder) on this computer, of this user, written since shortly before the request. Anything else is not touched.
func ReadStill(uri string, asked time.Time) (*image.RGBA, error) {
	u, err := url.Parse(uri)
	if err != nil || u.Scheme != "file" || (u.Host != "" && u.Host != "localhost") || len(u.Path) == 0 || u.Path[0] != '/' {
		return nil, fmt.Errorf("the desktop's picture is at an address the client does not read: %q", uri)
	}
	path := u.Path
	// O_NOFOLLOW: a link put there in place of the file is not followed (and not removed).
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, fmt.Errorf("the desktop's picture could not be read: %w", err)
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return nil, err
	}
	st, _ := fi.Sys().(*syscall.Stat_t)
	if !fi.Mode().IsRegular() || st == nil || int(st.Uid) != os.Geteuid() || st.Nlink != 1 {
		return nil, errors.New("the desktop's picture is not a plain file of yours, so the client neither reads nor removes it")
	}
	if fi.ModTime().Before(asked.Add(-stillFresh)) {
		return nil, errors.New("the desktop's picture is older than the request, so the client neither reads nor removes it")
	}
	// From here on the file is the desktop's picture for this request: it is removed whatever comes of it.
	defer os.Remove(path)
	if fi.Size() > maxStillBytes {
		return nil, errors.New("the desktop's picture is too large to read")
	}
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return nil, fmt.Errorf("the desktop's picture could not be read: %w", err)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > MaxStillPixels {
		return nil, fmt.Errorf("the desktop's picture is %d×%d pixels, more than the client reads", cfg.Width, cfg.Height)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	img, _, err := image.Decode(io.LimitReader(f, maxStillBytes))
	if err != nil {
		return nil, fmt.Errorf("the desktop's picture could not be read: %w", err)
	}
	out, ok := img.(*image.RGBA)
	if !ok || out.Bounds().Min != (image.Point{}) {
		b := img.Bounds()
		out = image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
		draw.Draw(out, out.Bounds(), img, b.Min, draw.Src)
	}
	return out, nil
}
