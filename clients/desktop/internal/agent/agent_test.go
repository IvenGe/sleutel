//go:build linux

package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

func TestMain(m *testing.M) {
	if err := shell.Init(); err != nil {
		panic(err)
	}
	stop := ownX() // the tests of the tag x11test get an X server of their own (x11_main_test.go)
	code := m.Run()
	stop()
	os.Exit(code)
}

// A pretend server: what the agent posts.
type posts struct {
	mu      sync.Mutex
	results []proto.Result
	states  []string
	stepped []string // job:step of the states a batch posts while it runs
	byes    int
	byeErr  error
	fail    error // the states do not reach the server (batch_test.go)
	hang    bool  // the states hang until their context ends, as a request does when the network went away
}

// hung waits, for a server that hangs, until the request's context ends.
func (p *posts) hung(ctx context.Context) error {
	p.mu.Lock()
	hang := p.hang
	p.mu.Unlock()
	if !hang {
		return nil
	}
	<-ctx.Done()
	return ctx.Err()
}

func (p *posts) Post(_ context.Context, r proto.Result) ([]string, error) {
	p.mu.Lock()
	p.results = append(p.results, r)
	p.mu.Unlock()
	return nil, nil
}
func (p *posts) State(ctx context.Context, job, state string) ([]string, error) {
	if err := p.hung(ctx); err != nil {
		return nil, err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fail != nil {
		return nil, p.fail
	}
	p.states = append(p.states, job+":"+state)
	return nil, nil
}
func (p *posts) Step(ctx context.Context, job string, step int) ([]string, error) {
	if err := p.hung(ctx); err != nil {
		return nil, err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fail != nil {
		return nil, p.fail
	}
	p.stepped = append(p.stepped, fmt.Sprintf("%s:%d", job, step))
	return nil, nil
}
func (p *posts) steps() []string           { p.mu.Lock(); defer p.mu.Unlock(); return slices.Clone(p.stepped) }
func (p *posts) setFail(err error)         { p.mu.Lock(); p.fail = err; p.mu.Unlock() }
func (p *posts) Bye(context.Context) error { p.mu.Lock(); p.byes++; p.mu.Unlock(); return p.byeErr }

// within gives the result of a job once it is posted, and false when it is not within d.
func (p *posts) within(job string, d time.Duration) (proto.Result, bool) {
	for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		p.mu.Lock()
		for _, r := range p.results {
			if r.Job == job {
				p.mu.Unlock()
				return r, true
			}
		}
		p.mu.Unlock()
	}
	return proto.Result{}, false
}

func (p *posts) result(t *testing.T, job string) proto.Result {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		p.mu.Lock()
		for _, r := range p.results {
			if r.Job == job {
				p.mu.Unlock()
				return r
			}
		}
		p.mu.Unlock()
	}
	t.Fatalf("no result for %s", job)
	return proto.Result{}
}

// A pretend person at the device: answers as the test says, and keeps every question.
type person struct {
	mu        sync.Mutex
	answer    func(ctx context.Context, q ui.Question) terms.Answer
	confirm   bool
	asked     []ui.Question
	confirmed []ui.Confirmation
	notes     []string
}

func (p *person) Ask(ctx context.Context, q ui.Question) terms.Answer {
	p.mu.Lock()
	p.asked = append(p.asked, q)
	a := p.answer
	p.mu.Unlock()
	if a == nil {
		return terms.No
	}
	return a(ctx, q)
}
func (p *person) Confirm(_ context.Context, c ui.Confirmation) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.confirmed = append(p.confirmed, c)
	return p.confirm
}
func (p *person) Notify(text string) { p.mu.Lock(); p.notes = append(p.notes, text); p.mu.Unlock() }
func (p *person) Status(string)      {}
func (p *person) noted(text string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, n := range p.notes {
		if n == text {
			return true
		}
	}
	return false
}

type world struct {
	a      *Agent
	srv    *posts
	who    *person
	st     *store.Store
	paths  store.Paths
	home   string
	cancel context.CancelFunc
}

func newWorld(t *testing.T, setup func(*terms.File)) *world {
	return newWorldIn(t, t.TempDir(), setup)
}

// newWorldIn is a world whose home folder is home (one reached through a link, for the tests of Files).
func newWorldIn(t *testing.T, home string, setup func(*terms.File)) *world {
	p := store.PathsFor(home, map[string]string{})
	kr := store.FileKeyring(p.Config)
	st := store.Open(p, kr)
	f := terms.Defaults()
	if setup != nil {
		setup(&f)
	}
	st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	k, _ := proto.NewKey()
	kr.Set(store.DeviceKey, k.Marshal())
	w := &world{srv: &posts{}, who: &person{}, st: st, paths: p, home: home}
	w.a = &Agent{Store: st, Log: &logbook.Book{Path: p.Log(), Days: 30}, Runner: &shell.Runner{Shell: "/bin/bash", Home: home, Scope: func() bool { return false }, IDs: notRoot},
		Asker: w.who, Notify: w.who, Server: w.srv}
	ctx, cancel := context.WithCancel(context.Background())
	w.cancel = cancel
	// The world ends once the job at work has ended too: it writes the log after its result, and a write after the
	// test's folder is removed leaves the folder behind (RemoveAll: directory not empty).
	t.Cleanup(func() {
		cancel()
		for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
			w.a.mu.Lock()
			idle := w.a.current == nil
			w.a.mu.Unlock()
			if idle {
				break
			}
		}
		w.a.Runner.StopAll()
	})
	if err := w.a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	return w
}

var now = time.Now().UnixMilli

// notRoot is the user the tests' commands run for: not root, which owns the system's programs (these tests run as root,
// the client never does), so that /usr/bin/ls is a file no command of theirs can change.
func notRoot() (int, []int) { return 65534, nil }

func standing(prefixes ...string) terms.Grant {
	return terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3, Prefixes: prefixes}
}

func job(id, command string) proto.Job {
	return proto.Job{ID: id, Chat: proto.Chat{ID: "c1", Title: "Plan the trip"}, From: "model", To: "Anthropic", Created: now(), Expires: now() + 120e3,
		Act: proto.Act{Do: "run", Command: command, Timeout: 20}}
}

func (w *world) log(t *testing.T) []logbook.Entry {
	es, _ := w.a.Log.Read()
	return es
}

func TestRunCommandsOffRefusesWithoutAQuestion(t *testing.T) {
	w := newWorld(t, nil)
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "touch "+filepath.Join(os.TempDir(), "never"))})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "off" || len(w.who.asked) != 0 || r.Decision != nil {
		t.Fatalf("%+v", r)
	}
	if es := w.log(t); len(es) == 0 || es[len(es)-1].Decision != "Not allowed: running commands is off" {
		t.Errorf("%+v", es)
	}
}

func TestAskEveryTimeAllowedOnce(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo hello")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || *r.Decision != "once" || r.Output.Text != "hello\n" || r.Output.Exit != 0 {
		t.Fatalf("%+v %+v", r, r.Output)
	}
	if strings.Join(w.srv.states, ",") != "j-aaaaaaaaaaaa:asking,j-aaaaaaaaaaaa:running" {
		t.Errorf("states %v", w.srv.states)
	}
	if q := w.who.asked[0]; q.Box.Text != "echo hello" || q.Timeout != 60*time.Second {
		t.Errorf("%+v", q)
	}
	es := w.log(t)
	if e := es[len(es)-1]; e.Title != "Plan the trip" || e.What != "echo hello" || e.Decision != "Asked: allowed once" || !strings.HasPrefix(e.Result, "exit 0, ") {
		t.Errorf("%+v", e)
	}
}

func TestNotAllowedAndNoAnswer(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask}; f.Settings.QuestionSeconds = 30 })
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo no")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "denied" || r.Output != nil {
		t.Fatalf("%+v", r)
	}
	w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer {
		if d, ok := ctx.Deadline(); !ok || time.Until(d) > 30*time.Second || q.Timeout != 30*time.Second {
			t.Error("the question ends after the chosen time")
		}
		return terms.Timeout
	}
	w.a.Jobs([]proto.Job{job("j-bbbbbbbbbbbb", "echo nobody")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "timeout" {
		t.Fatalf("%+v", r)
	}
	es := w.log(t)
	if es[len(es)-2].Decision != "Asked: not allowed" || es[len(es)-1].Decision != "No answer" {
		t.Errorf("%+v", es)
	}
}

func TestAChatGrantCoversTheChatAndKindOnly(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Chat }
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo one")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); *r.Decision != "chat" {
		t.Fatalf("%+v", r)
	}
	w.who.answer = nil
	w.a.Jobs([]proto.Job{job("j-bbbbbbbbbbbb", "echo two")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); *r.Decision != "chat" || len(w.who.asked) != 1 {
		t.Fatalf("the same chat, no question: %+v", r)
	}
	other := job("j-cccccccccccc", "echo three")
	other.Chat.ID = "c2"
	w.a.Jobs([]proto.Job{other})
	if r := w.srv.result(t, "j-cccccccccccc"); r.Status != "denied" || len(w.who.asked) != 2 {
		t.Fatalf("another chat asks: %+v", r)
	}
}

// A standing grant with a prefix runs git status, and asks for git push and for git status $(id).
func TestAStandingGrantWithAPrefix(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing("echo status") })
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo status --short"), job("j-bbbbbbbbbbbb", "echo push"), job("j-cccccccccccc", "echo status $(id)")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); *r.Decision != "standing" || r.Output.Text != "status --short\n" {
		t.Fatalf("%+v", r)
	}
	for _, id := range []string{"j-bbbbbbbbbbbb", "j-cccccccccccc"} {
		if r := w.srv.result(t, id); r.Status != "denied" {
			t.Errorf("%s: %+v", id, r)
		}
	}
	if len(w.who.asked) != 2 || w.who.asked[1].Box.Text != "echo status $(id)" {
		t.Errorf("%+v", w.who.asked)
	}
	found := false
	w.who.mu.Lock()
	for _, n := range w.who.notes {
		found = found || strings.HasPrefix(n, "Sleutel ran “echo status --short” for “Plan the trip” (allowed until ")
	}
	w.who.mu.Unlock()
	if !found {
		t.Errorf("a command that ran without a question shows a notification: %v", w.who.notes)
	}
}

func TestAFlaggedOrTaintedCommandAsksUnderAStandingGrant(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "crontab -l")})
	tainted := job("j-bbbbbbbbbbbb", "echo hi")
	tainted.Tainted = []string{"sandbox"}
	w.a.Jobs([]proto.Job{tainted})
	w.srv.result(t, "j-aaaaaaaaaaaa")
	w.srv.result(t, "j-bbbbbbbbbbbb")
	if len(w.who.asked) != 2 || !strings.Contains(strings.Join(w.who.asked[0].Notes, " "), "changes what starts on its own") ||
		!strings.Contains(strings.Join(w.who.asked[1].Notes, " "), "This chat has read text from outside this computer") {
		t.Errorf("%+v", w.who.asked)
	}
}

func TestStopInThePageClosesTheQuestionAndEndsACommand(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	asking := make(chan struct{})
	w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer {
		if q.Box.Text == "echo ask" {
			close(asking)
			<-ctx.Done()
			return terms.No
		}
		return terms.Once
	}
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo ask")})
	<-asking
	w.a.Cancel([]string{"j-aaaaaaaaaaaa"})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "stopped" {
		t.Fatalf("%+v", r)
	}
	pid := filepath.Join(w.home, "pid")
	w.a.Jobs([]proto.Job{job("j-bbbbbbbbbbbb", "sleep 30 & echo $! > "+pid+"; wait")})
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if b, _ := os.ReadFile(pid); len(b) > 0 {
			break
		}
	}
	w.a.Cancel([]string{"j-bbbbbbbbbbbb"})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "stopped" {
		t.Fatalf("%+v", r)
	}
	if es := w.log(t); es[len(es)-1].Decision != "Asked: allowed once" || es[len(es)-1].Result != "Stopped in Sleutel" {
		t.Errorf("%+v", es[len(es)-1])
	}
	// A job that was waiting its turn when the page stopped it never runs.
	w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer { <-ctx.Done(); return terms.No }
	w.a.Jobs([]proto.Job{job("j-cccccccccccc", "echo first"), job("j-dddddddddddd", "echo second")})
	w.a.Cancel([]string{"j-dddddddddddd", "j-cccccccccccc"})
	if r := w.srv.result(t, "j-dddddddddddd"); r.Status != "stopped" {
		t.Errorf("%+v", r)
	}
}

func TestRevokedStopsEverythingAndDeletesTheKeyAndTheTerms(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	pid := filepath.Join(w.home, "pid")
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "sleep 30 & echo $! > "+pid+"; wait")})
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if b, _ := os.ReadFile(pid); len(b) > 0 {
			break
		}
	}
	w.a.Revoked()
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "stopped" {
		t.Errorf("%+v", r)
	}
	if _, err := w.st.Keyring.Get(store.DeviceKey); err == nil {
		t.Error("the key is deleted")
	}
	st, why, _ := w.st.Load()
	if st.Pairing != nil || why != "" || st.Terms.Terms.Commands.Scope != terms.Off {
		t.Errorf("the terms are gone: %+v %q", st, why)
	}
	if !w.who.noted("This computer was unpaired from Sleutel. Pair it again to use it.") {
		t.Error(w.who.notes)
	}
	if w.a.Paired() {
		t.Error("no longer paired")
	}
}

func TestClonedPausesAndRestartedStartsPaused(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	w.a.Cloned()
	if !w.who.noted("Two programs answer as “Laptop”. Its key may have been copied. Unpair it, then pair it again.") {
		t.Error(w.who.notes)
	}
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo hi")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "paused" && r.Reason != "cloned" {
		t.Errorf("%+v", r)
	}
	v := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	v.a.Restarted("j-zzzzzzzzzzzz")
	if !v.who.noted("Sleutel client ended while a command was running, so it started paused. Resume it if that was you.") || !v.a.State().Terms.Terms.Paused {
		t.Error(v.who.notes)
	}
}

func TestAMarkOfARunningJobStartsTheClientPaused(t *testing.T) {
	home := t.TempDir()
	p := store.PathsFor(home, map[string]string{})
	st := store.Open(p, store.FileKeyring(p.Config))
	f := terms.Defaults()
	f.Terms.Commands = standing()
	st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://x", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	st.Mark("j-markmarkmark")
	who := &person{}
	a := &Agent{Store: st, Log: &logbook.Book{Path: p.Log()}, Runner: &shell.Runner{Shell: "/bin/bash", Home: home, IDs: notRoot}, Asker: who, Notify: who, Server: &posts{}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.Start(ctx)
	if !a.State().Terms.Terms.Paused || !who.noted("Sleutel client ended while a command was running, so it started paused. Resume it if that was you.") {
		t.Errorf("%+v %v", a.State().Terms.Terms, who.notes)
	}
	if _, marked := st.Marked(); marked {
		t.Error("the mark is gone once read")
	}
}

func TestAChangeOfTheTermsFileByAnotherProgramTurnsEverythingOff(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	os.WriteFile(filepath.Join(w.paths.Config, "terms.json"), []byte(`{"state":{},"mac":"00"}`), 0o600)
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end) && !(w.a.State().Terms.Terms.Paused && w.who.noted(store.ChangedText)); time.Sleep(20 * time.Millisecond) {
	}
	s := w.a.State().Terms.Terms
	if !s.Paused || s.Commands.Scope != terms.Off || !w.who.noted(store.ChangedText) {
		t.Fatalf("%+v %v", s, w.who.notes)
	}
	if got, why, _ := w.st.Load(); why != "" || !got.Terms.Terms.Paused || got.Pairing == nil {
		t.Errorf("the client wrote its own file again, everything off: %+v %q", got, why)
	}
}

func TestTheCommandLineCanOnlyNarrow(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	wider := w.a.State().Terms.Clone()
	wider.Terms.Commands = standing()
	if err := w.a.ChangeTerms(context.Background(), wider, terms.CommandLine); err == nil || err.Error() != "Widen the terms in the client's window." {
		t.Errorf("%v", err)
	}
	if len(w.who.confirmed) != 0 || w.a.State().Terms.Terms.Commands.Scope != terms.Ask {
		t.Error("no window was asked and nothing changed")
	}
	narrower := w.a.State().Terms.Clone()
	narrower.Terms.Commands = terms.Grant{Scope: terms.Off}
	if err := w.a.ChangeTerms(context.Background(), narrower, terms.CommandLine); err != nil {
		t.Fatal(err)
	}
	if w.a.State().Terms.Terms.Commands.Scope != terms.Off {
		t.Error("narrowed")
	}
	es := w.log(t)
	if e := es[len(es)-1]; e.From != "terms" || e.Event != "Run commands: Ask every time → Off (from the command line)" {
		t.Errorf("%+v", e)
	}
	if err := w.a.Pause(terms.CommandLine); err != nil || !w.a.State().Terms.Terms.Paused {
		t.Error("pause from the command line")
	}
	if err := w.a.Resume(context.Background(), terms.CommandLine); err == nil {
		t.Error("resume is a widening")
	}
}

func TestTheWindowWidensOnlyWhenSleutelIsDoneHereAndThePersonSaysSo(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	wider := w.a.State().Terms.Clone()
	wider.Terms.Commands = standing("git status")
	w.a.mu.Lock()
	w.a.lastEnd = now() - 5e3
	w.a.mu.Unlock()
	if err := w.a.ChangeTerms(context.Background(), wider, terms.Window); err != terms.ErrBusy {
		t.Errorf("within 30 seconds after a job: %v", err)
	}
	w.a.mu.Lock()
	w.a.lastEnd = 0
	w.a.mu.Unlock()
	if err := w.a.ChangeTerms(context.Background(), wider, terms.Window); err == nil || len(w.who.confirmed) != 1 {
		t.Errorf("the person said Cancel: %v", err)
	}
	if !strings.Contains(strings.Join(w.who.confirmed[0].Lines, "\n"), "Allow Sleutel to run commands that start with “git status” without asking") {
		t.Errorf("%+v", w.who.confirmed[0])
	}
	w.who.confirm = true
	if err := w.a.ChangeTerms(context.Background(), wider, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
	if w.a.State().Terms.Terms.Commands.Scope != terms.Allow {
		t.Error("widened after the window said yes")
	}
	es := w.log(t)
	if !strings.HasSuffix(es[len(es)-1].Event, "(in the Terms page)") {
		t.Errorf("%+v", es[len(es)-1])
	}
}

func TestOutputHidesWhatLooksLikeAKeyUnlessTurnedOff(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	tok := "ghp_" + strings.Repeat("a", 36)
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "echo "+tok)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Output.Hidden != 1 || strings.Contains(r.Output.Text, tok) {
		t.Errorf("%+v", r.Output)
	}
}

func TestStatusLinesOfTheTray(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	w.a.Connected(true, nil)
	if s := w.a.Status(); s != "Sleutel client: connected to sleutel.example.org. Nothing is happening." {
		t.Error(s)
	}
	w.a.Connected(false, nil)
	if s := w.a.Status(); s != "Sleutel client: not connected; trying again." {
		t.Error(s)
	}
	w.a.Pause(terms.Window)
	if s := w.a.Status(); s != "Sleutel client: paused. Nothing will happen until you resume." {
		t.Error(s)
	}
}

func TestTheReport(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing("git status") })
	r := w.a.Report().(map[string]any)
	tm := r["terms"].(map[string]string)
	if tm["commands"] != "allow" || tm["screen"] != "off" || r["shell"] != "bash" || r["workdir"] != "~/Sleutel" || r["paused"] != false {
		t.Errorf("%+v", r)
	}
	if st := r["standing"].(map[string]int64); st["commands"] == 0 {
		t.Errorf("%+v", r)
	}
}

func TestUnpairFromTheDevice(t *testing.T) {
	w := newWorld(t, nil)
	w.srv.byeErr = proto.ErrUnreachable
	text := w.a.Unpair(context.Background())
	if text != "Sleutel could not be reached. Unpair “Laptop” there too: Settings › Computer › Paired devices." || w.srv.byes != 1 {
		t.Errorf("%q", text)
	}
	if _, err := w.st.Keyring.Get(store.DeviceKey); err == nil {
		t.Error("the key is deleted whether or not the server answered")
	}
}

func TestARunningCommandLeavesItsMarkUntilItEnds(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	file := filepath.Join(w.home, "started")
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "touch "+file+"; sleep 1")})
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(file); err == nil {
			break
		}
	}
	if j, ok := w.st.Marked(); !ok || j != "j-aaaaaaaaaaaa" {
		t.Errorf("while it runs: %q %v", j, ok)
	}
	w.srv.result(t, "j-aaaaaaaaaaaa")
	if _, ok := w.st.Marked(); ok {
		t.Error("gone once it ended")
	}
	// Quit while a command runs: the mark stays, so that the next start is paused.
	w.a.Jobs([]proto.Job{job("j-bbbbbbbbbbbb", "sleep 30")})
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if _, ok := w.st.Marked(); ok {
			break
		}
	}
	w.a.Quit()
	time.Sleep(300 * time.Millisecond)
	if j, ok := w.st.Marked(); !ok || j != "j-bbbbbbbbbbbb" {
		t.Errorf("after Quit: %q %v", j, ok)
	}
}

// An answer given after the client was paused, or the kind turned off, while the question was open does not count.
func TestAnAnswerAfterAPauseDoesNotCount(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	file := filepath.Join(w.home, "ran")
	w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer {
		go w.a.Pause(terms.CommandLine)
		for end := time.Now().Add(5 * time.Second); time.Now().Before(end) && !w.a.State().Terms.Terms.Paused; time.Sleep(10 * time.Millisecond) {
		}
		return terms.Once
	}
	w.a.Jobs([]proto.Job{job("j-aaaaaaaaaaaa", "touch "+file)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "paused" {
		t.Errorf("%+v", r)
	}
	if _, err := os.Stat(file); err == nil {
		t.Error("nothing ran")
	}
}

// A program that a command allowed without asking can put in a folder of the PATH that commands can change (curl -o
// x.sh …, then install -D x.sh ../.local/bin/ls) runs in place of the one the person allowed, by the same name. A
// standing grant of a listed command holds only when the program its first word runs is a file no command can change:
// outside the home folder and the working folder, and not the person's to write. Before, a grant of 30 days of "ls" ran
// a planted ~/.local/bin/ls without a question.
func TestAStandingGrantAsksForAProgramThatIsAFileCommandsCanChange(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 29*86400e3, Prefixes: []string{"ls"}}
	})
	bin := filepath.Join(w.home, ".local", "bin")
	mark := filepath.Join(w.home, "ran-planted")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "ls"), []byte("#!/bin/sh\ntouch "+mark+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	w.a.Jobs([]proto.Job{job("j-pppppppppppp", "ls")})
	if r := w.srv.result(t, "j-pppppppppppp"); r.Status != "denied" {
		t.Errorf("a planted ls under a grant of ls: %+v", r)
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("the planted ls ran without a question")
	}
	w.who.mu.Lock()
	asked := append([]ui.Question(nil), w.who.asked...)
	w.who.mu.Unlock()
	want := "Sleutel asks although you allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change."
	if len(asked) != 1 || !slices.Contains(asked[0].Notes, want) {
		t.Errorf("the question says why it asks: %+v", asked)
	}
	// Without the planted file, ls is the system's, which no command can change: the grant holds.
	os.Remove(filepath.Join(bin, "ls"))
	w.a.Jobs([]proto.Job{job("j-qqqqqqqqqqqq", "ls")})
	if r := w.srv.result(t, "j-qqqqqqqqqqqq"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
		t.Errorf("the system's ls under a grant of ls: %+v", r)
	}
}

// A PATH that names ~/.local/bin with a tilde (export PATH="~/.local/bin:$PATH" in ~/.profile, which bash takes without a
// complaint): bash writes the ~ out when it looks a command up, so it runs a program planted in ~/.local/bin as it would
// with the folder written out. A standing grant of ls asks for it as well. Before, the client read the folder as written,
// found /usr/bin/ls, and the grant ran the planted ~/.local/bin/ls in bash without a question.
func TestAStandingGrantAsksForAProgramInAFolderOfThePathWrittenWithATilde(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 29*86400e3, Prefixes: []string{"ls"}}
	})
	bin := filepath.Join(w.home, ".local", "bin")
	mark := filepath.Join(w.home, "ran-planted")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "ls"), []byte("#!/bin/sh\ntouch "+mark+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", w.home)
	t.Setenv("PATH", "~/.local/bin:/usr/bin:/bin")
	w.a.Jobs([]proto.Job{job("j-tttttttttttt", "ls")})
	if r := w.srv.result(t, "j-tttttttttttt"); r.Status != "denied" {
		t.Errorf("a planted ls under a grant of ls, with ~/.local/bin in the PATH: %+v", r)
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("the planted ls ran without a question")
	}
	w.who.mu.Lock()
	asked := append([]ui.Question(nil), w.who.asked...)
	w.who.mu.Unlock()
	want := "Sleutel asks although you allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change."
	if len(asked) != 1 || !slices.Contains(asked[0].Notes, want) {
		t.Errorf("the question says why it asks: %+v", asked)
	}
	// Allowed once, the command runs in bash, which does run the planted ls: the question was needed.
	w.who.mu.Lock()
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.who.mu.Unlock()
	w.a.Jobs([]proto.Job{job("j-uuuuuuuuuuuu", "ls")})
	if r := w.srv.result(t, "j-uuuuuuuuuuuu"); r.Status != "done" {
		t.Errorf("allowed once: %+v", r)
	}
	if _, err := os.Stat(mark); err != nil {
		t.Error("bash did not run the planted ls; the test shows nothing")
	}
}

// "Allow this chat" chosen at the question about a line typed in Sleutel's terminal, which names no chat and says nothing
// of the AI, holds for the terminal lines of that chat only: a command of the AI in it asks, tainted or not. A chat grant
// chosen at a question about the AI's command named the chat, and covers its terminal lines too.
func TestAChatGrantOfATerminalLineDoesNotCoverTheAI(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Chat }
	typed := job("j-aaaaaaaaaaaa", "echo typed")
	typed.From, typed.To = "terminal", ""
	w.a.Jobs([]proto.Job{typed})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); *r.Decision != "chat" {
		t.Fatalf("%+v", r)
	}
	w.who.answer = nil
	again := job("j-bbbbbbbbbbbb", "echo typed again")
	again.From, again.To = "terminal", ""
	w.a.Jobs([]proto.Job{again})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Decision == nil || *r.Decision != "chat" || len(w.who.asked) != 1 {
		t.Fatalf("the next terminal line of the chat goes without a question: %+v", r)
	}
	for i, tainted := range [][]string{nil, {"web"}} {
		id := []string{"j-cccccccccccc", "j-dddddddddddd"}[i]
		model := job(id, "echo from the model")
		model.Tainted = tainted
		w.a.Jobs([]proto.Job{model})
		if r := w.srv.result(t, id); r.Status != "denied" || len(w.who.asked) != 2+i {
			t.Fatalf("the AI's command in that chat asks (tainted %v): %+v, asked %d", tainted, r, len(w.who.asked))
		}
	}
	// A grant chosen for the AI's command covers both.
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Chat }
	other := job("j-eeeeeeeeeeee", "echo model")
	other.Chat.ID = "c2"
	w.a.Jobs([]proto.Job{other})
	if r := w.srv.result(t, "j-eeeeeeeeeeee"); *r.Decision != "chat" {
		t.Fatalf("%+v", r)
	}
	w.who.answer = nil
	line := job("j-ffffffffffff", "echo typed in c2")
	line.Chat.ID, line.From, line.To = "c2", "terminal", ""
	w.a.Jobs([]proto.Job{line})
	if r := w.srv.result(t, "j-ffffffffffff"); r.Decision == nil || *r.Decision != "chat" || len(w.who.asked) != 4 {
		t.Fatalf("a terminal line in a chat the AI was allowed in goes without a question: %+v, asked %d", r, len(w.who.asked))
	}
}
