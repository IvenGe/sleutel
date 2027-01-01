// The batch job: the mouse and keyboard, the actions of one turn of the model (DESIGN device-control §1.6, §1.7, §2.3,
// §4.4, §4.6). Every step is decided by the terms here at its own turn, with what is on the screen then: the window at
// the point or in front, whether it is a blanked app, the client's own or a terminal. At the first step that asks, one
// question in the client's own window covers it and every later step that asks; each step it names is bound to the
// window it named, and stops as changed when another one is there by its turn. The model's coordinates are pixels of
// its last screenshot and are mapped to the screen here. A batch runs 60 seconds at most, and stops when the server has
// not been reached for 30 seconds. The page and the server send the steps; they cannot make one happen that the terms
// here do not allow, and the page's questions come on top, never instead.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/input"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/protocol"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// The limits of a batch (§1.7, §4.4): it runs 60 seconds at most, the time the person takes to answer its question not
// counted; it stops when the client has not reached the server for 30 seconds during it; and it tells the server how far
// it is every 10 seconds, whose answer brings a Stop of the page.
const (
	BatchLimit  = 60 * time.Second
	ServerLimit = 30 * time.Second
	StateEvery  = 10 * time.Second
)

// TakeoverPause is how long Sleutel asks nothing and does nothing with the mouse and keyboard after the person took over
// (§1.8): they are at the computer and using it.
const TakeoverPause = 10 * time.Second

// The most a batch holds, and what one step may ask (PROTOCOL.md; the page splits longer turns).
const (
	maxSteps  = 100
	maxTyped  = 2000
	maxRepeat = 100
	maxWait   = 10.0
	// maxPictures is the base64 of the pictures of one batch together: a result must stay well within what the server
	// takes in one body (40 MB).
	maxPictures = 24_000_000
)

// Why a batch stopped before its end.
var (
	errStopped    = errors.New("stopped in Sleutel")
	errBatchTime  = errors.New("batch-time")
	errServerLost = errors.New("server-lost")
	errTakeover   = errors.New("takeover") // the person at this computer used the mouse or keyboard, or the stop key
	errPausedHere = &hereStop{reason: "paused"}
	// errLocked: the screen locked while the batch acted (§1.7): the step it was at is refused as locked, and nothing
	// more is typed into the lock screen.
	errLocked = errors.New("locked")
)

// lockEvery is how often the watch of a batch reads whether the screen locked while Sleutel acts.
const lockEvery = 200 * time.Millisecond

// hereStop is a stop that the terms on this computer made: Sleutel paused here, or See the screen or Use the mouse and
// keyboard turned Off (kinds). The batch's result says so (reason paused or off), so that the page and the model learn
// that the device is paused or Off, not that Sleutel stopped it; its error text is what the log here says.
type hereStop struct {
	reason string
	kinds  []string
}

func (h *hereStop) Error() string {
	if h.reason == "paused" {
		return "Sleutel was paused on this computer"
	}
	var what []string
	for _, k := range h.kinds {
		what = append(what, actWords[k])
	}
	verb := "was"
	if len(what) > 1 {
		verb = "were"
	}
	return strings.Join(what, " and ") + " " + verb + " turned off on this computer"
}

// stepReason is the reason a step of kind gives for this stop: paused for any step; off only for a step whose own kind
// was turned off, as the page names the kind that is off by the step (a type step stopped because See the screen was
// turned off is a plain stop; the log here says what was turned off). A wait has no kind of its own: the page names
// the mouse and keyboard for it, so it is one of theirs here too.
func (h *hereStop) stepReason(kind string) string {
	if kind == "" {
		kind = terms.Input
	}
	if h.reason == "off" && !slices.Contains(h.kinds, kind) {
		return ""
	}
	return h.reason
}

// answerGrace is how long after the batch's question a press of the person's is still their answer to it, not a
// take-over: the raw event of the press that answered can reach the watch a moment after the window took it.
const answerGrace = 250 * time.Millisecond

// A step of a batch, as the page sends it: the computer toolset's action in do, with its inputs.
type step struct {
	Do         string  `json:"do"`
	Coordinate []int   `json:"coordinate"`
	Start      []int   `json:"start_coordinate"`
	Text       string  `json:"text"`
	Direction  string  `json:"scroll_direction"`
	Amount     int     `json:"scroll_amount"`
	Repeat     int     `json:"repeat"`
	Region     []int   `json:"region"`
	Duration   float64 `json:"duration"`

	keys [][]uint32 // key: the keys, read
	mods []uint32   // clicks, drags and scrolls: the keys held
}

var clicks = map[string]struct {
	button input.Button
	times  int
	did    string
}{
	"left_click": {input.Left, 1, "Click"}, "right_click": {input.Right, 1, "Right-click"}, "middle_click": {input.Middle, 1, "Middle-click"},
	"double_click": {input.Left, 2, "Double-click"}, "triple_click": {input.Left, 3, "Triple-click"},
}

// kind is the kind of the terms a step is of (§2.2): seeing the screen, using the mouse and keyboard, or none (a wait).
func (s step) kind() string {
	switch s.Do {
	case "screenshot", "zoom", "cursor_position":
		return terms.Screen
	case "wait":
		return ""
	}
	return terms.Input
}

// osRefusal is what the system does not let the client do for a step (macOS: the grant it lacks): a screenshot or a
// zoom needs the screen's grant, a step of the mouse and keyboard the input's; the pointer's place and a wait need none.
func (a *Agent) osRefusal(s step) string {
	switch {
	case s.Do == "screenshot" || s.Do == "zoom":
		return permitWords(a.Screen.Src)
	case s.pointer() || s.keyboard():
		return permitWords(a.Input)
	}
	return ""
}

// pointer says whether a step acts where the pointer is or goes; keyboard whether it acts where the keys go.
func (s step) pointer() bool {
	_, c := clicks[s.Do]
	return c || s.Do == "left_click_drag" || s.Do == "mouse_move" || s.Do == "scroll"
}
func (s step) keyboard() bool { return s.Do == "type" || s.Do == "key" }

func point(v []int) bool { return len(v) == 2 }

// check reads a step as the device takes it, and says what is wrong with one it does not take; the reason is
// too-many-keys for a key repeated more than 100 times, else bad-job.
func (s *step) check() (reason, words string) {
	bad := func(w string) (string, string) { return "bad-job", w }
	if s.Coordinate != nil && !point(s.Coordinate) {
		return bad("coordinate is [x, y], two whole numbers of pixels of the last screenshot.")
	}
	var err error
	if s.pointer() && s.Do != "mouse_move" { // the keys held during a click, a drag or a scroll
		if s.mods, err = input.Mods(s.Text); err != nil {
			return bad(err.Error())
		}
	}
	switch _, isClick := clicks[s.Do]; {
	case isClick:
	case s.Do == "screenshot" || s.Do == "cursor_position":
	case s.Do == "zoom":
		if len(s.Region) != 4 || s.Region[0] >= s.Region[2] || s.Region[1] >= s.Region[3] {
			return bad("zoom needs region: [x0, y0, x1, y1], the corners of the part to look at, left top first.")
		}
	case s.Do == "left_click_drag":
		if !point(s.Start) {
			return bad("left_click_drag needs start_coordinate.")
		}
		if !point(s.Coordinate) {
			return bad("left_click_drag needs coordinate, where the drag ends.")
		}
	case s.Do == "mouse_move":
		if !point(s.Coordinate) {
			return bad("mouse_move needs coordinate.")
		}
	case s.Do == "scroll":
		if _, ok := input.WheelOf(s.Direction); !ok {
			return bad("scroll_direction is up, down, left or right.")
		}
		if s.Amount < 0 || s.Amount > 20 {
			return bad("scroll_amount is a whole number from 1 to 20.")
		}
	case s.Do == "type":
		if s.Text == "" {
			return bad("type needs text: what to type.")
		}
		if len([]rune(s.Text)) > maxTyped {
			return bad("one type action types at most 2,000 characters.")
		}
		if _, err := input.Syms(s.Text); err != nil {
			return bad(err.Error())
		}
	case s.Do == "key":
		if s.Repeat > maxRepeat {
			return "too-many-keys", "a key can be repeated at most 100 times in one action."
		}
		if s.Repeat < 0 {
			return bad("repeat is a whole number from 1 to 100.")
		}
		if s.keys, err = input.Keys(s.Text); err != nil {
			return bad(err.Error())
		}
		// Keys pressed in turn (apart by spaces) count as presses too: one action makes 100 at most, as one key
		// repeated 100 times does, and all of them are asked as one step.
		if len(s.keys)*max(s.Repeat, 1) > maxRepeat {
			return "too-many-keys", "a key can be repeated at most 100 times in one action."
		}
	case s.Do == "wait":
		if !(s.Duration > 0) {
			return bad("wait needs duration: seconds, more than 0.")
		}
		if s.Duration > maxWait {
			return bad("a wait lasts at most 10 seconds.")
		}
	default:
		return bad("“" + OneLine(s.Do) + "” is no action Sleutel does on a screen.")
	}
	return "", ""
}

// stepsOf reads the steps of a batch job; a batch with a step the device does not take is refused whole, before
// anything is asked or done.
// needsHands says whether a batch holds a step that needs the mouse and keyboard (the pointer's place too): a client
// that sees the screen without using them (a Sway or Hyprland desktop, §2.7) takes a batch of screenshots, zooms and
// waits only.
func needsHands(raw []json.RawMessage) bool {
	for _, r := range raw {
		var s struct {
			Do string `json:"do"`
		}
		json.Unmarshal(r, &s)
		if s.Do != "screenshot" && s.Do != "zoom" && s.Do != "wait" {
			return true
		}
	}
	return false
}

func stepsOf(raw []json.RawMessage) ([]step, string, string) {
	if len(raw) == 0 || len(raw) > maxSteps {
		return nil, "bad-job", fmt.Sprintf("A batch holds 1 to %d actions.", maxSteps)
	}
	out := make([]step, len(raw))
	for i, r := range raw {
		if err := json.Unmarshal(r, &out[i]); err != nil {
			return nil, "bad-job", fmt.Sprintf("Action %d cannot be read.", i+1)
		}
		if reason, words := out[i].check(); reason != "" {
			return nil, reason, fmt.Sprintf("Action %d: %s", i+1, words)
		}
	}
	return out, "", ""
}

// facts are what a step meets on the screen now: the window at its point (and where a drag ends) or in front, its app as
// the question names it, and whether it is a terminal, a blanked app, one of the client's own or one that runs above
// the client (elevated: its app), and whether the desktop that takes the input is not the person's own (secure).
type facts struct {
	wins     []uint32
	app      string
	terminal string
	blanked  string
	elevated string
	own      bool
	secure   bool
	at, to   image.Point
	lock     screen.LockState // the lock of the screen now, for a step of the screen or of the mouse and keyboard
	// blind: the desktop tells no app which window is at the point or has the keyboard (Wayland): the step met no
	// window it can name, and is decided as typed into a terminal (blindFacts).
	blind bool
}

// into is the window the keys of a step were decided for: the one that had the keyboard (0 for none).
func (f facts) into() uint32 {
	if len(f.wins) == 0 {
		return 0
	}
	return f.wins[0]
}

var linuxTerminals = protocol.Terminals()["linux"]

// terminalOf names the terminal a window is, by its WM_CLASS (either part, in any case: more is a terminal, never less),
// or as the platform named it (Windows: screen.WinWindows).
func terminalOf(w screen.Window) string {
	if w.Terminal != "" {
		return w.Terminal
	}
	for _, t := range linuxTerminals {
		if strings.EqualFold(t.Match, w.Class) || strings.EqualFold(t.Match, w.Instance) {
			return t.Name
		}
	}
	return ""
}

// appOf names a window's app as the X server does: its class, else its instance, else its title; or as the platform
// named it (Windows: its program).
func appOf(w screen.Window) string {
	if w.App != "" {
		return w.App
	}
	for _, n := range []string{w.Class, w.Instance, w.Title} {
		if n = strings.TrimSpace(n); n != "" {
			return n
		}
	}
	return "a window without a name"
}

// meet adds what one window is to the facts: a window of the client's own, of a blanked app (or of its process), a
// terminal.
func meet(f *facts, w screen.Window, ws, dark []screen.Window, p screen.Private) {
	f.wins = append(f.wins, w.ID)
	if w.ID == 0 {
		return
	}
	if f.app == "" {
		f.app = appOf(w)
		if t := terminalOf(w); t != "" {
			f.app = t
		}
	}
	if w.Elevated && f.elevated == "" {
		f.elevated = appOf(w)
	}
	if p.Own(w) {
		f.own = true
		return
	}
	if slices.ContainsFunc(dark, func(d screen.Window) bool { return d.ID == w.ID }) && f.blanked == "" {
		name, ok := p.App(w)
		for _, o := range ws { // a window of a blanked app's process that names no app of its own
			if !ok && o.PID == w.PID {
				name, ok = p.App(o)
			}
		}
		if !ok {
			name = appOf(w)
		}
		f.blanked = name
	}
	if t := terminalOf(w); t != "" && f.terminal == "" {
		f.terminal = t
	}
}

// factsOf reads what a step meets on the screen now. Pointer steps meet the window at their point (a click without a
// coordinate, where the pointer is; a drag, both ends); keys meet the window that has the keyboard.
func (a *Agent) factsOf(s step, shot fit.Shot, p screen.Private) (facts, error) {
	return a.factsWith(s, shot, p, 0)
}

// factsWith is factsOf for a step the question names before the steps ahead of it are done: clicked, when not 0, is the
// window a click or drag of the batch ahead of a key step goes to, whose keys the question names for that window (on a
// desktop that gives the keyboard to the window clicked, that is where they go; at the step's turn the device checks it).
func (a *Agent) factsWith(s step, shot fit.Shot, p screen.Private, clicked uint32) (facts, error) {
	var f facts
	if s.kind() != "" {
		f.lock = a.lockState()
	}
	if !s.pointer() && !s.keyboard() {
		return f, nil
	}
	if d, ok := a.Screen.Src.(screen.Desktop); ok {
		f.secure = d.Secure()
	}
	ws, err := a.Screen.Src.Windows()
	if errors.Is(err, screen.ErrNoWindowList) {
		return a.blindFacts(s, shot, p, f)
	}
	if err != nil {
		return f, errors.New("the client cannot read where the windows are, so it cannot tell where this would go")
	}
	dark := p.Dark(ws)
	if s.keyboard() {
		id := clicked
		if id == 0 {
			fo, ok := a.Screen.Src.(screen.Focuser)
			if !ok {
				return f, errors.New("the client cannot tell which window has the keyboard here")
			}
			if id, err = fo.Focus(); err != nil {
				return f, errors.New("the client cannot tell which window has the keyboard: " + err.Error())
			}
		}
		w, found := screen.Find(ws, id)
		if id != 0 && !found { // a window that opened just now is listed when the windows are read again
			if ws, err = a.Screen.Src.Windows(); err != nil {
				return f, errors.New("the client cannot read where the windows are, so it cannot tell where this would go")
			}
			dark = p.Dark(ws)
			w, found = screen.Find(ws, id)
		}
		// Keys would go to a window the client does not see (one on another X screen of the display): what it is,
		// and so whether it is a terminal or a blanked app, cannot be told.
		if id != 0 && !found {
			return f, errors.New("the client cannot tell which window has the keyboard here")
		}
		meet(&f, w, ws, dark, p)
		// A window that runs what is typed into it, though a click there is a click (File Explorer's address bar): keys
		// that go there are decided as into a terminal.
		if f.terminal == "" && w.TypesCommands != "" && !f.own {
			f.terminal = w.TypesCommands
		}
		return f, nil
	}
	pts := [][]int{s.Coordinate}
	if s.Do == "left_click_drag" {
		pts = [][]int{s.Start, s.Coordinate}
	}
	for i, c := range pts {
		var at image.Point
		if c == nil {
			if at, err = a.Input.Pointer(); err != nil {
				return f, errors.New("the client cannot tell where the pointer is: " + err.Error())
			}
		} else {
			var ok bool
			if at, ok = shot.Point(c[0], c[1]); !ok {
				return f, fmt.Errorf("%d, %d is outside the last screenshot (%d×%d).", c[0], c[1], shot.W, shot.H)
			}
		}
		if i == 0 {
			f.at = at
		} else {
			f.to = at
		}
		w, _ := screen.At(ws, at)
		meet(&f, w, ws, dark, p)
	}
	return f, nil
}

// blindApp is what a step meets on a desktop that names no window to apps: decided as a terminal, said as none.
const blindApp = "an app your desktop does not name"

// blindFacts are what a step meets on a desktop that tells no app which window is at a point or has the keyboard
// (Wayland, §2.8, §5.4): only its points. Any window could be there, a terminal or a Run dialog too, so the step is
// decided as typed into a terminal as well: Run commands decides it too (§2.2), and no grant of the mouse and keyboard
// covers it alone. While any app is blanked, nothing is sent, as no screenshot is taken: one of its windows could be
// there. While a window of the client's own is open, nothing is sent (§2.8, its rule 1 on Wayland).
func (a *Agent) blindFacts(s step, shot fit.Shot, p screen.Private, f facts) (facts, error) {
	f.blind, f.terminal = true, blindApp
	for _, b := range p.Blanked {
		if strings.TrimSpace(b) != "" {
			f.blanked = strings.TrimSpace(b)
			break
		}
	}
	if ui.Showing(a.Asker) {
		f.own = true
	}
	if !s.pointer() {
		return f, nil
	}
	pts := [][]int{s.Coordinate}
	if s.Do == "left_click_drag" {
		pts = [][]int{s.Start, s.Coordinate}
	}
	for i, c := range pts {
		if c == nil { // where the pointer is: the desktop's, not a window the client could name
			continue
		}
		at, ok := shot.Point(c[0], c[1])
		if !ok {
			return f, fmt.Errorf("%d, %d is outside the last screenshot (%d×%d).", c[0], c[1], shot.W, shot.H)
		}
		if i == 0 {
			f.at = at
		} else {
			f.to = at
		}
	}
	return f, nil
}

// clickedOf is the window a click or a drag goes to (where its button is pressed; 0 for none, or another step): the one
// a click-to-focus desktop gives the keyboard after it.
func clickedOf(s step, f facts) uint32 {
	if _, c := clicks[s.Do]; (c || s.Do == "left_click_drag") && len(f.wins) > 0 {
		return f.wins[0]
	}
	return 0
}

// focusGrace is how long a key step that the question named for the window a click of the batch went to waits, at its
// turn, for that window to have the keyboard: the window manager, another program, gives it a moment after the click.
const focusGrace = 300 * time.Millisecond

// keyboardTo reads the facts of a key step again until the window want has the keyboard, for focusGrace at most.
func (a *Agent) keyboardTo(ctx context.Context, s step, shot fit.Shot, f facts, want uint32) facts {
	for end := time.Now().Add(focusGrace); f.into() != want && time.Now().Before(end); {
		select {
		case <-ctx.Done():
			return f
		case <-time.After(10 * time.Millisecond):
		}
		now, err := a.factsOf(s, shot, a.privateNow())
		if err != nil {
			return f
		}
		f = now
	}
	return f
}

// decideStep decides one step of a batch now. bound is what the question named for it, when it named it: a step is
// bound to the window it met then, and another window there now (one of the same app too) is a change.
func (a *Agent) decideStep(j proto.Job, s step, f facts, bound *facts) terms.Decision {
	a.mu.Lock()
	t := a.st.Terms.Terms
	t.Cloned = a.cloned
	a.mu.Unlock()
	kind := s.kind()
	if kind == "" { // a wait needs no permission, but nothing goes on while paused
		switch {
		case t.Paused:
			return terms.Decision{Result: terms.Refuse, Reason: "paused"}
		case t.Cloned:
			return terms.Decision{Result: terms.Refuse, Reason: "cloned"}
		}
		return terms.Decision{Result: terms.Allowed}
	}
	// A locked screen refuses every step of the screen and of the mouse and keyboard; one that cannot be told refuses
	// the mouse and keyboard (§6.2), and no standing grant holds for either.
	locked := f.lock == screen.Locked || (kind == terms.Input && f.lock == screen.LockUnknown)
	t = noStandingWhile(t, f.lock)
	st := terms.Step{Terminal: f.terminal != "", Blanked: f.blanked != "", Own: f.own, Locked: locked, SecureDesktop: f.secure, Elevated: f.elevated != ""}
	if s.Do == "type" {
		st.Typed = s.Text
	}
	if s.pointer() || s.keyboard() {
		app := f.app
		st.App = &app
	}
	if bound != nil && st.App != nil {
		// Decide tells a change by the app's name; a step is bound to the very window the question named.
		asked := bound.app
		if !slices.Equal(bound.wins, f.wins) && asked == f.app {
			asked += " (another window)"
		}
		st.Asked = &asked
	}
	now := a.ms()
	return terms.Decide(t, grantsFor(a.Grants.List(now), j), terms.Job{Kind: kind, Chat: grantChat(j), Tainted: j.Tainted}, st, now)
}

// shotFor is the screenshot the model's coordinates are in: of the space the page names (the last screenshot the model
// saw), else the chat's last here, else the screen fitted as a screenshot would be.
func (a *Agent) shotFor(j proto.Job) fit.Shot {
	b := a.Screen.Src.Bounds()
	if sp := j.Act.Space; len(sp) == 2 && sp[0] > 0 && sp[1] > 0 && sp[0] <= 32768 && sp[1] <= 32768 {
		return fit.Shot{Screen: b, W: sp[0], H: sp[1]}
	}
	if s, ok := a.LastShot(j.Chat.ID); ok {
		return s
	}
	w, h := fit.Size(b.Dx(), b.Dy(), fit.Default)
	return fit.Shot{Screen: b, W: w, H: h}
}

// describe is a step as the question names it (§1.6), with the app it meets; typed text in full.
func describe(s step, f facts) string {
	in, into := "", ""
	if f.app != "" {
		in, into = ", in "+f.app, " into "+f.app
	}
	held := ""
	if s.mods != nil && s.Text != "" {
		held = " with " + OneLine(s.Text)
	}
	at := func(c []int) string { return fmt.Sprintf("%d, %d", c[0], c[1]) }
	where := func() string {
		if s.Coordinate == nil {
			return "where the pointer is"
		}
		return "at " + at(s.Coordinate)
	}
	terminal := ""
	if f.terminal != "" {
		terminal = " ⟵ typing into a terminal runs commands"
	}
	switch s.Do {
	case "screenshot":
		return "Take a screenshot"
	case "zoom":
		return fmt.Sprintf("Look closer at %d, %d to %d, %d", s.Region[0], s.Region[1], s.Region[2], s.Region[3])
	case "cursor_position":
		return "Say where the pointer is"
	case "left_click_drag":
		return "Drag from " + at(s.Start) + " to " + at(s.Coordinate) + held + in
	case "mouse_move":
		return "Move the mouse to " + at(s.Coordinate) + in
	case "scroll":
		how := s.Direction
		if s.Amount > 0 {
			how += fmt.Sprintf(" %d", s.Amount)
		}
		if s.Coordinate != nil {
			how += " at " + at(s.Coordinate)
		}
		return "Scroll " + how + held + in
	case "type":
		return fmt.Sprintf("Type %s%s: %s%s", count(len([]rune(s.Text)), "character"), into, strings.ReplaceAll(s.Text, "\n", "⟦U+000A⟧"), terminal)
	case "key":
		times := ""
		if s.Repeat > 1 {
			times = fmt.Sprintf(" %d times", s.Repeat)
		}
		inApp := ""
		if f.app != "" {
			inApp = " in " + f.app
		}
		return "Press " + OneLine(strings.TrimSpace(s.Text)) + times + inApp + terminal
	case "wait":
		return "Wait " + count(int(s.Duration+0.5), "second")
	}
	return clicks[s.Do].did + " " + where() + held + in
}

func count(n int, one string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %ss", n, one)
}

// logLine is a step as the log writes it: as the question names it, without the typed text, which the log keeps apart
// (and leaves out when the person chose that).
func logLine(s step, f facts) string {
	d := strings.Replace(describe(s, f), ", in ", " in ", 1)
	if s.Do == "type" {
		d, _, _ = strings.Cut(d, ":")
	}
	d = strings.TrimSuffix(d, " ⟵ typing into a terminal runs commands")
	return strings.ToLower(d[:1]) + d[1:] // one line of the log holds every step: "Click …; type …"
}

// BatchQuestionFor writes the one question of a batch (§1.6): whose chat, and each step it covers with the app it meets,
// numbered as in the batch, in a box that shows typed text in full, as show() writes it. A question of steps that only
// see the screen is the screen's question, with where the picture goes; one that covers a screenshot among the mouse
// and keyboard names the blanked apps too.
func BatchQuestionFor(j proto.Job, steps []step, asked []int, f map[int]facts, s terms.Settings) ui.Question {
	var lines []string
	var flagged []terms.Risk
	sees, acts := false, false
	for _, i := range asked {
		lines = append(lines, fmt.Sprintf("%d. %s", i+1, describe(steps[i], f[i])))
		if f[i].terminal != "" && steps[i].Do == "type" {
			flagged = append(flagged, terms.RisksOf(steps[i].Text, "bash")...)
		}
		switch steps[i].kind() {
		case terms.Screen:
			sees = true
		case terms.Input:
			acts = true
		}
	}
	box := show.Show(strings.Join(lines, "\n"))
	allow := "Allow once"
	if len(asked) > 1 {
		allow = fmt.Sprintf("Allow these %d", len(asked))
	}
	blind := false
	for _, i := range asked {
		blind = blind || f[i].blind
	}
	q := ui.Question{
		Title:   "Sleutel asks to use the mouse and keyboard",
		Lines:   []string{fmt.Sprintf("For the chat “%s”:", OneLine(j.Chat.Title))},
		Box:     box,
		Notes:   append([]string{}, box.Warnings...),
		Buttons: []string{allow, fmt.Sprintf("Allow this chat for %d minutes", s.ChatMinutes), "Don't allow"},
		Footer:  fmt.Sprintf("If you don't answer within %d seconds, the answer is No.", s.QuestionSeconds),
		Timeout: time.Duration(s.QuestionSeconds) * time.Second,
	}
	if !acts { // the screen only: "Allow this chat" holds for seeing the screen, and the question says so
		screenQ := ScreenQuestionFor(j, s)
		q.Title, q.Lines = screenQ.Title, screenQ.Lines
	} else if line := blankedLine(s.Blanked); sees && line != "" {
		q.Lines = append(q.Lines, line)
	}
	if line := terms.RiskLine(flagged); line != "" {
		q.Notes = append(q.Notes, line)
	}
	if line := taintLine(j); line != "" {
		q.Notes = append(q.Notes, line)
	}
	switch {
	case acts && blind: // the desktop names no app: Sleutel cannot tell another one is there by then
		q.Notes = append(q.Notes, BlindNote)
	case acts:
		q.Notes = append(q.Notes, "Sleutel stops if another app is there by then.")
	}
	return q
}

// A clock of a batch: its time limit and the last time it reached the server, both held while its question is open.
type clock struct {
	mu       sync.Mutex
	deadline time.Time
	reached  time.Time
	held     time.Time
}

func (c *clock) hold(now time.Time) { c.mu.Lock(); c.held = now; c.mu.Unlock() }
func (c *clock) go_(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.held.IsZero() {
		d := now.Sub(c.held)
		c.deadline, c.reached, c.held = c.deadline.Add(d), c.reached.Add(d), time.Time{}
	}
}
func (c *clock) reach(now time.Time) {
	c.mu.Lock()
	if c.held.IsZero() {
		c.reached = now
	}
	c.mu.Unlock()
}

// asking says whether the batch's question is open.
func (c *clock) asking() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.held.IsZero()
}

// over says why the batch must stop now, or nil.
func (c *clock) over(now time.Time, server time.Duration) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch {
	case !c.held.IsZero():
		return nil
	case now.After(c.deadline):
		return errBatchTime
	case now.Sub(c.reached) > server:
		return errServerLost
	}
	return nil
}

func or(d, def time.Duration) time.Duration {
	if d > 0 {
		return d
	}
	return def
}

// stepper is a server that hears how far a batch is (proto.Client).
type stepper interface {
	Step(ctx context.Context, job string, step int) ([]string, error)
}

// batch does a batch job.
func (a *Agent) batch(ctx context.Context, j proto.Job) {
	if a.Screen == nil || (a.Input == nil && needsHands(j.Act.Steps)) {
		if a.Screen != nil && a.NoInput != "" { // a desktop that gives no app the mouse and keyboard with consent
			a.refuseWords(ctx, j, "no-input", a.NoInput)
			return
		}
		a.refuse(ctx, j, "no-input")
		return
	}
	steps, reason, words := stepsOf(j.Act.Steps)
	if reason != "" {
		a.post(ctx, proto.Result{Job: j.ID, Status: "refused", Reason: reason, Words: words})
		e := a.entry(j)
		e.Decision = "Not allowed: " + words
		a.note(e)
		return
	}
	settings := a.State().Terms.Settings
	shot := a.shotFor(j)

	bctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	a.mu.Lock()
	a.active[j.ID] = func() { cancel(a.stopCause(j.ID)) }
	a.acting[j.ID] = true
	stopped := a.stopped[j.ID]
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		delete(a.active, j.ID)
		delete(a.acting, j.ID)
		a.lastEnd = a.ms()
		a.mu.Unlock()
	}()
	if stopped {
		cancel(a.stopCause(j.ID))
	}

	clk := &clock{deadline: a.now().Add(or(a.BatchLimit, BatchLimit)), reached: a.now()}
	at := 0 // the step the batch is at, for the server
	var atMu sync.Mutex
	server := or(a.ServerLimit, ServerLimit)
	var stepActs atomic.Bool // a step of the screen or of the mouse and keyboard is being done now
	go a.watch(bctx, j, clk, cancel, server, func() int { atMu.Lock(); defer atMu.Unlock(); return at }, stepActs.Load)

	var (
		out      []proto.Step
		opened   bool // the desktop's session of the mouse and keyboard was begun (sessioned)
		ended    bool
		asked    bool
		answer   terms.Answer
		question []int
		bound    = map[int]facts{}
		clicked  = map[int]bool{} // the key steps the question named for the window a click of the batch goes to
		via      string
		pictures int
		framed   bool
		typed    []string
		summary  []string
		// The take-over watch, from the first step that uses the mouse or keyboard to the end: the person's press
		// counts as their answer while the question is open and a moment after (heldTill, Unix ns), not as a take-over.
		stopWatch func()
		heldTill  atomic.Int64
		stoppedBy error // why the step that ended the batch was stopped, for the log
	)
	end := func(st proto.Step) { out = append(out, st); ended = true }
	why := func() error { return context.Cause(bctx) }
	// stopStep is the step a stop (of a step of kind) ended the batch with.
	stopStep := func(err error, kind string) proto.Step {
		stoppedBy = err
		st := proto.Step{Status: "stopped"}
		var here *hereStop
		switch {
		case err == errBatchTime || err == errServerLost || err == errTakeover:
			st.Reason = err.Error()
		case err == errLocked: // as a step decided on a locked screen is
			st.Status, st.Reason = "refused", "locked"
		case errors.As(err, &here):
			st.Reason = here.stepReason(kind)
		}
		return st
	}
	// watch starts the take-over watch, once; it says whether the person can be heard taking over. Where they cannot
	// (a watch without a channel), nothing uses the mouse and keyboard: the person would have no hand on it but the
	// stop key.
	deaf := false
	watch := func() bool {
		if stopWatch != nil || a.Takeover == nil {
			return !deaf
		}
		person, stop := a.Takeover.Watch()
		stopWatch = stop
		if person == nil {
			deaf = true
			return false
		}
		// A watch of the desktop's session hears its end, never a press: no press that answered the question is in it.
		_, sessionEnds := a.Takeover.(sessioned)
		go func() {
			for {
				select {
				case <-bctx.Done():
					return
				case <-person:
					if !sessionEnds && time.Now().UnixNano() < heldTill.Load() {
						continue
					}
					a.tookOver()
					cancel(errTakeover)
					return
				}
			}
		}()
		return true
	}
	for i := 0; i < len(steps) && !ended; i++ {
		atMu.Lock()
		at = i
		atMu.Unlock()
		if err := why(); err != nil {
			end(stopStep(err, steps[i].kind()))
			break
		}
		s := steps[i]
		// What the system does not let the client do is refused by it, before the step meets the screen (without the
		// grant it cannot read where keys go) and before any question; the terms of its kind decide first.
		if words := a.osRefusal(s); words != "" {
			f := facts{lock: a.lockState()}
			if d := a.decideOf(j, s.kind()); d.Result == terms.Refuse {
				end(refusedStep(d, f))
			} else {
				end(proto.Step{Status: "refused", Reason: "refused-by-os", Words: words})
			}
			continue
		}
		f, err := a.factsOf(s, shot, a.privateNow())
		if err != nil {
			end(proto.Step{Status: "failed", Words: err.Error()})
			break
		}
		var b *facts
		if bf, ok := bound[i]; ok {
			b = &bf
			if clicked[i] { // named for the window a click before it went to: the window manager gives it the keyboard
				f = a.keyboardTo(bctx, s, shot, f, bf.into())
				if err := why(); err != nil { // stopped while it waited: a stop, not a change of the screen
					end(stopStep(err, s.kind()))
					break
				}
			}
		}
		d := a.decideStep(j, s, f, b)
		// For a while after the person took over, nothing asks and nothing uses the mouse and keyboard (§1.8).
		if d.Result != terms.Refuse && (s.kind() == terms.Input || d.Result == terms.Asks) && a.inTakeoverPause() {
			end(proto.Step{Status: "stopped", Reason: errTakeover.Error()})
			continue
		}
		switch {
		case d.Result == terms.Refuse:
			end(refusedStep(d, f))
			continue
		case d.Result == terms.Asks && b != nil: // named in the question and allowed there
		case d.Result == terms.Asks && asked: // asks now, but did not when the question was asked: not what the person saw
			end(proto.Step{Status: "refused", Reason: "changed", Text: f.app})
			continue
		case d.Result == terms.Asks:
			// The one question: this step and every later one that asks, each with what it meets now.
			// A key step after a click or drag of the batch is named for the window that click goes to.
			fs := map[int]facts{i: f}
			question = []int{i}
			front := clickedOf(s, f)
			byClick := map[int]bool{}
			for k := i + 1; k < len(steps); k++ {
				fk, err := a.factsWith(steps[k], shot, a.privateNow(), front)
				if err != nil {
					continue // it fails at its turn
				}
				if c := clickedOf(steps[k], fk); c != 0 {
					front = c
				}
				if a.decideStep(j, steps[k], fk, nil).Result == terms.Asks {
					question, fs[k] = append(question, k), fk
					byClick[k] = front != 0 && steps[k].keyboard()
				}
			}
			clk.hold(a.now())
			heldTill.Store(1 << 62)
			ans, stoppedNow := a.askWith(bctx, j, settings, BatchQuestionFor(j, steps, question, fs, settings))
			heldTill.Store(time.Now().Add(answerGrace).UnixNano())
			clk.go_(a.now())
			a.mu.Lock() // the question had its own stop; a Stop of the page ends the batch again
			a.active[j.ID] = func() { cancel(a.stopCause(j.ID)) }
			stoppedNow = stoppedNow || a.stopped[j.ID]
			a.mu.Unlock()
			asked, answer = true, ans
			if stoppedNow || (why() != nil && !ans.Allows()) {
				cause := why()
				if stoppedNow {
					cause = a.stopCause(j.ID)
				}
				end(stopStep(cause, s.kind()))
				continue
			}
			if !ans.Allows() {
				st := "denied"
				if ans == terms.Timeout {
					st = "timeout"
				}
				end(proto.Step{Status: st})
				continue
			}
			for _, k := range question {
				bound[k], clicked[k] = fs[k], byClick[k]
			}
			if ans == terms.Chat {
				for _, kind := range kindsOf(steps, question) {
					a.Grants.Add(grantChat(j), kind, a.ms(), time.Duration(settings.ChatMinutes)*time.Minute)
				}
			}
			if cancels, err := a.stateWithin(bctx, j.ID, "running"); err == nil {
				clk.reach(a.now())
				if len(cancels) > 0 {
					go a.Cancel(cancels)
				}
			}
			// Paused, turned off, a blanked app added, or the screen changed while the question was open: the step is
			// decided again.
			f, err = a.factsOf(s, shot, a.privateNow())
			if err != nil {
				end(proto.Step{Status: "failed", Words: err.Error()})
				continue
			}
			bf := fs[i]
			if d2 := a.decideStep(j, s, f, &bf); d2.Result == terms.Refuse {
				end(refusedStep(d2, f))
				continue
			}
		default:
			if via == "" {
				via = d.Via
			}
		}
		// The watch begins with the first step of the mouse and keyboard, after its question; where it cannot hear the
		// person, the step is refused before the frame shows or anything is sent.
		if s.kind() == terms.Input && !watch() {
			end(proto.Step{Status: "refused", Reason: "no-input", Words: TakeoverUnheardWords})
			continue
		}
		// A desktop that opens the mouse and keyboard for a session (Wayland's RemoteDesktop) opens them now, after the
		// terms and the client's own question, and shows its own dialog where the person made no choice yet; its time
		// is not the batch's, as a question's is not. Its no is the person's answer: the batch asks it nothing more.
		if hs, ok := a.Input.(sessioned); ok && s.kind() == terms.Input && !opened {
			opened = true
			clk.hold(a.now())
			err := hs.Begin(bctx)
			clk.go_(a.now())
			if err != nil {
				end(openedStep(err, why(), func(err error) proto.Step { return stopStep(err, s.kind()) }))
				continue
			}
			// The desktop's dialog can stay open a while: a screen that locked meanwhile is refused now.
			if a.lockState() == screen.Locked {
				cancel(errLocked)
			}
		}
		if !framed {
			framed = true
			a.frameOn()
			if !asked {
				if cancels, err := a.stateWithin(bctx, j.ID, "running"); err == nil {
					clk.reach(a.now())
					if len(cancels) > 0 {
						go a.Cancel(cancels)
					}
				}
			}
		}
		summary = append(summary, logLine(s, f))
		if s.Do == "type" {
			typed = append(typed, s.Text)
		}
		if err := why(); err != nil { // stopped, past a limit or without the server while the step was decided
			end(stopStep(err, s.kind()))
			break
		}
		stepActs.Store(s.kind() != "")
		st := a.doStep(bctx, j, s, f, &shot, a.privateNow(), &pictures)
		stepActs.Store(false)
		if st.Status == "stopped" && st.Reason == errTakeover.Error() { // the desktop ended its session: the person's stop
			cancel(errTakeover)
		}
		if err := why(); err != nil && st.Status != "done" {
			st = stopStep(err, s.kind())
		}
		out = append(out, st)
		if st.Status != "done" {
			ended = true
		}
	}
	if stopWatch != nil {
		stopWatch()
	}
	if a.Input != nil {
		a.Input.Release()
	}
	// The desktop's session ends with the batch, whatever ended it, so that its sharing mark shows only while
	// Sleutel acts.
	if hs, ok := a.Input.(sessioned); ok {
		hs.End()
	}
	if framed {
		a.frameLater()
	}
	a.postBatch(ctx, j, steps, out, asked, answer, via, settings, summary, typed, stoppedBy)
}

// privateNow is what a screenshot must not show and a step must not touch, by the terms as they are now: an app added to
// the blanked ones while a batch runs or its question is open (a narrowing) counts at once.
func (a *Agent) privateNow() screen.Private {
	return screen.Private{Blanked: a.State().Terms.Settings.Blanked, PID: os.Getpid()}
}

// kindsOf are the kinds of the steps a question named: "Allow this chat" holds for each of them, in this chat.
func kindsOf(steps []step, idx []int) []string {
	var out []string
	for _, i := range idx {
		if k := steps[i].kind(); k != "" && !slices.Contains(out, k) {
			out = append(out, k)
		}
	}
	return out
}

// refusedStep is a step the terms refused: the app it met, and why when the lock could not be told or the desktop names
// no app.
func refusedStep(d terms.Decision, f facts) proto.Step {
	st := proto.Step{Status: "refused", Reason: d.Reason, Text: refusedText(d.Reason, f)}
	switch {
	case d.Reason == "locked" && f.lock == screen.LockUnknown:
		st.Words = UnknownLockWords
	case f.blind && d.Reason == "terminal":
		st.Words = BlindTerminalWords
	case f.blind && d.Reason == "blanked":
		st.Words = BlindBlankedWords
	}
	return st
}

// A sessioned device opens the mouse and keyboard only for a session the desktop shows while it lasts (Wayland's
// RemoteDesktop, input.Wayland): begun at a batch's first step of the mouse and keyboard and ended with the batch.
type sessioned interface {
	Begin(ctx context.Context) error
	End()
}

// openedStep is the step whose session did not begin: the desktop's no in its words, a stop of the batch, or its error.
func openedStep(err, stoppedBy error, stop func(error) proto.Step) proto.Step {
	var refused *input.Refused
	switch {
	case errors.As(err, &refused):
		return proto.Step{Status: "refused", Reason: "refused-by-os", Words: refused.Words}
	case stoppedBy != nil:
		return stop(stoppedBy)
	}
	return proto.Step{Status: "failed", Words: err.Error()}
}

// refusedText is what a refused step says back: the app it met (the blanked app, the terminal, the app there now), never
// the client's own windows, and none where the desktop names no app.
func refusedText(reason string, f facts) string {
	if f.blind {
		return ""
	}
	switch reason {
	case "blanked":
		return f.blanked
	case "terminal":
		return f.terminal
	case "elevated":
		return f.elevated
	case "changed", "not-in-apps":
		return f.app
	}
	return ""
}

// watch keeps a batch within its limits while it runs: it tells the server how far it is (or that the device asks, while
// the question is open), hears a Stop of the page in the answer, and stops the batch past its time, when the server
// has not been reached for too long, or when the screen locks in the middle of a step (acts: a step of the screen or of
// the mouse and keyboard is being done). The server is told on a goroutine of its own, one request at a time and each for
// as long as the batch may go without it: a request that hangs (the network went away) must not keep the limits from
// being checked.
func (a *Agent) watch(ctx context.Context, j proto.Job, clk *clock, cancel context.CancelCauseFunc, server time.Duration, at func() int, acts func() bool) {
	every := or(a.StateEvery, StateEvery)
	tick := time.NewTicker(min(every, 50*time.Millisecond))
	defer tick.Stop()
	next := a.now().Add(every)
	nextLock := time.Now().Add(lockEvery)
	var telling atomic.Bool
	tell := func() {
		defer telling.Store(false)
		sctx, done := context.WithTimeout(ctx, server)
		defer done()
		s, steps := a.Server.(stepper)
		post := func(asking bool) ([]string, error) {
			switch {
			case asking: // the question is open: the page says the device asks, not that Sleutel acts
				return a.Server.State(sctx, j.ID, "asking")
			case steps:
				return s.Step(sctx, j.ID, at())
			}
			return a.Server.State(sctx, j.ID, "running")
		}
		asking := clk.asking()
		cancels, err := post(asking)
		reached := err == nil
		if asking && !clk.asking() {
			// The person answered while that report was on its way: it may have reached the server after the batch
			// said that it runs, so the page hears again, after it, that Sleutel acts.
			more, err := post(false)
			cancels, reached = append(cancels, more...), reached || err == nil
		}
		if reached {
			clk.reach(a.now())
			if len(cancels) > 0 {
				go a.Cancel(cancels)
			}
		}
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		if now := a.now(); !now.Before(next) && telling.CompareAndSwap(false, true) {
			next = now.Add(every)
			go tell()
		}
		if err := clk.over(a.now(), server); err != nil {
			cancel(err)
			return
		}
		// A screen that locks while a step of the screen or of the mouse and keyboard is being done ends the batch at
		// once (§1.7), also in the middle of a step that types: its keys would go to the lock screen. Between such
		// steps (a wait, the client's own question) each next step is decided with the lock as it is then.
		if now := time.Now(); !now.Before(nextLock) && acts() {
			nextLock = now.Add(lockEvery)
			if a.lockState() == screen.Locked {
				cancel(errLocked)
				return
			}
		}
	}
}

// stateWithin tells the server the state of a job, waiting at most as long as a batch may go without it: a request
// that hangs must not keep a job from going on to its limits, which the watch checks meanwhile.
func (a *Agent) stateWithin(ctx context.Context, job, state string) ([]string, error) {
	sctx, done := context.WithTimeout(ctx, or(a.ServerLimit, ServerLimit))
	defer done()
	return a.Server.State(sctx, job, state)
}

// doStep does one step that was allowed.
func (a *Agent) doStep(ctx context.Context, j proto.Job, s step, f facts, shot *fit.Shot, p screen.Private, pictures *int) proto.Step {
	failed := func(err error) proto.Step { return proto.Step{Status: "failed", Words: err.Error()} }
	done := proto.Step{Status: "done"}
	picture := func(r image.Rectangle) proto.Step {
		img, err := a.Screen.TakeWithin(ctx, r, p)
		if ctx.Err() != nil {
			// Stopped while the desktop took it (its portal can take long): a picture it gave all the same is not
			// sent, and the batch's loop says why it stopped.
			return proto.Step{Status: "stopped"}
		}
		var refused *screen.Refused
		if errors.As(err, &refused) { // the desktop's no ends the batch: it is asked nothing more in it (§2.7)
			return proto.Step{Status: "refused", Reason: "refused-by-os", Words: refused.Words}
		}
		if err != nil {
			return failed(err)
		}
		pic, err := fit.Make(img, fit.Default, "")
		if err != nil {
			return failed(err)
		}
		data := pic.Base64()
		if *pictures+len(data) > maxPictures {
			return failed(errors.New("the screenshots of these actions are too large together; take them in another turn"))
		}
		*pictures += len(data)
		if r.Empty() {
			*shot = fit.Shot{Screen: a.Screen.Src.Bounds(), W: pic.W, H: pic.H}
			a.keepShot(j, *shot)
		}
		return proto.Step{Status: "done", Image: &proto.Image{Type: pic.Type, Data: data, W: pic.W, H: pic.H}}
	}
	var err error
	switch s.Do {
	case "screenshot":
		return picture(image.Rectangle{})
	case "zoom":
		r, ok := shot.Region(s.Region[0], s.Region[1], s.Region[2], s.Region[3])
		if !ok {
			return failed(fmt.Errorf("%d, %d to %d, %d is no part of the last screenshot (%d×%d).", s.Region[0], s.Region[1], s.Region[2], s.Region[3], shot.W, shot.H))
		}
		return picture(r)
	case "cursor_position":
		p, err := a.Input.Pointer()
		if err != nil {
			return failed(err)
		}
		x, y := shot.Pixel(p)
		return proto.Step{Status: "done", Text: fmt.Sprintf("%d, %d", x, y)}
	case "mouse_move":
		err = a.Input.Move(f.at)
	case "left_click_drag":
		err = a.Input.Drag(f.at, f.to, s.mods)
	case "scroll":
		if s.Coordinate != nil {
			err = a.Input.Move(f.at)
		}
		amount := s.Amount
		if amount == 0 { // the toolset's own default
			amount = 3
		}
		if err == nil {
			err = a.Input.Scroll(s.Direction, amount, s.mods)
		}
	case "type":
		err = a.Input.Type(ctx, s.Text, f.into())
	case "key":
		err = a.Input.Keys(ctx, s.keys, max(s.Repeat, 1), f.into())
	case "wait":
		select {
		case <-ctx.Done():
			err = ctx.Err()
		case <-time.After(time.Duration(s.Duration * float64(time.Second))):
		}
	default:
		c := clicks[s.Do]
		if s.Coordinate != nil {
			err = a.Input.Move(f.at)
		}
		if err == nil {
			err = a.Input.Click(c.button, c.times, s.mods)
		}
	}
	if errors.Is(err, input.ErrEnded) {
		// The desktop ended its session in the middle of the step: the person stopped the sharing it shows, which is
		// their hand on the mouse and keyboard (§1.8).
		a.tookOver()
		return proto.Step{Status: "stopped", Reason: errTakeover.Error()}
	}
	if errors.Is(err, input.ErrOwnWindow) {
		// A window of the client's own opened in the middle of the step (a confirmation, the pairing): nothing more is
		// sent while it is open, and the batch ends as it would have had the window been open at the step's turn.
		a.Input.Release()
		return proto.Step{Status: "refused", Reason: "own"}
	}
	if errors.Is(err, input.ErrFocusMoved) {
		// Another window took the keyboard in the middle of the step: no key went there (internal/input holds the
		// server for each one), and the batch stops as changed, naming the app in front now.
		a.Input.Release()
		now, _ := a.factsOf(s, *shot, p)
		return proto.Step{Status: "refused", Reason: "changed", Text: now.app}
	}
	if err != nil {
		return failed(err)
	}
	return done
}

// postBatch posts what a batch came to (PROTOCOL.md, A result) and writes its line in the log: its steps up to the one
// that ended it; the status of that one, or done; and the decision that let it go, when none of its steps was
// not allowed, not answered, stopped or failed. stoppedBy is why a stopped last step was stopped (nil: not known).
func (a *Agent) postBatch(ctx context.Context, j proto.Job, steps []step, out []proto.Step, asked bool, answer terms.Answer, via string, s terms.Settings, summary, typed []string, stoppedBy error) {
	r := proto.Result{Job: j.ID, Status: "done", Steps: out}
	if asked && answer.Allows() {
		via = string(answer)
	}
	last := proto.Step{Status: "done"}
	if len(out) > 0 {
		last = out[len(out)-1]
	}
	if last.Status != "done" {
		r.Status, r.Reason, r.Words = last.Status, last.Reason, last.Words
	}
	if via != "" && (last.Status == "done" || last.Status == "refused") {
		r.Decision = decision(via)
	}
	a.post(ctx, r)

	e := a.entry(j)
	e.What = strings.Join(summary, "; ")
	if e.What != "" {
		e.What = strings.ToUpper(e.What[:1]) + e.What[1:]
	}
	e.Typed = strings.Join(typed, " · ")
	switch {
	case last.Status == "denied":
		e.Decision = "Asked: not allowed"
	case last.Status == "timeout":
		e.Decision = "No answer"
	case asked && answer.Allows(): // a question that a stop closed was not answered
		e.Decision = decisionWords(string(answer), true, s.ChatMinutes)
	case via != "":
		e.Decision = decisionWords(via, false, s.ChatMinutes)
	case last.Status == "refused" && len(out) == 1:
		e.Decision = "Not allowed: " + stepWords(last, steps[0].kind())
	}
	if last.Status == "done" {
		e.Result = fmt.Sprintf("Done: %d of %d actions", len(out), len(steps))
	} else if !(last.Status == "refused" && len(out) == 1) && last.Status != "denied" && last.Status != "timeout" {
		words := stepWords(last, steps[len(out)-1].kind())
		var here *hereStop
		if last.Status == "stopped" && errors.As(stoppedBy, &here) {
			words = here.Error() // what happened on this computer, also where the step's reason cannot say it
		}
		e.Result = fmt.Sprintf("Stopped at action %d of %d: %s", len(out), len(steps), words)
	}
	a.note(e)
}

// stepWords say in the log why a step (of a kind) ended the batch.
func stepWords(st proto.Step, kind string) string {
	switch {
	case st.Status == "failed" || st.Words != "":
		return st.Words
	case st.Status == "stopped" && st.Reason == "":
		return "stopped in Sleutel"
	}
	if w, ok := batchWords[st.Reason]; ok {
		return w
	}
	if st.Reason == "off" {
		return offWords[kind]
	}
	if w, ok := reasonWords[st.Reason]; ok {
		return w
	}
	return st.Reason
}

// tookOver notes that the person at this computer took over the mouse or keyboard now.
func (a *Agent) tookOver() {
	a.mu.Lock()
	a.tookAt = a.ms()
	a.mu.Unlock()
}

// inTakeoverPause says whether the person took over less than TakeoverPause ago: they are at the computer and using it,
// so Sleutel asks nothing and does not use the mouse and keyboard yet.
func (a *Agent) inTakeoverPause() bool {
	a.mu.Lock()
	at := a.tookAt
	a.mu.Unlock()
	return at != 0 && a.ms()-at < or(a.TakeoverPause, TakeoverPause).Milliseconds()
}

// stopCause is why a job is stopped now: what this computer stopped it for (the stop key, a take-over; a pause or Off
// here), else Stop in Sleutel.
func (a *Agent) stopCause(id string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if c := a.why[id]; c != nil {
		return c
	}
	return errStopped
}
