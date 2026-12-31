//go:build darwin

// The screen of a Mac (DESIGN device-control §6.4): its displays from Quartz (CGGetActiveDisplayList, CGDisplayBounds,
// the pixel size of each display's mode), its windows from CGWindowListCopyWindowInfo with each app's bundle id, a
// picture of each display by /usr/sbin/screencapture into a folder of the client's own (read and removed at once), the
// window that has the keyboard from macOS's accessibility, and whether macOS lets the client record the screen at all.
// What the values mean is decided in macspace.go and maclist.go; this file only asks macOS, through purego.
package screen

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/draw"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/app"
	"sleutel/client/internal/macos"
)

var (
	cgOnce sync.Once
	cgErr  error
	cg, ax uintptr

	cgMainDisplayID                func() uint32
	cgGetActiveDisplayList         func(max uint32, ids *uint32, count *uint32) int32
	cgDisplayBounds                func(id uint32) cgRect
	cgDisplayCopyDisplayMode       func(id uint32) macos.Ref
	cgDisplayModeGetPixelWidth     func(m macos.Ref) uintptr
	cgDisplayModeGetPixelHeight    func(m macos.Ref) uintptr
	cgDisplayModeRelease           func(m macos.Ref)
	cgWindowListCopyWindowInfo     func(option uint32, relativeTo uint32) macos.Ref
	cgSessionCopyCurrentDictionary func() macos.Ref

	axUIElementCreateSystemWide   func() macos.Ref
	axUIElementCopyAttributeValue func(el macos.Ref, attr macos.Ref, out *macos.Ref) int32
	axUIElementGetPid             func(el macos.Ref, pid *int32) int32
	axValueGetValue               func(v macos.Ref, typ uint32, out unsafe.Pointer) uint8

	procPidpath func(pid int32, buf *byte, size uint32) int32
)

// cgRect is a CGRect: its origin and size in points.
type cgRect struct{ X, Y, W, H float64 }

// The window list's option: only the windows on the screen, from the front to the back.
const cgWindowListOptionOnScreenOnly = 1

func loadCG() error {
	cgOnce.Do(func() {
		if cgErr = macos.Load(); cgErr != nil {
			return
		}
		if cg, cgErr = macos.Framework("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"); cgErr != nil {
			return
		}
		if ax, cgErr = macos.Framework("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices"); cgErr != nil {
			return
		}
		sys, err := macos.Framework("/usr/lib/libSystem.B.dylib")
		if err != nil {
			cgErr = err
			return
		}
		for _, f := range []struct {
			lib  uintptr
			name string
			fn   any
		}{
			{cg, "CGMainDisplayID", &cgMainDisplayID}, {cg, "CGGetActiveDisplayList", &cgGetActiveDisplayList},
			{cg, "CGDisplayBounds", &cgDisplayBounds}, {cg, "CGDisplayCopyDisplayMode", &cgDisplayCopyDisplayMode},
			{cg, "CGDisplayModeGetPixelWidth", &cgDisplayModeGetPixelWidth}, {cg, "CGDisplayModeGetPixelHeight", &cgDisplayModeGetPixelHeight},
			{cg, "CGDisplayModeRelease", &cgDisplayModeRelease}, {cg, "CGWindowListCopyWindowInfo", &cgWindowListCopyWindowInfo},
			{cg, "CGSessionCopyCurrentDictionary", &cgSessionCopyCurrentDictionary},
			{ax, "AXUIElementCreateSystemWide", &axUIElementCreateSystemWide}, {ax, "AXUIElementCopyAttributeValue", &axUIElementCopyAttributeValue},
			{ax, "AXUIElementGetPid", &axUIElementGetPid}, {ax, "AXValueGetValue", &axValueGetValue},
			{sys, "proc_pidpath", &procPidpath},
		} {
			if macos.Symbol(f.lib, f.name) == 0 {
				cgErr = errors.New(f.name + " is not in this macOS")
				return
			}
			purego.RegisterLibFunc(f.fn, f.lib, f.name)
		}
	})
	return cgErr
}

// MacDisplays are the active displays as Quartz names them now.
func MacDisplays() ([]MacDisplay, error) {
	if err := loadCG(); err != nil {
		return nil, err
	}
	ids := make([]uint32, 32)
	var n uint32
	if cgGetActiveDisplayList(uint32(len(ids)), &ids[0], &n) != 0 || n == 0 {
		return nil, ErrNoDisplays
	}
	main := cgMainDisplayID()
	out := make([]MacDisplay, 0, n)
	for _, id := range ids[:n] {
		b := cgDisplayBounds(id)
		d := MacDisplay{ID: id, Main: id == main,
			Bounds: image.Rect(int(b.X), int(b.Y), int(b.X+b.W), int(b.Y+b.H))}
		d.Pixels = d.Bounds.Size()
		if m := cgDisplayCopyDisplayMode(id); m != 0 {
			d.Pixels = image.Pt(int(cgDisplayModeGetPixelWidth(m)), int(cgDisplayModeGetPixelHeight(m)))
			cgDisplayModeRelease(m)
		}
		out = append(out, d)
	}
	return out, nil
}

// Mac is the screen of the Mac the client runs on.
type Mac struct {
	self      int
	permitted func() string // what macOS does not let the client do with the screen, empty where it lets

	mu      sync.Mutex
	frame   func(id uint32) bool
	bundles map[string]string // an app's bundle id by its program's path
}

// OpenMac opens the screen of this Mac; permitted says what macOS does not let the client do with it (internal/ui/mac
// reads the grants).
func OpenMac(permitted func() string) (*Mac, error) {
	if err := loadCG(); err != nil {
		return nil, err
	}
	if _, err := MacDisplays(); err != nil {
		return nil, err
	}
	return &Mac{self: os.Getpid(), permitted: permitted, bundles: map[string]string{}}, nil
}

// SetFrame names the windows of the client's own frame, which let every click through.
func (m *Mac) SetFrame(frame func(id uint32) bool) {
	m.mu.Lock()
	m.frame = frame
	m.mu.Unlock()
}

// Permitted is what macOS does not let the client do with the screen: record it (Screen & System Audio Recording).
func (m *Mac) Permitted() string {
	if m.permitted == nil {
		return ""
	}
	return m.permitted()
}

// Bounds is the space: every display, at the largest backing scale.
func (m *Mac) Bounds() image.Rectangle {
	ds, err := MacDisplays()
	if err != nil {
		return image.Rectangle{}
	}
	return MacBounds(ds)
}

// infos are the window list's dictionaries, front first.
func infos() ([]map[string]any, error) {
	list := cgWindowListCopyWindowInfo(cgWindowListOptionOnScreenOnly, 0)
	if list == 0 {
		return nil, errors.New("macOS gave no window list")
	}
	defer macos.Release(list)
	return macos.Dicts(list), nil
}

// bundleOf is the bundle id of a process's app: the bundle round its program (proc_pidpath), read once a path.
func (m *Mac) bundleOf(pid int) string {
	buf := make([]byte, 4096)
	n := procPidpath(int32(pid), &buf[0], uint32(len(buf)))
	if n <= 0 {
		return ""
	}
	path := string(buf[:n])
	m.mu.Lock()
	id, ok := m.bundles[path]
	m.mu.Unlock()
	if ok {
		return id
	}
	if b, ok := app.BundleOf(path); ok {
		id = macos.BundleID(b)
	}
	m.mu.Lock()
	m.bundles[path] = id
	m.mu.Unlock()
	return id
}

// Windows are the windows on the screen from the bottom up, in the space's pixels.
func (m *Mac) Windows() ([]Window, error) {
	ds, err := MacDisplays()
	if err != nil {
		return nil, err
	}
	list, err := infos()
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	frame := m.frame
	m.mu.Unlock()
	return MacWindows(list, ds, m.self, frame, m.bundleOf), nil
}

// shotTime is how long one screencapture may take.
const shotTime = 10 * time.Second

// capture runs screencapture for one display into a folder of the client's own and reads the picture; the file is
// removed at once, whatever happens.
func capture(dir string, n int) (*image.RGBA, error) {
	file := filepath.Join(dir, "display.png")
	defer os.Remove(file)
	ctx, cancel := context.WithTimeout(context.Background(), shotTime)
	defer cancel()
	out, err := exec.CommandContext(ctx, ScreencapturePath, ScreencaptureArgs(n, file)...).CombinedOutput()
	if err != nil {
		if len(bytes.TrimSpace(out)) > 0 {
			return nil, errors.New("screencapture: " + string(bytes.TrimSpace(out)))
		}
		return nil, errors.New("screencapture: " + err.Error())
	}
	b, err := os.ReadFile(file)
	os.Remove(file)
	if err != nil {
		return nil, errors.New("screencapture made no picture")
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, errors.New("screencapture's picture cannot be read: " + err.Error())
	}
	if rgba, ok := img.(*image.RGBA); ok {
		return rgba, nil
	}
	rgba := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
	draw.Draw(rgba, rgba.Bounds(), img, img.Bounds().Min, draw.Src)
	return rgba, nil
}

// Grab takes a part of the space: a screencapture of each display it touches, put where the display is. macOS counts
// each screencapture against the client's grant to record the screen; without it nothing is taken.
func (m *Mac) Grab(r image.Rectangle) (*image.RGBA, error) {
	if w := m.Permitted(); w != "" {
		return nil, errors.New(w)
	}
	ds, err := MacDisplays()
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "sleutel-client-shot-") // $TMPDIR: the person's own folder; this one 0700
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	return MacGrab(r, ds, func(n int) (*image.RGBA, error) { return capture(dir, n) })
}

// The accessibility attributes the focus is read by.
var focusAttrs struct {
	once                          sync.Once
	app, window, pos, size, title macos.Ref
}

// The kinds of AXValue a window's place and size come in.
const (
	axValueCGPointType = 1
	axValueCGSizeType  = 2
)

// attr reads one attribute of an accessibility element; 0 where it has none. The caller releases it.
func attr(el, name macos.Ref) macos.Ref {
	var v macos.Ref
	if axUIElementCopyAttributeValue(el, name, &v) != 0 {
		return 0
	}
	return v
}

// Focus is the window that has the keyboard: macOS's accessibility names the focused app and its focused window,
// found in the window list by its process, frame and title. It needs the grant the mouse and keyboard need
// (Accessibility); without it, or where the app has no window on the screen, the client cannot tell.
func (m *Mac) Focus() (uint32, error) {
	focusAttrs.once.Do(func() {
		focusAttrs.app, focusAttrs.window = macos.String("AXFocusedApplication"), macos.String("AXFocusedWindow")
		focusAttrs.pos, focusAttrs.size, focusAttrs.title = macos.String("AXPosition"), macos.String("AXSize"), macos.String("AXTitle")
	})
	sys := axUIElementCreateSystemWide()
	if sys == 0 {
		return 0, errors.New("macOS's accessibility does not answer")
	}
	defer macos.Release(sys)
	appEl := attr(sys, focusAttrs.app)
	if appEl == 0 {
		return 0, errors.New("macOS's accessibility names no app in front (is Sleutel client allowed under Accessibility?)")
	}
	defer macos.Release(appEl)
	var pid int32
	if axUIElementGetPid(appEl, &pid) != 0 {
		return 0, errors.New("macOS's accessibility names no process for the app in front")
	}
	var frame image.Rectangle
	title := ""
	if win := attr(appEl, focusAttrs.window); win != 0 {
		defer macos.Release(win)
		var p struct{ X, Y float64 }
		var s struct{ W, H float64 }
		pv, sv := attr(win, focusAttrs.pos), attr(win, focusAttrs.size)
		if pv != 0 && sv != 0 && axValueGetValue(pv, axValueCGPointType, unsafe.Pointer(&p)) != 0 && axValueGetValue(sv, axValueCGSizeType, unsafe.Pointer(&s)) != 0 {
			frame = image.Rect(int(p.X+0.5), int(p.Y+0.5), int(p.X+s.W+0.5), int(p.Y+s.H+0.5))
		}
		macos.Release(pv)
		macos.Release(sv)
		if t := attr(win, focusAttrs.title); t != 0 {
			title = macos.GoString(t)
			macos.Release(t)
		}
	}
	list, err := infos()
	if err != nil {
		return 0, err
	}
	id, ok := MacFocus(list, int(pid), frame, title)
	if !ok {
		return 0, errors.New("the app in front has no window on the screen")
	}
	return id, nil
}

// MacSession is the lock of this Mac's session, read from its dictionary each time it is asked.
type MacSession struct{}

// State is the lock of the session now.
func (MacSession) State() LockState {
	if loadCG() != nil {
		return LockUnknown
	}
	d := cgSessionCopyCurrentDictionary()
	if d == 0 {
		return LockUnknown
	}
	defer macos.Release(d)
	m, _ := macos.Value(d).(map[string]any)
	return MacLock(m)
}

// MacListed are the numbers of the windows on the screen now (the frame waits for its own to be gone).
func MacListed() ([]uint32, error) {
	if err := loadCG(); err != nil {
		return nil, err
	}
	list, err := infos()
	if err != nil {
		return nil, err
	}
	out := make([]uint32, 0, len(list))
	for _, m := range list {
		out = append(out, readInfo(m).id)
	}
	return out, nil
}

// MacCovered says whether a window of another program lies over r (Quartz's points) of the client's own window own now
// (MacCovering); where the window list cannot be read, it does.
func MacCovered(self int, own uint32, r image.Rectangle) (bool, error) {
	if err := loadCG(); err != nil {
		return true, err
	}
	list, err := infos()
	if err != nil {
		return true, err
	}
	return MacCovering(list, self, own, r), nil
}
