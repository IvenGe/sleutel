//go:build linux

// The tests of the batch job, the mouse and keyboard (DESIGN device-control §1.6, §1.7, §2.3, §4.4, §4.6): one question
// for the steps that ask, each step decided at its turn by the terms here, bound to the window the question named,
// refused on a blanked app, on the client's own window and on a terminal while Run commands is off, mapped from the
// pixels of the last screenshot, and stopped by its limits. A pretend screen and pretend hands stand in for the X
// server; batch_x11_test.go does the same with test windows on a real one.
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
	"testing"
	"time"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/input"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Pretend hands: what Sleutel did with the mouse and keyboard, in order, and the window each text and key was meant
// for. typeErr, when set, is what typing gives (another window took the keyboard, say), and onType what happens on the
// screen meanwhile.
type hands struct {
	mu      sync.Mutex
	did     []string
	into    []uint32
	at      image.Point
	err     error
	typeErr error
	onType  func()
	onClick func() // what happens on the screen when Sleutel clicks (a click-to-focus desktop moves the keyboard)
	// typing, when set, is told when a type step begins, and the step then types until its context ends.
	typing chan struct{}
}

func (h *hands) add(s string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.did = append(h.did, s)
	return h.err
}
func (h *hands) seen() []string { h.mu.Lock(); defer h.mu.Unlock(); return slices.Clone(h.did) }
func (h *hands) Move(p image.Point) error {
	h.mu.Lock()
	h.at = p
	h.mu.Unlock()
	return h.add(fmt.Sprintf("move %d,%d", p.X, p.Y))
}
func (h *hands) Click(b input.Button, times int, mods []uint32) error {
	h.mu.Lock()
	on := h.onClick
	h.mu.Unlock()
	err := h.add(fmt.Sprintf("click %d×%d%x", b, times, mods))
	if on != nil {
		on()
	}
	return err
}
func (h *hands) Drag(from, to image.Point, mods []uint32) error {
	return h.add(fmt.Sprintf("drag %d,%d-%d,%d%x", from.X, from.Y, to.X, to.Y, mods))
}
func (h *hands) Scroll(dir string, n int, mods []uint32) error {
	return h.add(fmt.Sprintf("scroll %s %d%x", dir, n, mods))
}
func (h *hands) Type(ctx context.Context, text string, into uint32) error {
	h.mu.Lock()
	h.into = append(h.into, into)
	on, failed, typing := h.onType, h.typeErr, h.typing
	h.mu.Unlock()
	if err := h.add("type " + text); err != nil {
		return err
	}
	if on != nil {
		on()
	}
	if typing != nil {
		typing <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}
	return failed
}
func (h *hands) Keys(ctx context.Context, keys [][]uint32, repeat int, into uint32) error {
	h.mu.Lock()
	h.into = append(h.into, into)
	h.mu.Unlock()
	return h.add(fmt.Sprintf("keys %x×%d", keys, repeat))
}
func (h *hands) Pointer() (image.Point, error) { h.mu.Lock(); defer h.mu.Unlock(); return h.at, nil }
func (h *hands) Release()                      { h.add("release") }

func (d *desk) Focus() (uint32, error) {
	d.mu.Lock()
	id, on := d.focused, d.onFocus
	d.mu.Unlock()
	if on != nil {
		on()
	}
	return id, nil
}

func (d *desk) put(w screen.Window) { d.mu.Lock(); d.windows = append(d.windows, w); d.mu.Unlock() }

// The windows of the pretend screen, besides 1Password (desk.Windows): Firefox over the middle, a terminal at the top
// right, and a window of the client itself at the bottom right.
var (
	firefox  = screen.Window{ID: 20, Rect: image.Rect(400, 300, 1000, 800), Instance: "Navigator", Class: "Firefox", PID: 5000}
	terminal = screen.Window{ID: 30, Rect: image.Rect(1100, 100, 1800, 600), Instance: "xterm", Class: "XTerm", PID: 5100}
	notes    = screen.Window{ID: 60, Rect: image.Rect(50, 850, 350, 1050), Instance: "notes", Class: "Notes", PID: 5200}
)

func own() screen.Window {
	return screen.Window{ID: 40, Rect: image.Rect(1100, 700, 1500, 900), Instance: "sleutel-client", Class: "Sleutel client", Title: "Sleutel client: question", PID: os.Getpid()}
}

func withHands(w *world) (*desk, *hands) {
	d := withScreen(w)
	d.windows = []screen.Window{firefox, terminal, own(), notes}
	d.focused = firefox.ID
	h := &hands{}
	w.a.Input = h
	return d, h
}

func batchJob(id string, steps ...map[string]any) proto.Job {
	j := job(id, "")
	raw := make([]json.RawMessage, len(steps))
	for i, s := range steps {
		raw[i], _ = json.Marshal(s)
	}
	j.Act = proto.Act{Do: "batch", Space: []int{1456, 819}, Steps: raw}
	return j
}

func click(x, y int) map[string]any {
	return map[string]any{"do": "left_click", "coordinate": []int{x, y}}
}
func typeOf(text string) map[string]any {
	return map[string]any{"do": "type", "text": text}
}
func key(text string) map[string]any { return map[string]any{"do": "key", "text": text} }
func shot() map[string]any           { return map[string]any{"do": "screenshot"} }
func wait(s float64) map[string]any  { return map[string]any{"do": "wait", "duration": s} }

func statuses(r proto.Result) []string {
	var out []string
	for _, s := range r.Steps {
		out = append(out, strings.TrimSuffix(s.Status+":"+s.Reason, ":"))
	}
	return out
}

func once(context.Context, ui.Question) terms.Answer { return terms.Once }

func TestABatchAsksOneQuestionAndDoesItsStepsInOrder(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	d, h := withHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), typeOf("hello world"), key("Return"), shot())})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || r.Decision == nil || *r.Decision != "once" || !slices.Equal(statuses(r), []string{"done", "done", "done", "done"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if r.Steps[3].Image == nil || r.Steps[3].Image.W != 1456 || r.Steps[3].Image.H != 819 || r.Steps[0].Image != nil {
		t.Errorf("the screenshot of step 4: %+v", r.Steps[3].Image)
	}
	if got := h.seen(); !slices.Equal(got[:4], []string{"move 543,396", "click 1×1[]", "type hello world", "keys [[ff0d]]×1"}) {
		t.Errorf("did %q", got)
	}
	if len(w.who.asked) != 1 {
		t.Fatalf("%d questions", len(w.who.asked))
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel asks to use the mouse and keyboard" || !slices.Equal(q.Lines, []string{"For the chat “Plan the trip”:"}) ||
		q.Box.Text != "1. Click at 412, 300, in Firefox\n2. Type 11 characters into Firefox: hello world\n3. Press Return in Firefox\n4. Take a screenshot" ||
		!slices.Equal(q.Notes, []string{"Sleutel stops if another app is there by then."}) ||
		!slices.Equal(q.Buttons, []string{"Allow these 4", "Allow this chat for 15 minutes", "Don't allow"}) ||
		q.Footer != "If you don't answer within 60 seconds, the answer is No." || q.Timeout != 60*time.Second {
		t.Errorf("%+v", q)
	}
	if !strings.HasPrefix(strings.Join(w.srv.states, ","), "j-aaaaaaaaaaaa:asking,j-aaaaaaaaaaaa:running") {
		t.Errorf("states %v", w.srv.states)
	}
	if s, ok := w.a.LastShot("c1"); !ok || s.W != 1456 || s.H != 819 {
		t.Errorf("the screenshot of the batch is the chat's last: %+v %v", s, ok)
	}
	until(t, func() bool { s := d.seen(); return len(s) > 0 && s[len(s)-1] == "frame hidden" })
	if s := d.seen(); s[0] != "frame shown" {
		t.Errorf("the frame: %v", s)
	}
	es := w.log(t)
	e := es[len(es)-1]
	if e.Kind != terms.Input || e.Act != "batch" || e.What != "Click at 412, 300 in Firefox; type 11 characters into Firefox; press Return in Firefox; take a screenshot" ||
		e.Typed != "hello world" || e.Decision != "Asked: allowed once" || e.Result != "Done: 4 of 4 actions" {
		t.Errorf("%+v", e)
	}
}

func TestOneStepIsAllowedOnceAndAStepAllowedByAGrantIsNotInTheQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	_, h := withHands(w)
	h.at = image.Pt(543, 396)
	w.a.Grants.Add("c1", terms.Screen, now(), 15*time.Minute)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", shot(), map[string]any{"do": "double_click"})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || *r.Decision != "once" {
		t.Fatalf("%+v", r)
	}
	q := w.who.asked[0]
	if q.Box.Text != "2. Double-click where the pointer is, in Firefox" || q.Buttons[0] != "Allow once" {
		t.Errorf("%q %q", q.Box.Text, q.Buttons)
	}
}

func TestNoOrNoAnswerEndsTheBatchAndNothingIsDone(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), typeOf("hello"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "denied" || r.Decision != nil || !slices.Equal(statuses(r), []string{"denied"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Timeout }
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(412, 300))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "timeout" || !slices.Equal(statuses(r), []string{"timeout"}) {
		t.Fatalf("%+v", r)
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return s != "release" }) {
		t.Errorf("did %q", got)
	}
	es := w.log(t)
	if es[len(es)-2].Decision != "Asked: not allowed" || es[len(es)-1].Decision != "No answer" {
		t.Errorf("%+v", es[len(es)-2:])
	}
}

func TestUsingTheMouseAndKeyboardOffRefusesWithoutAQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "off" || len(w.who.asked) != 0 || len(h.seen()) > 1 {
		t.Fatalf("%+v", r)
	}
	if es := w.log(t); es[len(es)-1].Decision != "Not allowed: using the mouse and keyboard is off" {
		t.Errorf("%+v", es[len(es)-1])
	}
}

func TestAClickOnABlankedAppOrOnTheClientsOwnWindowIsRefused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	_, h := withHands(w)
	w.who.answer = once
	// 265, 190 of the shot is 349, 251 of the screen: 1Password.
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(265, 190))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "blanked" || len(r.Steps) != 1 || r.Steps[0].Text != "1Password" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	// 986, 607 is 1300, 800: the client's own window. Asked first for a key, then refused at its turn.
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", key("a"), click(986, 607))})
	r = w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "refused" || r.Reason != "own" || !slices.Equal(statuses(r), []string{"done", "refused:own"}) || r.Steps[1].Text != "" || *r.Decision != "once" {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if q := w.who.asked[0]; q.Box.Text != "1. Press a in Firefox" {
		t.Errorf("%q", q.Box.Text)
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return strings.HasPrefix(s, "click") || strings.HasPrefix(s, "move") }) {
		t.Errorf("did %q", got)
	}
	// Typing while the client's own window has the keyboard is refused as well.
	d := w.a.Screen.Src.(*desk)
	d.mu.Lock()
	d.focused = 40
	d.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", typeOf("yes"))})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Reason != "own" {
		t.Fatalf("%+v", r)
	}
}

func TestTypingIntoATerminalIsRefusedWithRunCommandsOffAndAskedAsACommandWithAsk(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	d.focused = terminal.ID
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("ls ~/Mail"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "terminal" || r.Steps[0].Text != "xterm" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	// A click into it too: what is clicked there can run what was typed.
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(1062, 228))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Reason != "terminal" {
		t.Fatalf("%+v", r)
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return s != "release" }) {
		t.Errorf("did %q", got)
	}
	next := w.a.State().Terms
	next.Terms.Commands = terms.Grant{Scope: terms.Ask}
	w.a.mu.Lock()
	w.a.st.Terms = next
	w.a.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", typeOf("ls ~/Mail"), key("Return"))})
	r = w.srv.result(t, "j-cccccccccccc")
	if r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	q := w.who.asked[len(w.who.asked)-1]
	if q.Box.Text != "1. Type 9 characters into xterm: ls ~/Mail ⟵ typing into a terminal runs commands\n2. Press Return in xterm ⟵ typing into a terminal runs commands" {
		t.Errorf("%q", q.Box.Text)
	}
	if got := h.seen(); !slices.Contains(got, "type ls ~/Mail") {
		t.Errorf("did %q", got)
	}
	// Allowed for the chat, the mouse and keyboard ask no more there, but a terminal still does: it needs commands too.
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Chat }
	w.a.Jobs([]proto.Job{batchJob("j-dddddddddddd", typeOf("ls"))})
	w.srv.result(t, "j-dddddddddddd")
	n := len(w.who.asked)
	w.a.Jobs([]proto.Job{batchJob("j-eeeeeeeeeeee", typeOf("pwd"))})
	if r := w.srv.result(t, "j-eeeeeeeeeeee"); r.Status != "done" || len(w.who.asked) != n+1 {
		t.Errorf("%+v, %d questions", r, len(w.who.asked)-n)
	}
	d.mu.Lock()
	d.focused = firefox.ID
	d.mu.Unlock()
	w.a.Jobs([]proto.Job{batchJob("j-ffffffffffff", typeOf("hello"))})
	if r := w.srv.result(t, "j-ffffffffffff"); r.Status != "done" || *r.Decision != "chat" || len(w.who.asked) != n+1 {
		t.Errorf("%+v, %d questions", r, len(w.who.asked)-n)
	}
}

func TestAStepBoundToOneWindowStopsAsChangedWhenAnotherTookThePointOrTheFocus(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	other := screen.Window{ID: 50, Rect: image.Rect(500, 350, 700, 450), Instance: "other", Class: "Other", PID: 5300}
	w.who.answer = func(context.Context, ui.Question) terms.Answer { d.put(other); return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), typeOf("x"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "changed" || !slices.Equal(statuses(r), []string{"refused:changed"}) || r.Steps[0].Text != "Other" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	// The focus: another window has the keyboard by the time of the typing.
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		d.mu.Lock()
		d.focused = notes.ID
		d.mu.Unlock()
		return terms.Once
	}
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", typeOf("hello"))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Reason != "changed" || r.Steps[0].Text != "Notes" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if got := h.seen(); slices.ContainsFunc(got, func(s string) bool { return s != "release" }) {
		t.Errorf("did %q", got)
	}
}

func TestTheBatchLimitsAre60SecondsAnd30SecondsWithoutTheServer(t *testing.T) {
	if BatchLimit != 60*time.Second || ServerLimit != 30*time.Second || StateEvery != 10*time.Second {
		t.Fatalf("%v %v %v", BatchLimit, ServerLimit, StateEvery)
	}
}

func TestABatchLongerThanItsLimitStopsAndTheQuestionDoesNotCount(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.BatchLimit = 400 * time.Millisecond
	start := time.Now()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", wait(0.3), wait(0.3), wait(0.3))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "batch-time" || !slices.Equal(statuses(r), []string{"done", "stopped:batch-time"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("stopped after %v", took)
	}
	if got := h.seen(); !slices.Contains(got, "release") {
		t.Errorf("nothing let go: %q", got)
	}
	if es := w.log(t); es[len(es)-1].Result != "Stopped at action 2 of 3: it ran longer than 60 seconds" {
		t.Errorf("%+v", es[len(es)-1])
	}
	// A question that takes longer than the limit: the time the person took to answer is not the batch's.
	w.who.answer = func(context.Context, ui.Question) terms.Answer { time.Sleep(600 * time.Millisecond); return terms.Once }
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", key("a"), wait(0.1))})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
}

func TestABatchWithNoServerForItsLimitStops(t *testing.T) {
	w := newWorld(t, nil)
	withHands(w)
	w.a.ServerLimit, w.a.StateEvery = 300*time.Millisecond, 50*time.Millisecond
	// With the server there, a batch longer than that goes on: its state reaches the server every 50 ms.
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", wait(0.6))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	if !slices.Contains(w.srv.steps(), "j-aaaaaaaaaaaa:0") {
		t.Errorf("no state with the step: %v", w.srv.steps())
	}
	w.srv.setFail(errors.New("unreachable"))
	start := time.Now()
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", wait(5))})
	r := w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "stopped" || r.Reason != "server-lost" || !slices.Equal(statuses(r), []string{"stopped:server-lost"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("stopped after %v", took)
	}
}

func TestStoppedInSleutelDuringABatch(t *testing.T) {
	w := newWorld(t, nil)
	withHands(w)
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", wait(5), wait(1))})
	time.Sleep(200 * time.Millisecond)
	w.a.Cancel([]string{"j-aaaaaaaaaaaa"})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "stopped" || r.Reason != "" || !slices.Equal(statuses(r), []string{"stopped"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
}

func TestCoordinatesAreInThePixelsOfTheSpaceOrOfTheChatsLastScreenshot(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
	})
	_, h := withHands(w)
	w.who.answer = once
	j := batchJob("j-aaaaaaaaaaaa", click(364, 205))
	j.Act.Space = []int{728, 410}
	w.a.Jobs([]proto.Job{j})
	w.srv.result(t, "j-aaaaaaaaaaaa")
	want, _ := fit.Shot{Screen: image.Rect(0, 0, 1920, 1080), W: 728, H: 410}.Point(364, 205)
	if got := h.seen(); !slices.Contains(got, fmt.Sprintf("move %d,%d", want.X, want.Y)) {
		t.Errorf("did %q, want a move to %v", got, want)
	}
	// Outside the shot: not done, and nothing else of the batch either.
	w.a.Jobs([]proto.Job{batchJob("j-bbbbbbbbbbbb", click(1600, 300), typeOf("x"))})
	r := w.srv.result(t, "j-bbbbbbbbbbbb")
	if r.Status != "failed" || !slices.Equal(statuses(r), []string{"failed"}) || r.Steps[0].Words != "1600, 300 is outside the last screenshot (1456×819)." {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	// Where the pointer is, in those pixels.
	h.mu.Lock()
	h.at = image.Pt(543, 396)
	h.mu.Unlock()
	w.a.Grants.Add("c1", terms.Screen, now(), time.Minute)
	w.a.Jobs([]proto.Job{batchJob("j-cccccccccccc", map[string]any{"do": "cursor_position"})})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "done" || r.Steps[0].Text != "412, 300" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
}

func TestAZoomIsAFreshBlankedCaptureOfItsPartAndKeepsTheSpace(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	withHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "zoom", "region": []int{200, 150, 600, 450}})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || r.Steps[0].Image == nil {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if q := w.who.asked[0]; q.Box.Text != "1. Look closer at 200, 150 to 600, 450" {
		t.Errorf("%q", q.Box.Text)
	}
	if _, ok := w.a.LastShot("c1"); ok {
		t.Error("a zoom is no new space for the coordinates")
	}
	img := picture(t, proto.Result{Image: r.Steps[0].Image})
	if c := rgba(img, img.Bounds().Dx()/2, img.Bounds().Dy()/2); c.R > 8 {
		t.Errorf("the blanked app in the zoom: %v", c)
	}
}

func TestAMalformedBatchIsRefusedWholeBeforeAnything(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	for i, c := range []struct {
		step          map[string]any
		reason, words string
	}{
		{map[string]any{"do": "hold_key", "text": "shift"}, "bad-job", "Action 2: “hold_key” is no action Sleutel does on a screen."},
		{map[string]any{"do": "key", "text": "Return", "repeat": 101}, "too-many-keys", "Action 2: a key can be repeated at most 100 times in one action."},
		{map[string]any{"do": "key", "text": "ctrl+Nope"}, "bad-job", "Action 2: “Nope” is no key Sleutel knows."},
		{map[string]any{"do": "type", "text": strings.Repeat("a", 2001)}, "bad-job", "Action 2: one type action types at most 2,000 characters."},
		{map[string]any{"do": "left_click_drag", "coordinate": []int{1, 1}}, "bad-job", "Action 2: left_click_drag needs start_coordinate."},
		{map[string]any{"do": "wait", "duration": 11}, "bad-job", "Action 2: a wait lasts at most 10 seconds."},
	} {
		id := fmt.Sprintf("j-%012d", i)
		w.a.Jobs([]proto.Job{batchJob(id, key("a"), c.step)})
		r := w.srv.result(t, id)
		if r.Status != "refused" || r.Reason != c.reason || r.Words != c.words || len(r.Steps) != 0 {
			t.Errorf("%v: %+v", c.step, r)
		}
	}
	if len(w.who.asked) != 0 || len(h.seen()) != 0 {
		t.Errorf("%d questions, did %q", len(w.who.asked), h.seen())
	}
}

func TestTheReportSaysTheClientCanUseTheMouseAndKeyboard(t *testing.T) {
	w := newWorld(t, nil)
	withHands(w)
	rep := w.a.Report().(map[string]any)
	// Allow without asking is offered where the client shows when it acts and can tell whether the screen is locked
	// (lock_test.go has the lock it cannot tell).
	// The kinds in their order, Files among them since P11.
	if !slices.Equal(rep["can"].([]string), []string{terms.Commands, terms.Input, terms.Files, terms.Screen}) || !w.a.Can(terms.Input) || !w.a.Standing(terms.Input) {
		t.Errorf("%v", rep)
	}
	if w.a.Lock = nil; w.a.Standing(terms.Input) {
		t.Error("Allow without asking offered while the lock cannot be told")
	}
	if line := w.a.statusFor(&proto.Job{Chat: proto.Chat{Title: "Plan the trip"}, Act: proto.Act{Do: "batch"}}, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Press Ctrl+Alt+Shift+Esc to stop." {
		t.Errorf("%q", line)
	}
}

func TestAClientWithoutHandsRefusesABatchAsBefore(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	withScreen(w)
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(1, 1))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "no-input" {
		t.Fatalf("%+v", r)
	}
}

func TestKeysGoOnlyToTheWindowTheStepWasDecidedForAndAnotherInFrontStopsTheBatchAsChanged(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	w.who.answer = once
	// While Sleutel types into Firefox, the terminal takes the keyboard: the hands stop there (the X server's own
	// check, internal/input), and the batch stops as changed, naming the app in front now.
	h.onType = func() { d.mu.Lock(); d.focused = terminal.ID; d.mu.Unlock() }
	h.typeErr = input.ErrFocusMoved
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("hello"), key("Return"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "changed" || !slices.Equal(statuses(r), []string{"refused:changed"}) || r.Steps[0].Text != "xterm" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	h.mu.Lock()
	into := slices.Clone(h.into)
	h.mu.Unlock()
	if !slices.Equal(into, []uint32{firefox.ID}) {
		t.Errorf("the keys were meant for %v, want Firefox's window only", into)
	}
	if got := h.seen(); !slices.Contains(got, "release") || slices.ContainsFunc(got, func(s string) bool { return strings.HasPrefix(s, "keys") }) {
		t.Errorf("did %q", got)
	}
}

func TestAKeyboardFocusOnAWindowTheClientDoesNotSeeFailsTheStep(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	w.who.answer = once
	d.focused = 999 // on another X screen of the display, say: no window of this screen's
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", typeOf("hunter2"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "failed" || r.Words != "the client cannot tell which window has the keyboard here" || len(w.who.asked) != 0 {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if slices.ContainsFunc(h.seen(), func(s string) bool { return strings.HasPrefix(s, "type") }) {
		t.Errorf("did %q", h.seen())
	}
}

// focusTo is a desk whose keyboard goes to a window, as a click-to-focus desktop gives it to the window clicked.
func focusTo(d *desk, id uint32) func() {
	return func() { d.mu.Lock(); d.focused = id; d.mu.Unlock() }
}

// typedInto are the windows the text and keys of a batch were meant for, and whether any was typed.
func typedInto(h *hands) ([]uint32, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.Clone(h.into), slices.ContainsFunc(h.did, func(s string) bool { return strings.HasPrefix(s, "type") })
}

// A click into one app and typing after it in the same batch, on a desktop that gives the keyboard to the window
// clicked: the question names the typing for the app clicked, not for the one that has the keyboard before the click,
// and the text goes there when that app has the keyboard by the typing's turn.
func TestTypingAfterAClickOfTheSameBatchIsNamedForTheAppClicked(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	d.focused = notes.ID // Notes has the keyboard before the click
	h.onClick = focusTo(d, firefox.ID)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(500, 400), typeOf("hi"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if q := w.who.asked[0]; q.Box.Text != "1. Click at 500, 400, in Firefox\n2. Type 2 characters into Firefox: hi" {
		t.Errorf("the question: %q", q.Box.Text)
	}
	if r.Status != "done" || !slices.Equal(statuses(r), []string{"done", "done"}) {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if into, typed := typedInto(h); !typed || !slices.Equal(into, []uint32{firefox.ID}) {
		t.Errorf("typed %v into %v, want Firefox's window", typed, into)
	}
}

// The same, but another app takes the keyboard after the click, before the typing's turn: the step is refused as
// changed, naming the app in front, and nothing is typed into a window the person was not asked about.
func TestTypingAfterAClickIsRefusedAsChangedWhenAnotherAppHasTheKeyboardByItsTurn(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	d.focused = notes.ID
	h.onClick = focusTo(d, notes.ID) // Notes takes the keyboard back at once (or the desktop does not move it)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(500, 400), typeOf("hi"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if q := w.who.asked[0]; q.Box.Text != "1. Click at 500, 400, in Firefox\n2. Type 2 characters into Firefox: hi" {
		t.Errorf("the question: %q", q.Box.Text)
	}
	if r.Status != "refused" || r.Reason != "changed" || !slices.Equal(statuses(r), []string{"done", "refused:changed"}) || r.Steps[1].Text != "Notes" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if into, typed := typedInto(h); typed || len(into) != 0 {
		t.Errorf("typed %v into %v", typed, into)
	}
}

// A click into a blanked app is refused as a blanked app is, and the typing after it is not named for the app that
// had the keyboard before the click: the question names the key press only, and the batch ends at the click.
func TestTypingAfterAClickIntoABlankedAppIsNotAskedForAnotherApp(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	d, h := withHands(w)
	d.focused = notes.ID
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", key("Return"), click(350*1456/1920, 250*819/1080), typeOf("hi"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if q := w.who.asked[0]; q.Box.Text != "1. Press Return in Notes" {
		t.Errorf("the question: %q", q.Box.Text)
	}
	if !slices.Equal(statuses(r), []string{"done", "refused:blanked"}) || r.Steps[1].Text != "1Password" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if _, typed := typedInto(h); typed || slices.ContainsFunc(h.seen(), func(s string) bool { return strings.HasPrefix(s, "click") }) {
		t.Errorf("did %q", h.seen())
	}
}

// A take-over, or a Stop in Sleutel, while typing after a click waits for the desktop to give the app clicked the
// keyboard: the step is stopped as such, not refused as a change of the screen, and nothing is typed.
func TestATakeOverOrAStopWhileTypingAfterAClickWaitsForTheKeyboardIsAStop(t *testing.T) {
	for _, how := range []string{"take-over", "Stop in Sleutel"} {
		t.Run(how, func(t *testing.T) {
			w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
			d, h := withHands(w)
			d.focused = notes.ID // Notes keeps the keyboard: the desktop is slow to give it to Firefox
			wt := &watch{}
			w.a.Takeover = wt
			var clicked sync.Once
			done := make(chan struct{})
			// The click ends past the moment in which the person's press still answers the question.
			h.onClick = func() { time.Sleep(answerGrace + 60*time.Millisecond); clicked.Do(func() { close(done) }) }
			waits := make(chan struct{}, 1)
			d.onFocus = func() { // the type step reads where the keyboard is, at its turn and while it waits
				select {
				case <-done:
					select {
					case waits <- struct{}{}:
					default:
					}
				default:
				}
			}
			w.who.answer = once
			id := "j-aaaaaaaaaaaa"
			w.a.Jobs([]proto.Job{batchJob(id, click(500, 400), typeOf("hi"))})
			<-waits
			want := []string{"done", "stopped:takeover"}
			if how == "take-over" {
				if !wt.person() {
					t.Fatal("no watch")
				}
			} else {
				w.a.Cancel([]string{id})
				want = []string{"done", "stopped"}
			}
			r := w.srv.result(t, id)
			if got := statuses(r); !slices.Equal(got, want) {
				t.Errorf("a %s while the type step waits for the keyboard: steps %v (text %q), want %v", how, got, r.Steps[len(r.Steps)-1].Text, want)
			}
			if into, typed := typedInto(h); typed {
				t.Errorf("typed into %v", into)
			}
		})
	}
}

// Typing with no click before it in the batch is named for the window that has the keyboard, as before.
func TestTypingWithNoClickBeforeItIsNamedForTheWindowThatHasTheKeyboard(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	d, h := withHands(w)
	d.focused = notes.ID
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", key("ctrl+a"), typeOf("hi"), map[string]any{"do": "scroll", "scroll_direction": "down", "coordinate": []int{500, 400}})})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if q := w.who.asked[0]; q.Box.Text != "1. Press ctrl+a in Notes\n2. Type 2 characters into Notes: hi\n3. Scroll down at 500, 400, in Firefox" {
		t.Errorf("the question: %q", q.Box.Text)
	}
	if r.Status != "done" {
		t.Fatalf("%+v %+v", r, r.Steps)
	}
	if into, _ := typedInto(h); !slices.Equal(into, []uint32{notes.ID, notes.ID}) {
		t.Errorf("the keys were meant for %v", into)
	}
}
