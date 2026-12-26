//go:build linux

package shell

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// tellAfter names a file through which a test holds the sentinels of its commands before they tell the client the pid
// of their shell: until the command made that file (it ran its first line), or for as long as its shell is held and
// cannot run yet. The sentinels are this program, started again.
const tellAfter = "SLEUTEL_TEST_TELL_AFTER"

func TestMain(m *testing.M) {
	if file := os.Getenv(tellAfter); file != "" {
		tellHook = func(shell int) {
			for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
				cmdline, _ := os.ReadFile("/proc/" + strconv.Itoa(shell) + "/cmdline")
				if _, err := os.Stat(file); err == nil || strings.Contains(string(cmdline), "\x00"+heldArg+"\x00") {
					return
				}
			}
		}
	}
	if err := Init(); err != nil {
		panic(err)
	}
	os.Exit(m.Run())
}

func runner(t *testing.T) (*Runner, string) {
	home := t.TempDir()
	return &Runner{Shell: "/bin/bash", Workdir: filepath.Join(home, "Sleutel"), Home: home, Scope: func() bool { return false }}, home
}

func waitGone(t *testing.T, pid int, what string) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if !alive(pid) {
			return
		}
	}
	t.Fatalf("%s (%d) still runs", what, pid)
}

func readPid(t *testing.T, file string) int {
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

func TestACommandRunsInTheWorkingFolderWithThePersonsShell(t *testing.T) {
	r, _ := runner(t)
	res := r.Run(context.Background(), Spec{Job: "j-aaaaaaaaaaaa", Command: `pwd; echo "$0"; echo "$SLEUTEL $NO_COLOR $TERM"; exit 3`, Timeout: 10 * time.Second})
	want := r.Workdir + "\n/bin/bash\n1 1 dumb\n"
	if res.Text != want || res.Exit != 3 || res.TimedOut || res.Clipped || res.Binary || res.Left != 0 {
		t.Fatalf("%+v", res)
	}
	if fi, err := os.Stat(r.Workdir); err != nil || !fi.IsDir() {
		t.Error("the working folder is made at the first command")
	}
	if res.Ms <= 0 {
		t.Error("the time it took")
	}
}

func TestTheShellOfThePasswdEntry(t *testing.T) {
	dir := t.TempDir()
	pw := filepath.Join(dir, "passwd")
	os.WriteFile(pw, []byte("root:x:0:0:root:/root:/bin/bash\nyou:x:1000:1000::/home/you:/usr/bin/zsh\nnone:x:1001:1001::/home/none:\nno:x:1002:1002::/:/usr/sbin/nologin\n"), 0o644)
	for uid, want := range map[int]string{1000: "/usr/bin/zsh", 1001: "/bin/sh", 1002: "/bin/sh", 4242: "/bin/sh"} {
		if got := shellOf(pw, uid, func(string) bool { return true }); got != want {
			t.Errorf("%d: %s", uid, got)
		}
	}
	for path, want := range map[string]string{"/bin/bash": "bash", "/usr/bin/zsh": "zsh", "/usr/bin/fish": "fish", "/bin/dash": "sh", "/bin/sh": "sh", "/bin/ksh": "sh"} {
		if got := Family(path); got != want {
			t.Errorf("%s: %s", path, got)
		}
	}
}

func TestTheLimitEndsTheCommand(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	start := time.Now()
	res := r.Run(context.Background(), Spec{Job: "j-bbbbbbbbbbbb", Command: "sleep 30 & echo $! > " + pidfile + "; wait", Timeout: time.Second})
	if !res.TimedOut || time.Since(start) > 6*time.Second {
		t.Fatalf("%+v after %v", res, time.Since(start))
	}
	waitGone(t, readPid(t, pidfile), "the program the command started")
}

// With a systemd user manager each command runs in a scope of its own, and the limit stops that scope.
func TestTheLimitEndsItsScope(t *testing.T) {
	r, home := runner(t)
	bin := filepath.Join(home, "bin")
	os.MkdirAll(bin, 0o755)
	log := filepath.Join(home, "calls")
	os.WriteFile(filepath.Join(bin, "systemd-run"), []byte("#!/bin/sh\necho \"systemd-run $*\" >> "+log+"\nwhile [ \"$1\" != -- ]; do shift; done; shift\nexec \"$@\"\n"), 0o755)
	os.WriteFile(filepath.Join(bin, "systemctl"), []byte("#!/bin/sh\necho \"systemctl $*\" >> "+log+"\n"), 0o755)
	r.Scope = func() bool { return true }
	r.SystemdRun, r.Systemctl = filepath.Join(bin, "systemd-run"), filepath.Join(bin, "systemctl")
	res := r.Run(context.Background(), Spec{Job: "j-cccccccccccc", Command: "echo in; sleep 30", Timeout: time.Second})
	b, _ := os.ReadFile(log)
	calls := string(b)
	if !res.TimedOut || res.Text != "in\n" {
		t.Fatalf("%+v", res)
	}
	if !strings.Contains(calls, "systemd-run --user --scope --collect --quiet --unit=sleutel-cmd-j-cccccccccccc") || !strings.Contains(calls, " -- /bin/bash --noprofile --norc -c echo in; sleep 30") {
		t.Errorf("the command in a transient user scope: %s", calls)
	}
	if !strings.Contains(calls, "systemctl --user kill --signal=SIGTERM sleutel-cmd-j-cccccccccccc") {
		t.Errorf("the limit stops the scope: %s", calls)
	}
}

func TestStopEndsSetsidSleep30InTheBackground(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	done := make(chan Result)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: "j-dddddddddddd", Command: "setsid sleep 30 & echo $! > " + pidfile + "; sleep 20", Timeout: 60 * time.Second})
	}()
	pid := readPid(t, pidfile)
	if !r.Stop("j-dddddddddddd") {
		t.Fatal("a running job stops")
	}
	select {
	case res := <-done:
		if !res.Stopped {
			t.Errorf("%+v", res)
		}
	case <-time.After(6 * time.Second):
		t.Fatal("Stop did not end the command")
	}
	waitGone(t, pid, "setsid sleep 30")
}

// Without a systemd user manager, a program that forks twice and leaves its session still ends at Stop: the command's
// sentinel is its subreaper, so it stays the sentinel's descendant (and never the client's own child).
func TestADoubleForkIsEndedByStopWithoutASystemdUserManager(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	done := make(chan Result)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: "j-eeeeeeeeeeee", Command: "(setsid sh -c 'sleep 30 & echo $! > " + pidfile + "' &); sleep 20", Timeout: 60 * time.Second})
	}()
	pid := readPid(t, pidfile)
	var ppid int
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if p, _, _, _ := stat(pid); p != 0 {
			if job, _ := sentinelOf(p); job == "j-eeeeeeeeeeee" {
				ppid = p
				break
			}
		}
	}
	if ppid == 0 {
		p, _, _, _ := stat(pid)
		t.Fatalf("the orphan is the sentinel's child (the subreaper of its command): its parent is %d", p)
	}
	r.Stop("j-eeeeeeeeeeee")
	<-done
	waitGone(t, pid, "the double fork")
}

func TestAProgramLeftRunningIsCountedInLeftAndCanBeEnded(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	start := time.Now()
	res := r.Run(context.Background(), Spec{Job: "j-ffffffffffff", Command: "nohup sleep 30 >/dev/null 2>&1 & echo $! > " + pidfile + "; echo done", Timeout: 10 * time.Second})
	if res.Text != "done\n" || res.Left != 1 || res.Exit != 0 || time.Since(start) > 3*time.Second {
		t.Fatalf("%+v after %v", res, time.Since(start))
	}
	pid := readPid(t, pidfile)
	if left := r.Left(); len(left) != 1 || left[0].Pid != pid || left[0].Job != "j-ffffffffffff" {
		t.Fatalf("%+v", left)
	}
	if n := r.EndLeft(); n != 1 {
		t.Errorf("ended %d", n)
	}
	waitGone(t, pid, "the program left running")
	if len(r.Left()) != 0 {
		t.Error("nothing left")
	}
}

func TestAProgramLeftRunningThatKeepsTheOutputOpenDoesNotHoldTheResult(t *testing.T) {
	r, _ := runner(t)
	start := time.Now()
	res := r.Run(context.Background(), Spec{Job: "j-gggggggggggg", Command: "sleep 30 & echo started", Timeout: 10 * time.Second})
	if res.Text != "started\n" || res.Left != 1 || time.Since(start) > 3*time.Second {
		t.Fatalf("%+v after %v", res, time.Since(start))
	}
	r.StopAll()
	if len(r.Left()) != 0 {
		t.Error("the stop key ends what was left running")
	}
}

func clipText(t string, max int) string {
	u := len16(t)
	if u <= max {
		return t
	}
	return slice16(t, 0, max*55/100) + "\n… [" + strconv.Itoa(u-max) + " characters left out] …\n" + slice16(t, u-max*40/100, u)
}

func TestTheOutputIsCutLikeThePagesClipText(t *testing.T) {
	r, _ := runner(t)
	res := r.Run(context.Background(), Spec{Job: "j-hhhhhhhhhhhh", Command: `for i in $(seq 1 4000); do printf 'line %04d é\n' $i; done`, Timeout: 20 * time.Second})
	var full strings.Builder
	for i := 1; i <= 4000; i++ {
		full.WriteString("line " + strconv.FormatInt(int64(10000+i), 10)[1:] + " é\n")
	}
	if !res.Clipped || res.Text != clipText(full.String(), 16000) || !strings.Contains(res.Text, "\n… [32000 characters left out] …\n") {
		t.Fatalf("clipped %v, %d characters: %q", res.Clipped, len16(res.Text), res.Text[8790:8900])
	}
	if len16(res.Text) > 16100 {
		t.Error("about 16,000 characters")
	}
	// A very long output keeps its head and its tail, and the count of all it printed.
	big := r.Run(context.Background(), Spec{Job: "j-iiiiiiiiiiii", Command: `head -c 3000000 /dev/zero | tr '\0' a; echo; echo the end`, Timeout: 20 * time.Second})
	if !big.Clipped || !strings.HasSuffix(big.Text, "the end\n") || !strings.Contains(big.Text, "[2984009 characters left out]") {
		t.Errorf("%q", big.Text[8700:8900])
	}
}

func TestBinaryOutputIsNamedNotSent(t *testing.T) {
	r, _ := runner(t)
	res := r.Run(context.Background(), Spec{Job: "j-jjjjjjjjjjjj", Command: `printf 'PNG\0\1\2\377\376 and more'`, Timeout: 10 * time.Second})
	if !res.Binary || res.Text != "The command printed 17 bytes that are not text, so they were not sent." {
		t.Fatalf("%+v", res)
	}
	ok := r.Run(context.Background(), Spec{Job: "j-kkkkkkkkkkkk", Command: `printf 'caf\351 is mostly text that has one byte of Latin-1 in it, which is not UTF-8 but is still text\n'`, Timeout: 10 * time.Second})
	if ok.Binary || !strings.Contains(ok.Text, "caf\ufffd is mostly text") {
		t.Errorf("one stray byte in text: %+v", ok)
	}
}

func TestTheStopKeyEndsEveryCommandAndEveryProgramLeftRunning(t *testing.T) {
	r, home := runner(t)
	r.Run(context.Background(), Spec{Job: "j-llllllllllll", Command: "nohup sleep 30 >/dev/null 2>&1 & echo $! > " + filepath.Join(home, "a"), Timeout: 10 * time.Second})
	done := make(chan Result)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: "j-mmmmmmmmmmmm", Command: "sleep 30 & echo $! > " + filepath.Join(home, "b") + "; sleep 20", Timeout: 60 * time.Second})
	}()
	a, b := readPid(t, filepath.Join(home, "a")), readPid(t, filepath.Join(home, "b"))
	if n := r.StopAll(); n < 2 {
		t.Errorf("ended %d", n)
	}
	<-done
	waitGone(t, a, "the program left running")
	waitGone(t, b, "the running command's program")
	_ = syscall.Getpid
}

// Stop and the stop key end what this client's commands started, never another program that happens to carry a job's
// mark (another client's, another test's); of an earlier run of the client, only the job it adopted, and only the
// programs that carry this home's owner with its mark.
func TestStopEndsOnlyWhatThisClientsCommandsStarted(t *testing.T) {
	r, home := runner(t)
	// Another client's program with the same job's mark: outside this process tree, as another program's would be.
	pidfile := filepath.Join(home, "other")
	sh := exec.Command("sh", "-c", "sleep 30 </dev/null >/dev/null 2>&1 & echo $! > "+pidfile)
	sh.Env = append(os.Environ(), "SLEUTEL_JOB=j-oooooooooooo")
	if err := sh.Run(); err != nil {
		t.Fatal(err)
	}
	other := readPid(t, pidfile)
	defer syscall.Kill(other, syscall.SIGKILL)
	if p, _, _, _ := stat(other); p == os.Getpid() {
		t.Fatal("the other program is outside this process tree")
	}
	// A program of this process that carries the mark of a job this client never ran, with this home's owner, and one
	// with another home's.
	stranger := exec.Command("sleep", "30")
	stranger.Env = append(os.Environ(), "SLEUTEL_JOB=j-nnnnnnnnnnnn", "SLEUTEL_OWNER="+r.owner())
	if err := stranger.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { stranger.Process.Kill(); stranger.Wait() }()
	elsewhere := exec.Command("sleep", "30")
	elsewhere.Env = append(os.Environ(), "SLEUTEL_JOB=j-nnnnnnnnnnnn", "SLEUTEL_OWNER=0123456789abcdef")
	if err := elsewhere.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { elsewhere.Process.Kill(); elsewhere.Wait() }()
	r.Run(context.Background(), Spec{Job: "j-oooooooooooo", Command: "true", Timeout: 5 * time.Second})
	r.StopAll()
	time.Sleep(100 * time.Millisecond)
	if !alive(other) || !alive(stranger.Process.Pid) {
		t.Fatalf("a program this client's commands did not start was ended: %v %v", alive(other), alive(stranger.Process.Pid))
	}
	// A job of an earlier run, adopted: its programs of this home end, wherever they are.
	r.Adopt("j-nnnnnnnnnnnn")
	r.StopAll()
	waitGone(t, stranger.Process.Pid, "the adopted job's program")
	if !alive(elsewhere.Process.Pid) {
		t.Fatal("a program of another home's job was ended")
	}
}
