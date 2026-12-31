// The tests of the windows of a Mac as Sleutel sees them (DESIGN device-control §2.3, §2.8, §5.4, §6.4): what
// CGWindowListCopyWindowInfo gives for each window, made into the screen's windows in the space's pixels, the client's
// own windows known by its process and by a title that starts with "Sleutel client:", a terminal by its bundle id, and
// the window that has the keyboard. Pure: given lists, as CoreFoundation's values read into Go's.
package screen

import (
	"image"
	"reflect"
	"testing"
)

// info is one window as CGWindowListCopyWindowInfo describes it, its numbers as CoreFoundation gives them (CFNumber
// of an integer or of a CGFloat).
func info(n int64, pid int64, owner, title string, layer int64, x, y, w, h float64) map[string]any {
	m := map[string]any{
		"kCGWindowNumber":     n,
		"kCGWindowOwnerPID":   pid,
		"kCGWindowOwnerName":  owner,
		"kCGWindowLayer":      layer,
		"kCGWindowAlpha":      float64(1),
		"kCGWindowBounds":     map[string]any{"X": x, "Y": y, "Width": w, "Height": h},
		"kCGWindowIsOnscreen": true,
	}
	if title != "" {
		m["kCGWindowName"] = title
	}
	return m
}

var bundles = map[int]string{100: "com.apple.Safari", 200: "com.apple.Terminal", 300: "com.1password.1password", 400: "com.googlecode.iterm2"}

func bundleOf(pid int) string { return bundles[pid] }

func TestTheWindowsOfAMacAreReadFromTheBottomUpInTheSpacesPixels(t *testing.T) {
	ds := []MacDisplay{builtIn, leftOne} // scale 2
	self := 999
	infos := []map[string]any{ // front first, as macOS lists them
		info(51, int64(self), "Sleutel client", "Sleutel client: question", 0, 300, 200, 400, 300),
		info(40, 200, "Terminal", "zsh — 80×24", 0, 100, 100, 600, 400),
		info(30, 100, "Safari", "Sleutel client: terms", 0, -1000, 0.5, 900, 700),
		info(20, 300, "1Password", "", 0, 50, 50, 300, 300),
		info(10, 77, "Window Server", "Menubar", 24, 0, 0, 1512, 24),
		info(5, 88, "Dock", "", -2147483624, 0, 0, 1512, 982),
	}
	got := MacWindows(infos, ds, self, nil, bundleOf)
	want := []Window{
		{ID: 5, Rect: image.Rect(0, 0, 3024, 1964), App: "Dock", PID: 88},
		{ID: 10, Rect: image.Rect(0, 0, 3024, 48), App: "Window Server", Title: "Menubar", PID: 77},
		{ID: 20, Rect: image.Rect(100, 100, 700, 700), App: "1Password", Class: "com.1password.1password", PID: 300},
		{ID: 30, Rect: image.Rect(-2000, 1, -200, 1401), App: "Safari", Class: "com.apple.Safari", Title: "Sleutel client: terms", PID: 100},
		{ID: 40, Rect: image.Rect(200, 200, 1400, 1000), App: "Terminal", Class: "com.apple.Terminal", Title: "zsh — 80×24", PID: 200, Terminal: "Terminal"},
		{ID: 51, Rect: image.Rect(600, 400, 1400, 1000), App: "Sleutel client", Title: "Sleutel client: question", PID: self},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got\n%+v\nwant\n%+v", got, want)
	}
	// The client's own: its process, and the browser's window of its Terms page; and a click at the question is the
	// client's own window, at the terminal a terminal.
	p := Private{PID: self, Blanked: []string{"1Password"}}
	if w, _ := At(got, image.Pt(700, 500)); !p.Own(w) {
		t.Errorf("the question at 700, 500 is not the client's own: %+v", w)
	}
	if w, _ := At(got, image.Pt(-1000, 500)); !p.Own(w) {
		t.Errorf("the Terms page at -1000, 500 is not the client's own: %+v", w)
	}
	if w, _ := At(got, image.Pt(250, 250)); w.ID != 40 || w.Terminal != "Terminal" {
		t.Errorf("at 250, 250: %+v", w)
	}
	if w, _ := At(got, image.Pt(150, 150)); w.ID != 20 {
		t.Errorf("at 150, 150: %+v", w)
	} else if name, ok := p.App(w); !ok || name != "1Password" {
		t.Errorf("1Password is not blanked: %q %v", name, ok)
	}
	dark := p.Dark(got)
	ids := []uint32{}
	for _, w := range dark {
		ids = append(ids, w.ID)
	}
	if !reflect.DeepEqual(ids, []uint32{20, 30, 51}) {
		t.Errorf("black in a shot: %v", ids)
	}
}

// A window that does not show (off the screen, of no size, fully transparent) takes no click: it is listed so that
// what it is stays known, but a click goes through it; the client's own frame is the same (its windows are named by
// the frame). A window whose title another program gave "Sleutel client: …" is painted black and never clicked too.
func TestAWindowThatDoesNotShowOrTheClientsFrameLetsTheClickThrough(t *testing.T) {
	ds := []MacDisplay{{ID: 1, Bounds: image.Rect(0, 0, 1000, 800), Pixels: image.Pt(1000, 800), Main: true}}
	self := 999
	clear := info(70, 500, "Overlay", "", 25, 0, 0, 1000, 800)
	clear["kCGWindowAlpha"] = float64(0)
	off := info(71, 500, "Overlay", "", 0, 10, 10, 50, 50)
	off["kCGWindowIsOnscreen"] = false
	flat := info(72, 500, "Overlay", "", 0, 10, 10, 0, 50)
	infos := []map[string]any{
		info(90, int64(self), "Sleutel client", "", 2000, 0, 0, 1000, 4), // the frame's top strip
		clear, off, flat,
		info(60, 600, "Notes", "Sleutel client: Allow?", 0, 0, 0, 500, 500),
		info(61, 700, "TextEdit", "Notes", 0, 500, 0, 500, 500),
	}
	frame := func(id uint32) bool { return id == 90 }
	got := MacWindows(infos, ds, self, frame, bundleOf)
	byID := map[uint32]Window{}
	for _, w := range got {
		byID[w.ID] = w
	}
	if _, ok := byID[71]; ok {
		t.Errorf("a window that is not on the screen is listed: %+v", byID[71])
	}
	if _, ok := byID[72]; ok {
		t.Errorf("a window of no size is listed: %+v", byID[72])
	}
	if w := byID[70]; w.Input == nil || len(w.Input) != 0 {
		t.Errorf("a fully transparent window takes clicks: %+v", w)
	}
	if w := byID[90]; w.Input == nil || len(w.Input) != 0 {
		t.Errorf("the frame takes clicks: %+v", w)
	}
	if w, _ := At(got, image.Pt(100, 2)); w.ID != 60 {
		t.Errorf("a click on the frame's strip goes to %+v, want the window below it", w)
	}
	p := Private{PID: self}
	if w, _ := At(got, image.Pt(100, 100)); !p.Own(w) {
		t.Errorf("a window titled as the client's own is not refused: %+v", w)
	}
	if w, _ := At(got, image.Pt(600, 100)); p.Own(w) || w.ID != 61 {
		t.Errorf("TextEdit at 600, 100: %+v", w)
	}
}

// The window that has the keyboard: the window macOS's accessibility names focused in the focused app, found by its
// process and its frame (and its title where two have the same frame); the app's front window where accessibility
// names none of its listed windows; and none known where the app has no window on the screen, which refuses the step.
func TestTheWindowThatHasTheKeyboardIsTheFocusedAppsFocusedWindow(t *testing.T) {
	infos := []map[string]any{
		info(12, 100, "Safari", "Downloads", 3, 900, 80, 300, 400), // a floating panel of Safari's, in front
		info(11, 100, "Safari", "Sleutel", 0, 100, 50, 800, 600),
		info(10, 100, "Safari", "Start", 0, 100, 50, 800, 600),
		info(20, 200, "Terminal", "zsh", 0, 0, 0, 500, 300),
	}
	for _, c := range []struct {
		name  string
		pid   int
		frame image.Rectangle
		title string
		want  uint32
		ok    bool
	}{
		{"the frame and the title", 100, image.Rect(100, 50, 900, 650), "Start", 10, true},
		{"the frame alone", 100, image.Rect(100, 50, 900, 650), "", 11, true},
		{"the panel", 100, image.Rect(900, 80, 1200, 480), "Downloads", 12, true},
		{"no focused window: the front window of the app", 100, image.Rectangle{}, "", 11, true},
		{"a frame accessibility names but the list has not", 200, image.Rect(5, 5, 50, 50), "x", 20, true},
		{"an app with no window on the screen", 300, image.Rect(0, 0, 10, 10), "", 0, false},
		{"no focused app", 0, image.Rectangle{}, "", 0, false},
	} {
		id, ok := MacFocus(infos, c.pid, c.frame, c.title)
		if id != c.want || ok != c.ok {
			t.Errorf("%s: %d %v, want %d %v", c.name, id, ok, c.want, c.ok)
		}
	}
}

// Terminals and the apps that run what is typed into them are known by their bundle id (terminals.json, macos), in
// any case.
func TestAMacTerminalIsKnownByItsBundleID(t *testing.T) {
	for id, want := range map[string]string{
		"com.apple.Terminal": "Terminal", "COM.GOOGLECODE.ITERM2": "iTerm2", "com.apple.ScriptEditor2": "Script Editor",
		"dev.warp.Warp-Stable": "Warp", "com.apple.Safari": "", "": "",
	} {
		if got := MacTerminal(id); got != want {
			t.Errorf("%q: %q, want %q", id, got, want)
		}
	}
}

// The focused window's frame that macOS's accessibility gives (a point and a size in points, which may be negative on
// a display left of or above the main one) is rounded as the window list's bounds are, so that the focused window is
// found by its frame there too, also when the app lists another window in front of it.
func TestTheFocusedWindowOnADisplayLeftOfTheMainOneIsFoundByItsFrame(t *testing.T) {
	if got := AXFrame(-1440, 100, 800, 600); got != image.Rect(-1440, 100, -640, 700) {
		t.Errorf("the frame of a window at x -1440: %v", got)
	}
	if got := AXFrame(-1439.6, -900.4, 800.2, 600); got != image.Rect(-1440, -900, -639, -300) {
		t.Errorf("a frame of fractions of a point above and left of the main display: %v", got)
	}
	infos := []map[string]any{info(11, 300, "App", "Front", 0, 100, 100, 800, 600), info(12, 300, "App", "Focused", 0, -1440, 100, 800, 600)}
	if id, ok := MacFocus(infos, 300, AXFrame(-1440, 100, 800, 600), "Focused"); !ok || id != 12 {
		t.Errorf("the focused window left of the main display: %d %v, want 12", id, ok)
	}
	infos = []map[string]any{info(11, 300, "App", "Front", 0, 100, 100, 800, 600), info(12, 300, "App", "Panel", 3, -1440, -700, 400, 300)}
	if id, _ := MacFocus(infos, 300, AXFrame(-1440, -700, 400, 300), ""); id != 12 {
		t.Errorf("a focused panel above and left of the main display: %d, want 12", id)
	}
}
