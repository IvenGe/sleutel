//go:build linux

package agent

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// again starts the next run of the client on the same home: a new runner and agent, that know nothing of the run before.
func again(t *testing.T, w *world) *Agent {
	t.Helper()
	r := &shell.Runner{Shell: "/bin/bash", Home: w.home, Scope: func() bool { return false }, IDs: notRoot}
	a := &Agent{Store: w.st, Log: &logbook.Book{Path: w.paths.Log(), Days: 30}, Runner: r, Asker: w.who, Notify: w.who, Server: w.srv}
	r.OnEscape = a.Escaped
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); r.StopAll() })
	if err := a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	return a
}

func pidIn(t *testing.T, file string) int {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		b, _ := os.ReadFile(file)
		if pid, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil && pid > 0 {
			return pid
		}
	}
	t.Fatal("no pid in " + file)
	return 0
}

func gone(pid int) bool {
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
		if err != nil || strings.Contains(string(b), ") Z ") {
			return true
		}
	}
	return false
}

// A program that a command of an earlier run left running, after that run ended between two jobs (a crash, or a
// pkill by that very program): the next run counts it, starts paused and says why, widens nothing while it runs,
// and its stop key ends it.
func TestWhatAnEarlierRunLeftRunningPausesTheNextRunAndHoldsWidening(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	pidfile := filepath.Join(w.home, "pid")
	w.a.Jobs([]proto.Job{job("j-leftaaaaaa01", "setsid -f env -u SLEUTEL_JOB sh -c 'echo $$ > "+pidfile+"; exec sleep 300' </dev/null >/dev/null 2>&1")})
	if r := w.srv.result(t, "j-leftaaaaaa01"); r.Output == nil || r.Output.Left != 1 {
		t.Fatalf("%+v", r)
	}
	pid := pidIn(t, pidfile)
	defer syscall.Kill(pid, syscall.SIGKILL)
	b := again(t, w)
	if !b.State().Terms.Terms.Paused || !w.who.noted(LeftText(1)) {
		t.Errorf("the next run starts paused and says why: paused %v, notes %q", b.State().Terms.Terms.Paused, w.who.notes)
	}
	if n := b.LeftRunning(); n != 1 {
		t.Errorf("the next run counts %d programs left running", n)
	}
	w.who.confirm = true
	if err := b.Resume(context.Background(), terms.Window); !errors.Is(err, terms.ErrBusy) {
		t.Errorf("Resume while the program runs: %v", err)
	}
	b.StopKey()
	if !gone(pid) {
		t.Error("the stop key of the next run did not end what the earlier run left running")
	}
}

// The client killed during a command: the next run adopts that job, and counts its programs until they end.
func TestTheProgramsOfACommandThatRanWhenTheClientEndedAreCounted(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	pidfile := filepath.Join(w.home, "pid")
	go w.a.Runner.Run(context.Background(), shell.Spec{Job: "j-leftbbbbbb01", Command: "echo $$ > " + pidfile + "; sleep 120", Timeout: 60 * time.Second})
	pid := pidIn(t, pidfile)
	defer syscall.Kill(pid, syscall.SIGKILL)
	w.st.Mark("j-leftbbbbbb01") // the client ended during the command: its mark stayed
	b := again(t, w)
	if !b.State().Terms.Terms.Paused || !w.who.noted(RestartText) {
		t.Error("starts paused, for the restart")
	}
	if n := b.LeftRunning(); n < 1 {
		t.Errorf("the command's programs are counted: %d", n)
	}
	w.who.confirm = true
	if err := b.Resume(context.Background(), terms.Window); !errors.Is(err, terms.ErrBusy) {
		t.Errorf("Resume while the command's programs run: %v", err)
	}
	b.StopKey()
	if !gone(pid) {
		t.Error("the stop key ends them")
	}
}

// A program of a command that ends that command's sentinel (so that what it started is no longer followed): the
// client pauses and says so, and still finds what carries the job's mark.
func TestAProgramThatEndsItsCommandsSentinelPausesTheClient(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	b := again(t, w) // its runner tells it when a sentinel was ended
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	pidfile := filepath.Join(w.home, "pid")
	b.Jobs([]proto.Job{job("j-leftcccccc01", "sleep 300 </dev/null >/dev/null 2>&1 & echo $! > "+pidfile+"; kill -KILL $PPID; sleep 1")})
	r := w.srv.result(t, "j-leftcccccc01")
	pid := pidIn(t, pidfile)
	defer syscall.Kill(pid, syscall.SIGKILL)
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end) && !b.State().Terms.Terms.Paused; time.Sleep(20 * time.Millisecond) {
	}
	if !b.State().Terms.Terms.Paused || !w.who.noted(EscapedText) {
		t.Errorf("the client pauses and says why: %+v %q", r, w.who.notes)
	}
	if n := b.LeftRunning(); n != 1 {
		t.Errorf("what carries the job's mark is still counted: %d", n)
	}
	b.StopKey()
	if !gone(pid) {
		t.Error("and ended by the stop key")
	}
}

// Keys are hidden before the output is cut: a key whose BEGIN line falls in the part left out does not leave.
func TestAKeyWhoseStartWasCutOutOfTheOutputIsHiddenToo(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing(); f.Settings.HideSecrets = true })
	k, _ := rsa.GenerateKey(rand.Reader, 2048)
	der, _ := x509.MarshalPKCS8PrivateKey(k)
	key := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	os.MkdirAll(w.a.Runner.Dir(), 0o700)
	os.WriteFile(filepath.Join(w.a.Runner.Dir(), "key.pem"), []byte(key), 0o600)
	w.a.Jobs([]proto.Job{job("j-hidecccccc01", `head -c 20000 /dev/zero | tr '\0' a; echo; cat key.pem; head -c 5200 /dev/zero | tr '\0' b; echo`)})
	r := w.srv.result(t, "j-hidecccccc01")
	lines := strings.Split(key, "\n")
	for _, l := range lines[1 : len(lines)-2] {
		if strings.Contains(r.Output.Text, l) {
			t.Fatalf("a line of the key left the device: %q", l)
		}
	}
	if !r.Output.Clipped || r.Output.Hidden < 1 {
		t.Errorf("%+v", r.Output)
	}
}

// A server that fails a post (a proxy's 502, no network) before it takes it.
type flaky struct {
	posts
	mu2   sync.Mutex
	fails int
	tries map[string]int
}

func (f *flaky) Post(ctx context.Context, r proto.Result) ([]string, error) {
	f.mu2.Lock()
	if f.tries == nil {
		f.tries = map[string]int{}
	}
	f.tries[r.Job]++
	fail := f.fails > 0
	if fail {
		f.fails--
	}
	f.mu2.Unlock()
	if fail {
		return nil, &proto.StatusError{Status: 502, Message: "Bad gateway"}
	}
	return f.posts.Post(ctx, r)
}

func TestAResultWhosePostFailsIsSentAgainUntilTheServerHasIt(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = standing() })
	srv := &flaky{fails: 2}
	w.a.Server = srv
	w.a.Jobs([]proto.Job{job("j-postaaaaaa01", "echo ran")})
	r := srv.result(t, "j-postaaaaaa01")
	if r.Status != "done" || r.Output.Text != "ran\n" || srv.tries["j-postaaaaaa01"] != 3 {
		t.Fatalf("%+v, %d tries", r, srv.tries["j-postaaaaaa01"])
	}
	// The page stops a job the client no longer runs (its answer was lost after all): the client says it again.
	w.a.Cancel([]string{"j-postaaaaaa01", "j-postbbbbbb01"})
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		srv.mu.Lock()
		n := len(srv.results)
		srv.mu.Unlock()
		if n >= 3 {
			break
		}
	}
	srv.mu.Lock()
	defer srv.mu.Unlock()
	var got []string
	for _, x := range srv.results {
		got = append(got, x.Job+":"+x.Status)
	}
	if strings.Join(got, ",") != "j-postaaaaaa01:done,j-postaaaaaa01:done,j-postbbbbbb01:stopped" {
		t.Errorf("%v", got)
	}
}

// The command line can only narrow, and a number out of range is no narrowing.
func TestTheCommandLineCannotSetANumberOutOfRange(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	for _, c := range []struct {
		set  func(*terms.File)
		want string
	}{
		{func(f *terms.File) { f.Settings.QuestionSeconds = -9223372037 }, "A question waits 30 to 300 seconds for an answer."},
		{func(f *terms.File) { f.Settings.QuestionSeconds = 10 }, "A question waits 30 to 300 seconds for an answer."},
		{func(f *terms.File) { f.Settings.ChatMinutes = -153722868 }, "“Allow this chat” lasts 5, 15 or 60 minutes."},
		{func(f *terms.File) { f.Settings.ChatMinutes = 1 }, "“Allow this chat” lasts 5, 15 or 60 minutes."},
	} {
		next := w.a.State().Terms
		c.set(&next)
		if err := w.a.ChangeTerms(context.Background(), next, terms.CommandLine); err == nil || err.Error() != c.want {
			t.Errorf("%v, not %q", err, c.want)
		}
	}
	s := w.a.State().Terms.Settings
	if s.QuestionSeconds != 60 || s.ChatMinutes != 15 {
		t.Errorf("the settings changed: %+v", s)
	}
	// Even a chat grant asked for a long time lasts at most an hour.
	w.a.Grants.Add("c1", terms.Commands, now(), 1<<62)
	for _, g := range w.a.Grants.List(now()) {
		if g.Until-now() > 3600e3 {
			t.Errorf("a chat grant of %v", time.Duration(g.Until-now())*time.Millisecond)
		}
	}
	_ = fmt.Sprint
}
