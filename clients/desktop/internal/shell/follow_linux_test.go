//go:build linux

package shell

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// The Mac client's commands are followed by their process group and by the programs the client saw under them while
// they ran (follow.go, DESIGN device-control §6.4). That part is the same code on Linux, where these tests run it on
// real processes: only how the shell is started (posix_spawn with its responsibility disclaimed, on a Mac) and how the
// process table is read (sysctl kern.proc) are the Mac's own. Here a shell is started in a group of its own with
// fork and exec, and the table is read from /proc.

// procTable reads every process from /proc as the Mac's sysctl gives it: pid, parent, group, start, user, name, and
// whether it ended and was not yet reaped.
func procTable() []Proc {
	ents, _ := os.ReadDir("/proc")
	var out []Proc
	for _, e := range ents {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		b, err := os.ReadFile("/proc/" + e.Name() + "/stat")
		if err != nil {
			continue
		}
		s := string(b)
		i := strings.LastIndex(s, ")")
		f := strings.Fields(s[i+1:])
		if len(f) < 20 {
			continue
		}
		ppid, _ := strconv.Atoi(f[1])
		pgid, _ := strconv.Atoi(f[2])
		start, _ := strconv.ParseInt(f[19], 10, 64)
		uid := -1
		st, _ := os.ReadFile("/proc/" + e.Name() + "/status")
		for _, line := range strings.Split(string(st), "\n") {
			if v, ok := strings.CutPrefix(line, "Uid:"); ok {
				uid, _ = strconv.Atoi(strings.Fields(v)[0])
			}
		}
		out = append(out, Proc{Pid: pid, Ppid: ppid, Pgid: pgid, Start: start, Uid: uid, Name: nameOf(pid), Zombie: f[0] == "Z"})
	}
	return out
}

// groupSpawn starts a program in a process group of its own, its output on out: what posix_spawn with
// POSIX_SPAWN_SETPGROUP does on a Mac.
func groupSpawn(path string, argv, env []string, dir string, out *os.File) (int, error) {
	null, err := os.Open(os.DevNull)
	if err != nil {
		return 0, err
	}
	defer null.Close()
	return syscall.ForkExec(path, argv, &syscall.ProcAttr{Dir: dir, Env: env, Files: []uintptr{null.Fd(), out.Fd(), out.Fd()},
		Sys: &syscall.SysProcAttr{Setpgid: true}})
}

func followRunner(t *testing.T) *Follower {
	t.Helper()
	f := &Follower{Spawn: groupSpawn, Scan: procTable, Every: 50 * time.Millisecond, Uid: os.Getuid()}
	t.Cleanup(func() { f.StopAll() })
	return f
}

func spec(job, cmd string, timeout time.Duration) Spec {
	return Spec{Job: job, Command: cmd, Timeout: timeout}
}

func runIn(t *testing.T, f *Follower, ctx context.Context, s Spec) Result {
	t.Helper()
	dir := t.TempDir()
	return f.Run(ctx, s, "/bin/sh", shellArgs("/bin/sh", s.Command), os.Environ(), dir)
}

// alive says whether a pid written to a file by a command still runs.
func alivePid(t *testing.T, file string) (int, bool) {
	t.Helper()
	var b []byte
	for i := 0; i < 100; i++ {
		b, _ = os.ReadFile(file)
		if len(strings.TrimSpace(string(b))) > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatalf("%s holds no pid: %q", file, b)
	}
	return pid, syscall.Kill(pid, 0) == nil && !zombie(pid)
}

func zombie(pid int) bool {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return true
	}
	s := string(b)
	return strings.Fields(s[strings.LastIndex(s, ")")+1:])[0] == "Z"
}

func TestAFollowedCommandGivesItsOutputAndExitCode(t *testing.T) {
	f := followRunner(t)
	res := runIn(t, f, context.Background(), spec("j-out1", "printf 'héllo 😀\\n'; echo err >&2; exit 3", 10*time.Second))
	if res.Text != "héllo 😀\nerr\n" || res.Exit != 3 || res.TimedOut || res.Stopped || res.Left != 0 {
		t.Errorf("result %+v", res)
	}
	if f.Running() || len(f.Left()) != 0 {
		t.Error("nothing runs once the command ended")
	}
}

// Stop ends a command's children: those in its group, one that left the group (setsid) and one whose parent ended
// (it went to init, as on a Mac to launchd), as long as the client saw it while the command ran.
func TestStopEndsACommandsChildrenAlsoThoseThatLeftItsGroup(t *testing.T) {
	f := followRunner(t)
	dir := t.TempDir()
	cmd := "sleep 60 & echo $! > " + dir + "/in-group; setsid sh -c 'echo $$ > " + dir + "/left; exec sleep 61' & (sleep 62 & echo $! > " + dir + "/orphan) ; sleep 60"
	done := make(chan Result)
	go func() { done <- runIn(t, f, context.Background(), spec("j-stop1", cmd, 30*time.Second)) }()
	for _, n := range []string{"in-group", "left", "orphan"} {
		if _, ok := alivePid(t, filepath.Join(dir, n)); !ok {
			t.Fatalf("%s did not start", n)
		}
	}
	time.Sleep(300 * time.Millisecond) // a look at the table or more while they run
	if !f.Running() || !f.Stop("j-stop1") {
		t.Fatal("the command was running")
	}
	var res Result
	select {
	case res = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Stop did not end the command")
	}
	if !res.Stopped || res.Left != 0 {
		t.Errorf("result %+v", res)
	}
	for _, n := range []string{"in-group", "left", "orphan"} {
		if pid, ok := alivePid(t, filepath.Join(dir, n)); ok {
			t.Errorf("%s (pid %d) still runs after Stop", n, pid)
		}
	}
}

// The time limit ends the command and its children as Stop does.
func TestTheTimeLimitEndsACommandAndItsChildren(t *testing.T) {
	f := followRunner(t)
	dir := t.TempDir()
	t0 := time.Now()
	res := runIn(t, f, context.Background(), spec("j-time1", "sleep 60 & echo $! > "+dir+"/child; sleep 60", 600*time.Millisecond))
	if !res.TimedOut || time.Since(t0) > 5*time.Second {
		t.Errorf("result %+v after %v", res, time.Since(t0))
	}
	if pid, ok := alivePid(t, filepath.Join(dir, "child")); ok {
		t.Errorf("the child %d still runs after the time limit", pid)
	}
}

// What a command leaves running when it ends is counted ("left"), listed by name, and ended by End them; programs a
// command left that end by themselves are no longer followed.
func TestProgramsACommandLeftRunningAreCountedListedAndEnded(t *testing.T) {
	f := followRunner(t)
	dir := t.TempDir()
	res := runIn(t, f, context.Background(), spec("j-left1", "sleep 60 & echo $! > "+dir+"/a; setsid sleep 61 & sleep 0.3; echo done", 10*time.Second))
	if res.Exit != 0 || res.Left != 2 || !strings.Contains(res.Text, "done") {
		t.Fatalf("result %+v", res)
	}
	left := f.Left()
	if len(left) != 2 || left[0].Job != "j-left1" || left[0].Name != "sleep" {
		t.Errorf("left %+v", left)
	}
	if f.Running() {
		t.Error("no command runs")
	}
	if n := f.EndLeft(); n != 2 {
		t.Errorf("End them ended %d", n)
	}
	if pid, ok := alivePid(t, filepath.Join(dir, "a")); ok {
		t.Errorf("%d still runs after End them", pid)
	}
	if len(f.Left()) != 0 {
		t.Errorf("still followed: %+v", f.Left())
	}
	// A program that ends by itself is followed no more.
	res = runIn(t, f, context.Background(), spec("j-left2", "sleep 0.4 &", 10*time.Second))
	if res.Left != 1 {
		t.Fatalf("result %+v", res)
	}
	time.Sleep(800 * time.Millisecond)
	if l := f.Left(); len(l) != 0 {
		t.Errorf("a program that ended is still listed: %+v", l)
	}
}

// The stop key ends every running command and every program commands left, and says how many it ended; a context that
// ends (the page's Stop of the job's request) ends the command too.
func TestTheStopKeyEndsEveryCommandAndEveryProgramLeft(t *testing.T) {
	f := followRunner(t)
	dir := t.TempDir()
	if res := runIn(t, f, context.Background(), spec("j-key1", "sleep 60 & echo $! > "+dir+"/left", 10*time.Second)); res.Left != 1 {
		t.Fatalf("result %+v", res)
	}
	done := make(chan Result)
	go func() {
		done <- runIn(t, f, context.Background(), spec("j-key2", "sleep 60 & sleep 60", 30*time.Second))
	}()
	for i := 0; i < 100 && !f.Running(); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(200 * time.Millisecond)
	if n := f.StopAll(); n < 3 {
		t.Errorf("the stop key ended %d programs, want at least 3 (the left one, the shell and its sleeps)", n)
	}
	if res := <-done; !res.Stopped {
		t.Errorf("result %+v", res)
	}
	if pid, ok := alivePid(t, filepath.Join(dir, "left")); ok {
		t.Errorf("%d still runs", pid)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(300 * time.Millisecond); cancel() }()
	if res := runIn(t, f, ctx, spec("j-ctx1", "sleep 60", 30*time.Second)); !res.Stopped {
		t.Errorf("an ended context: %+v", res)
	}
}

// A program left running that holds the command's output open does not hold up the result.
func TestAProgramThatKeepsTheOutputOpenDoesNotHoldUpTheResult(t *testing.T) {
	f := followRunner(t)
	t0 := time.Now()
	res := runIn(t, f, context.Background(), spec("j-pipe1", "echo first; sleep 60 & exit 0", 10*time.Second))
	if res.Text != "first\n" || res.Left != 1 || time.Since(t0) > 3*time.Second {
		t.Errorf("result %+v after %v", res, time.Since(t0))
	}
}
