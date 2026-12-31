//go:build linux

// More tests of the screenshot and the batch job (DESIGN device-control §1.6, §1.7, §1.10, §4.4): a narrowing made
// while a question is open counts at once, a server that hangs does not keep a batch going past its limits, the page
// hears that the device asks while it asks, a batch that only sees the screen asks as the screen question does, and a
// key action holds 100 presses at most.
package agent

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// blankWhileAsked is a person who adds 1Password to the blanked apps on the Terms page while the question is open, and
// then allows once.
func blankWhileAsked(t *testing.T, w *world) func(context.Context, ui.Question) terms.Answer {
	return func(context.Context, ui.Question) terms.Answer {
		next := w.a.State().Terms
		next.Settings.Blanked = append(next.Settings.Blanked, "1Password")
		if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
			t.Error(err)
		}
		return terms.Once
	}
}

func TestABlankedAppAddedWhileTheScreenshotsQuestionIsOpenIsBlack(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	withScreen(w)
	w.who.answer = blankWhileAsked(t, w)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	if c := rgba(picture(t, r), 500*1456/1920, 350*819/1080); c.R > 8 || c.G > 8 || c.B > 8 {
		t.Errorf("1Password, blanked while the question was open, shows: %v", c)
	}
}

func TestABlankedAppAddedWhileTheBatchsQuestionIsOpenIsRefused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.who.answer = blankWhileAsked(t, w)
	// A click on Firefox asks; the click on 1Password after it meets an app blanked by then.
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(700, 500), click(350*1456/1920, 250*819/1080))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if !slices.Equal(statuses(r), []string{"done", "refused:blanked"}) || r.Steps[1].Text != "1Password" {
		t.Fatalf("%+v %v", r, statuses(r))
	}
	if n := len(slices.DeleteFunc(h.seen(), func(s string) bool { return !strings.HasPrefix(s, "click") })); n != 1 {
		t.Errorf("%d clicks: %q", n, h.seen())
	}
}

func TestABatchWhoseServerHangsStopsAtItsLimitsAndDoesNoMoreSteps(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	w.a.Grants.Add("c1", terms.Input, w.a.ms(), 15*time.Minute)
	w.a.BatchLimit, w.a.ServerLimit, w.a.StateEvery = 1500*time.Millisecond, 700*time.Millisecond, 100*time.Millisecond
	w.srv.mu.Lock()
	w.srv.hang = true // the network went away: every request waits until its context ends
	w.srv.mu.Unlock()
	start := time.Now()
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", wait(3), wait(3), click(700, 500))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if took := time.Since(start); took > 1500*time.Millisecond {
		t.Errorf("the batch ran %v without its server", took)
	}
	if r.Status != "stopped" || r.Reason != "server-lost" {
		t.Errorf("%+v %v", r, statuses(r))
	}
	if slices.ContainsFunc(h.seen(), func(s string) bool { return strings.HasPrefix(s, "click") }) {
		t.Errorf("did %q", h.seen())
	}
}

func TestWhileTheBatchsQuestionIsOpenThePageHearsAskingNotRunning(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	withHands(w)
	w.a.StateEvery = 50 * time.Millisecond
	// What the page hears is read while the question is open, past its first 100 ms (a report sent just before the
	// question opened may still land then); after the answer the batch runs and the page hears its step, as it should.
	var states, steps []string
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		time.Sleep(100 * time.Millisecond)
		w.srv.mu.Lock()
		s0, n0 := len(w.srv.states), len(w.srv.stepped)
		w.srv.mu.Unlock()
		time.Sleep(400 * time.Millisecond)
		w.srv.mu.Lock()
		states, steps = slices.Clone(w.srv.states[s0:]), slices.Clone(w.srv.stepped[n0:])
		w.srv.mu.Unlock()
		return terms.Once
	}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(700, 500))})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	if len(steps) != 0 {
		t.Errorf("while the question was open the page heard the batch run, at steps %v", steps)
	}
	if n := len(slices.DeleteFunc(slices.Clone(states), func(s string) bool { return s != "j-aaaaaaaaaaaa:asking" })); n < 3 {
		t.Errorf("states %v", states)
	}
}

// A far server: the batch's reports reach it in the order it hears them, and a report that the device asks can be held
// on its way (hold) until the test lets it go.
type farServer struct {
	*posts
	mu       sync.Mutex
	heard    []string
	hold     bool
	onWay    chan struct{} // told when a report that the device asks is held
	letGo    chan struct{}
	heardNow chan struct{} // told at every report heard
}

func (f *farServer) note(s string) {
	f.mu.Lock()
	f.heard = append(f.heard, s)
	f.mu.Unlock()
	select {
	case f.heardNow <- struct{}{}:
	default:
	}
}

func (f *farServer) State(ctx context.Context, job, state string) ([]string, error) {
	f.mu.Lock()
	hold := f.hold && state == "asking"
	f.mu.Unlock()
	if hold {
		f.onWay <- struct{}{}
		<-f.letGo
	}
	f.note(state)
	return f.posts.State(ctx, job, state)
}

func (f *farServer) Step(ctx context.Context, job string, step int) ([]string, error) {
	f.note(fmt.Sprintf("step %d", step))
	return f.posts.Step(ctx, job, step)
}

func (f *farServer) last() (string, []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.heard) == 0 {
		return "", nil
	}
	return f.heard[len(f.heard)-1], slices.Clone(f.heard)
}

// A report that the device asks is on its way to a far server when the person answers: it reaches the server after the
// batch said that it runs. The page then hears at once again that Sleutel acts, not that the device asks until the
// next report. The batch's clock stands still but when the test moves it, so no report of its own comes in between.
func TestAReportThatTheDeviceAsksThatArrivesAfterTheAnswerIsFollowedAtOnceByOneThatItActs(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Input = terms.Grant{Scope: terms.Ask} })
	_, h := withHands(w)
	var clockMu sync.Mutex
	at := time.Now()
	w.a.Now = func() time.Time { clockMu.Lock(); defer clockMu.Unlock(); return at }
	w.a.StateEvery = time.Minute
	far := &farServer{posts: w.srv, onWay: make(chan struct{}), letGo: make(chan struct{}), heardNow: make(chan struct{}, 1)}
	w.a.Server = far
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		far.mu.Lock()
		far.hold = true
		far.mu.Unlock()
		for { // the batch's report that the device asks is due, and goes
			clockMu.Lock()
			at = at.Add(time.Minute)
			clockMu.Unlock()
			select {
			case <-far.onWay: // it is on its way when the person answers
				return terms.Once
			case <-time.After(20 * time.Millisecond):
			}
		}
	}
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(700, 500), wait(10))})
	defer w.a.Cancel([]string{"j-aaaaaaaaaaaa"})
	for end := time.Now().Add(3 * time.Second); ; time.Sleep(2 * time.Millisecond) {
		if l, _ := far.last(); l == "running" && slices.ContainsFunc(h.seen(), func(s string) bool { return strings.HasPrefix(s, "click") }) {
			break // the batch said that it runs, and clicked: it waits now
		}
		if time.Now().After(end) {
			_, heard := far.last()
			t.Fatalf("the batch did not go on after the answer: %v, did %q", heard, h.seen())
		}
	}
	far.mu.Lock()
	far.hold = false
	far.mu.Unlock()
	close(far.letGo) // the late report reaches the server
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); {
		select {
		case <-far.heardNow:
		case <-time.After(50 * time.Millisecond):
		}
		if l, heard := far.last(); l != "asking" && slices.Index(heard, "running") < len(heard)-1 {
			return // after the late report, the page heard that Sleutel acts
		}
	}
	_, heard := far.last()
	t.Errorf("while Sleutel acts, the page last heard that the device asks: the server heard %v", heard)
}

func TestABatchThatOnlySeesTheScreenAsksTheScreensQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	withHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", map[string]any{"do": "zoom", "region": []int{0, 0, 400, 300}})})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel asks to see your screen" ||
		!slices.Equal(q.Lines, []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.", "Blanked apps stay black: 1Password."}) ||
		q.Box.Text != "1. Look closer at 0, 0 to 400, 300" || len(q.Notes) != 0 ||
		!slices.Equal(q.Buttons, []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}) {
		t.Errorf("%+v", q)
	}
}

func TestAQuestionOfTheMouseAndKeyboardWithAScreenshotNamesTheBlankedApps(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
		f.Terms.Input = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	withHands(w)
	w.who.answer = once
	w.a.Jobs([]proto.Job{batchJob("j-aaaaaaaaaaaa", click(412, 300), shot())})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" {
		t.Fatalf("%+v", r)
	}
	if q := w.who.asked[0]; q.Title != "Sleutel asks to use the mouse and keyboard" ||
		!slices.Equal(q.Lines, []string{"For the chat “Plan the trip”:", "Blanked apps stay black: 1Password."}) {
		t.Errorf("%+v", q)
	}
}

func TestAKeyActionHoldsAHundredPressesAtMost(t *testing.T) {
	for _, c := range []struct {
		text   string
		repeat int
		reason string
	}{
		{strings.TrimSpace(strings.Repeat("BackSpace ", 1000)), 100, "too-many-keys"},
		{strings.TrimSpace(strings.Repeat("a ", 101)), 0, "too-many-keys"},
		{"ctrl+a Delete", 50, ""},
		{strings.TrimSpace(strings.Repeat("Tab ", 100)), 1, ""},
	} {
		s := step{Do: "key", Text: c.text, Repeat: c.repeat}
		if reason, _ := s.check(); reason != c.reason {
			t.Errorf("%d keys ×%d: %q, want %q", len(strings.Fields(c.text)), c.repeat, reason, c.reason)
		}
	}
}
