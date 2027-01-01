// Package screen takes Sleutel's screenshots on this computer (DESIGN device-control §4.4, §5.4, §6.2): the screen as
// it is, with every window of the apps the person blanked and every window of the client's own painted black before
// anything else sees the picture, and the frame that shows while Sleutel acts hidden for the moment of the capture.
// The platform gives the pixels and the windows (x11.go); what is black is decided here, the same for every platform,
// and a capture whose windows cannot be read is refused: the client cannot then tell what to blank.
package screen

import (
	"context"
	"errors"
	"image"
	"image/draw"
	"slices"
	"strings"
)

// A Window is a window on the screen as the platform names it: where it is (its frame included), its app (WM_CLASS
// on X11: the instance and the class), its title and the process that says it made it.
type Window struct {
	ID              uint32
	Rect            image.Rectangle
	Instance, Class string
	Title           string
	PID             int
	// Input is where the window takes the pointer, on the screen: nil for all of Rect. A window with an empty input
	// shape (an overlay, a dimmer, a notification bubble, Sleutel's own frame) lets every click through to the window
	// below it, which is where a click then goes.
	Input []image.Rectangle
	// What a platform that names apps otherwise than X11 says of the window, empty on X11 (winlist.go fills them on
	// Windows): App, the app's name as the question and the terms name it; Terminal, the terminal or Run dialog it is;
	// Elevated, that its process runs above the client (a higher integrity level, or a token that cannot be read).
	App      string
	Terminal string
	Elevated bool
	// TypesCommands names a window that runs what is typed into it though a click there is a click (Windows: File
	// Explorer, whose address bar runs a command line): typing and keys there are decided as into a terminal.
	TypesCommands string
}

// takes says whether a click at a point of the window goes to it.
func (w Window) takes(p image.Point) bool {
	if w.Input == nil {
		return true
	}
	for _, r := range w.Input {
		if p.In(r) {
			return true
		}
	}
	return false
}

// A Source is a screen: its size, its windows from the bottom to the top, and its pixels.
type Source interface {
	Bounds() image.Rectangle
	Windows() ([]Window, error)
	Grab(r image.Rectangle) (*image.RGBA, error)
}

// A Holder holds the screen still for the moment of a capture: no other program changes its windows until the release.
type Holder interface {
	Hold() (release func())
}

// A Focuser tells which window has the keyboard: the ID of the top-level window where keys go now, 0 for none.
type Focuser interface {
	Focus() (uint32, error)
}

// A Desktop tells whether the desktop that takes the input now is not the person's own (Windows: UAC's prompt,
// Ctrl+Alt+Del or the lock screen on winlogon's secure desktop, or one that cannot be opened): no input is sent then.
type Desktop interface {
	Secure() bool
}

// At is the window a click at a point of the screen goes to: the last of the windows (from the bottom to the top) that
// holds the point and takes the pointer there. What shows there is still blanked by where each window is (Dark).
func At(ws []Window, p image.Point) (Window, bool) {
	for i := len(ws) - 1; i >= 0; i-- {
		if p.In(ws[i].Rect) && ws[i].takes(p) {
			return ws[i], true
		}
	}
	return Window{}, false
}

// Find is the window of an ID among the windows.
func Find(ws []Window, id uint32) (Window, bool) {
	for i := len(ws) - 1; i >= 0; i-- {
		if ws[i].ID == id {
			return ws[i], true
		}
	}
	return Window{}, false
}

// OwnClass is the instance of WM_CLASS of the client's own windows (internal/ui/x11).
const OwnClass = "sleutel-client"

// TermsTitle is the title of the client's Terms page in the browser (§2.8): the browser's window that shows it is the
// client's own.
const TermsTitle = "Sleutel client: terms"

// Private is what a screenshot must not show: the apps the person blanked (by their names in the terms) and the
// client itself (its process).
type Private struct {
	Blanked []string
	PID     int
}

// OwnTitle is how the title of each of the client's own windows starts (§6.3).
const OwnTitle = "Sleutel client:"

// Own says whether a window is one of the client's own: made by its process, of its class, or the browser's window
// of its Terms page, or one whose title starts as the client's own do. A window of another program that calls itself
// so is painted black too, which hides more, never less.
func (p Private) Own(w Window) bool {
	return (p.PID > 0 && w.PID == p.PID) || w.Instance == OwnClass || strings.Contains(w.Title, TermsTitle) || strings.HasPrefix(w.Title, OwnTitle)
}

// App is the name of a blanked app a window is of, by its WM_CLASS in any case (1Password: 1password and 1Password),
// or on Windows by the name of its program, with or without .exe.
func (p Private) App(w Window) (string, bool) {
	for _, b := range p.Blanked {
		b = strings.TrimSpace(b)
		if b != "" && (strings.EqualFold(b, w.Class) || strings.EqualFold(b, w.Instance) || strings.EqualFold(b, w.App)) {
			return b, true
		}
	}
	return "", false
}

// Dark gives the windows to paint black: the client's own, those of a blanked app, and every other window of the
// client's process or of a process a blanked app's window is of (a menu or a tooltip that names no app of its own). The
// browser that shows the Terms page is not the client: its other windows stay.
func (p Private) Dark(ws []Window) []Window {
	pids := map[int]bool{}
	if p.PID > 0 {
		pids[p.PID] = true
	}
	for _, w := range ws {
		if _, blanked := p.App(w); blanked && w.PID > 0 {
			pids[w.PID] = true
		}
	}
	var out []Window
	for _, w := range ws {
		if _, blanked := p.App(w); blanked || p.Own(w) || (w.PID > 0 && pids[w.PID]) {
			out = append(out, w)
		}
	}
	return out
}

// Blank paints black every dark window on a picture of the screen's part at origin. The whole of each window is black,
// also where another window covers it: a window above could let it show through, and blacking more hides more.
func Blank(img *image.RGBA, origin image.Point, dark []Window) {
	for _, w := range dark {
		r := w.Rect.Sub(origin).Intersect(img.Bounds())
		if !r.Empty() {
			draw.Draw(img, r, image.Black, image.Point{}, draw.Src)
		}
	}
}

// A Shooter takes screenshots of a source. Hide, when set, hides the frame for the moment of the capture and gives
// what shows it again.
type Shooter struct {
	Src  Source
	Hide func() (restore func())
}

// ErrNoWindows: the windows of the screen cannot be read, so nothing can be blanked, and no screenshot is taken.
var ErrNoWindows = errors.New("the client cannot read where the windows are, so it cannot blank them")

// ErrNoWindowList: a Wayland desktop tells no app where windows are (wayland.go); the agent then decides every step of
// the mouse and keyboard without a window (agent's blindFacts), on every platform's build alike.
var ErrNoWindowList = errors.New("your desktop does not tell apps where other windows are")

// ErrCannotBlank: a Wayland desktop tells no app where other windows are, so with apps blanked no screenshot is taken
// there (§5.4): one of theirs could show in it.
var ErrCannotBlank = errors.New("no screenshot was taken: your desktop does not tell apps where other windows are, so Sleutel cannot keep the apps you blanked black here")

// A Refused is a capture the system refused: on a Wayland desktop, the person's no in the desktop's own dialog. Its
// words say so, and a job ends refused-by-os with them (§2.7).
type Refused struct{ Words string }

func (r *Refused) Error() string { return r.Words }

// A Still is a screen that gives the whole of it at once and tells nothing of where windows are (the Screenshot portal
// of a Wayland desktop). The client's own windows are hidden for the moment of its capture (Shooter.Hide) instead of
// painted black, and while any app is blanked it takes none. Its capture can take long (the desktop's own dialog the
// first time): it ends when ctx does, and the desktop is told so, which closes its dialog.
type Still interface {
	Still(ctx context.Context) (*image.RGBA, error)
}

// Take captures a part of the screen (the whole screen for an empty r) with the dark windows black. The frame is hidden
// first; then, with the screen held where the source can hold it, the windows are read before and after the pixels,
// and every window dark in either is black: one that opened in between is too, and the frame, unmapped by then, is in
// neither.
func (s *Shooter) Take(r image.Rectangle, p Private) (*image.RGBA, error) {
	return s.TakeWithin(context.Background(), r, p)
}

// TakeWithin is Take for a job that can be stopped while the capture runs: a screen that gives its pictures slowly (a
// Wayland desktop's portal) stops waiting when ctx ends. The others take a moment only, and are not stopped half way.
func (s *Shooter) TakeWithin(ctx context.Context, r image.Rectangle, p Private) (*image.RGBA, error) {
	if st, ok := s.Src.(Still); ok {
		return s.takeStill(ctx, st, r, p)
	}
	b := s.Src.Bounds()
	if r.Empty() {
		r = b
	}
	r = r.Intersect(b)
	if r.Empty() {
		return nil, errors.New("that part is outside the screen")
	}
	if s.Hide != nil {
		defer s.Hide()()
	}
	// Deferred after the frame's restore, so that it runs before it: the frame shows again on a connection of its own,
	// which the server would not answer while it is held.
	if h, ok := s.Src.(Holder); ok {
		defer h.Hold()()
	}
	before, err := s.Src.Windows()
	if err != nil {
		return nil, ErrNoWindows
	}
	img, err := s.Src.Grab(r)
	if err != nil {
		return nil, err
	}
	after, err := s.Src.Windows()
	if err != nil {
		return nil, ErrNoWindows
	}
	Blank(img, r.Min, p.Dark(slices.Concat(before, after)))
	return img, nil
}

// takeStill captures a screen that tells no windows: nothing while an app is blanked; else the whole screen with the
// client's own windows hidden for the moment, then the part r of it (the whole for an empty r).
func (s *Shooter) takeStill(ctx context.Context, st Still, r image.Rectangle, p Private) (*image.RGBA, error) {
	for _, b := range p.Blanked {
		if strings.TrimSpace(b) != "" {
			return nil, ErrCannotBlank
		}
	}
	img, err := func() (*image.RGBA, error) {
		if s.Hide != nil {
			defer s.Hide()()
		}
		return st.Still(ctx)
	}()
	if err != nil {
		return nil, err
	}
	if r.Empty() {
		return img, nil
	}
	r = r.Intersect(img.Bounds())
	if r.Empty() {
		return nil, errors.New("that part is outside the screen")
	}
	out := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	draw.Draw(out, out.Bounds(), img, r.Min, draw.Src)
	return out, nil
}
