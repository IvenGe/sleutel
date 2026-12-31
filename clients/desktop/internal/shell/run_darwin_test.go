//go:build darwin && mactest

// The Mac runner on a real Mac (tested only on macos-latest, clients/ci/macos-tests.yml): commands run in zsh without
// its start-up files, posix_spawn disclaims their responsibility, Stop and the time limit end a command's children also
// when they left its group, what is left is counted and ended, and the first hour's probe: a command spawned with its
// responsibility disclaimed gets no screen picture without a grant of its own.
package shell

import (
	"bytes"
	"context"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func macRunner(t *testing.T) *Runner {
	t.Helper()
	r := &Runner{Home: t.TempDir()}
	t.Cleanup(func() { r.StopAll() })
	return r
}

func pidIn(t *testing.T, file string) int {
	t.Helper()
	for i := 0; i < 200; i++ {
		if b, err := os.ReadFile(file); err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil {
				return pid
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("%s holds no pid", file)
	return 0
}

func runs(pid int) bool {
	for _, p := range procTable() {
		if p.Pid == pid && !p.Zombie {
			return true
		}
	}
	return false
}

func TestACommandRunsInZshWithItsOutputAndExitCode(t *testing.T) {
	r := macRunner(t)
	if r.ShellPath() != "/bin/zsh" {
		t.Fatalf("shell %s", r.ShellPath())
	}
	if !r.Disclaims() {
		t.Error("macOS 14 and later have responsibility_spawnattrs_setdisclaim: commands should start with it")
	}
	res := r.Run(context.Background(), Spec{Job: testJob("mac01"), Command: `printf 'héllo 😀\n'; echo $SLEUTEL $TERM; echo err >&2; exit 3`, Timeout: 20 * time.Second})
	if res.Text != "héllo 😀\n1 dumb\nerr\n" || res.Exit != 3 || res.Left != 0 {
		t.Errorf("result %+v", res)
	}
	if _, err := os.Stat(filepath.Join(r.Home, "Sleutel")); err != nil {
		t.Errorf("the working folder: %v", err)
	}
}

// Stop ends a command's children: in its group, one that left the group, and one whose parent ended (launchd took it).
func TestStopEndsACommandsChildren(t *testing.T) {
	r := macRunner(t)
	dir := t.TempDir()
	cmd := "sleep 60 & echo $! > " + dir + "/in-group; perl -e 'use POSIX; setsid(); open(F, \">" + dir + "/left\"); print F $$; close F; sleep 61' & (sleep 62 & echo $! > " + dir + "/orphan); sleep 60"
	done := make(chan Result)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: testJob("mac02"), Command: cmd, Timeout: 60 * time.Second})
	}()
	var pids []int
	for _, n := range []string{"in-group", "left", "orphan"} {
		pids = append(pids, pidIn(t, filepath.Join(dir, n)))
	}
	time.Sleep(1500 * time.Millisecond) // a look at the process table while they run
	if !r.Stop(testJob("mac02")) {
		t.Fatal("the command was running")
	}
	if res := <-done; !res.Stopped {
		t.Errorf("result %+v", res)
	}
	for _, pid := range pids {
		if runs(pid) {
			t.Errorf("%d still runs after Stop", pid)
			syscall.Kill(pid, syscall.SIGKILL)
		}
	}
}

// A program that leaves the command's group and tree between two looks (a double fork with a new session, whose
// middle program ends at once) is found by its marks (kern.procargs2): Stop ends it, and one left after the command is
// counted and ended by End them.
func TestADoubleForkThatLeftTheGroupIsStoppedAndCounted(t *testing.T) {
	r := macRunner(t)
	dir := t.TempDir()
	escape := func(file string) string {
		return "perl -e 'use POSIX; exit if fork; setsid(); exit if fork; open(F, \">" + file + "\"); print F $$; close F; sleep 60'"
	}
	done := make(chan Result)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: testJob("mac06"), Command: escape(dir+"/stopped") + "; sleep 60", Timeout: 60 * time.Second})
	}()
	stopped := pidIn(t, filepath.Join(dir, "stopped"))
	time.Sleep(1500 * time.Millisecond)
	r.Stop(testJob("mac06"))
	<-done
	if runs(stopped) {
		syscall.Kill(stopped, syscall.SIGKILL)
		t.Error("Stop left a program that left the command's group running")
	}
	res := r.Run(context.Background(), Spec{Job: testJob("mac07"), Command: escape(dir+"/left") + "; sleep 1.5", Timeout: 20 * time.Second})
	left := pidIn(t, filepath.Join(dir, "left"))
	defer syscall.Kill(left, syscall.SIGKILL)
	if res.Left != 1 || len(r.Left()) != 1 {
		t.Fatalf("left %+v %+v", res, r.Left())
	}
	if n := r.EndLeft(); n != 1 || runs(left) {
		t.Errorf("End them ended %d", n)
	}
}

func TestTheTimeLimitEndsACommandAndWhatIsLeftIsCountedAndEnded(t *testing.T) {
	r := macRunner(t)
	dir := t.TempDir()
	res := r.Run(context.Background(), Spec{Job: testJob("mac03"), Command: "sleep 60 & echo $! > " + dir + "/child; sleep 60", Timeout: time.Second})
	if !res.TimedOut || runs(pidIn(t, filepath.Join(dir, "child"))) {
		t.Errorf("the time limit: %+v", res)
	}
	res = r.Run(context.Background(), Spec{Job: testJob("mac04"), Command: "sleep 60 & echo $! > " + dir + "/left; sleep 1.5", Timeout: 20 * time.Second})
	if res.Left != 1 || len(r.Left()) != 1 {
		t.Fatalf("left %+v %+v", res, r.Left())
	}
	if n := r.EndLeft(); n != 1 || runs(pidIn(t, filepath.Join(dir, "left"))) {
		t.Errorf("End them ended %d", n)
	}
}

// macOS holds a command the client started responsible for itself, and a program the command starts the command's
// shell; a program started with fork and exec is the client's (the test's). This needs no grant of macOS's, so it
// shows on every runner that the disclaim took, which the screen probe below can only show where the runner gives
// the test a picture.
func TestACommandSpawnedByTheClientIsResponsibleForItself(t *testing.T) {
	c, err := loadSpawn()
	if err != nil {
		t.Skip("this macOS has no responsibility_spawnattrs_setdisclaim: commands have the client's rights")
	}
	if c.responsible == nil {
		t.Fatal("this macOS cannot say which program answers for another (responsibility_get_pid_responsible_for_pid)")
	}
	responsible := func(pid int) int { return int(c.responsible(int32(pid))) }
	r := macRunner(t)
	dir := t.TempDir()
	done := make(chan Result, 1)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: testJob("mac08"), Command: "echo $$ > " + dir + "/shell; sleep 30 & echo $! > " + dir + "/child; wait", Timeout: 30 * time.Second})
	}()
	shell, child := pidIn(t, filepath.Join(dir, "shell")), pidIn(t, filepath.Join(dir, "child"))
	if got := responsible(shell); got != shell {
		t.Errorf("the command's shell %d: macOS holds %d responsible", shell, got)
	}
	if got := responsible(child); got != shell {
		t.Errorf("a program the command started (%d): macOS holds %d responsible, not the command's shell %d", child, got, shell)
	}
	if !r.Disclaims() {
		t.Error("the Terms page says commands have the client's rights")
	}
	r.Stop(testJob("mac08"))
	<-done
	null, _ := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
	defer null.Close()
	pid, err := forkSpawn("/bin/sleep", []string{"sleep", "5"}, nil, "/", null)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { syscall.Kill(pid, syscall.SIGKILL); syscall.Wait4(pid, nil, 0, nil) }()
	if got, own := responsible(pid), responsible(os.Getpid()); got == pid || got != own {
		t.Errorf("a program started with fork and exec (%d): macOS holds %d responsible, the test %d", pid, got, own)
	}
}

// The first hour's probe (DESIGN device-control P8): screencapture run by the test itself has the test's
// responsibility (the runner's terminal, which may hold a grant); run as a command of the client, with its
// responsibility disclaimed, it has its own, and gets no picture of other apps' windows without one. Where the runner
// gives neither a picture, the probe cannot tell and says so.
func TestADisclaimedCommandGetsNoScreenPictureWithoutItsOwnGrant(t *testing.T) {
	r := macRunner(t)
	if !r.Disclaims() {
		t.Skip("this macOS has no responsibility_spawnattrs_setdisclaim: the Terms page says commands have the client's rights")
	}
	dir := t.TempDir()
	direct := filepath.Join(dir, "direct.png")
	exec.Command("/usr/sbin/screencapture", "-x", "-t", "png", direct).Run()
	cmdShot := filepath.Join(dir, "command.png")
	res := r.Run(context.Background(), Spec{Job: testJob("mac05"), Command: "/usr/sbin/screencapture -x -t png " + cmdShot + "; echo exit $?", Timeout: 30 * time.Second})
	t.Logf("the command: %+v", res)
	a, b := picture(direct), picture(cmdShot)
	t.Logf("direct: %s; as a disclaimed command: %s", a, b)
	if a == "none" {
		t.Skip("screencapture gives the test itself no picture on this runner: the probe cannot tell (owner's checklist)")
	}
	if b == a {
		t.Errorf("a disclaimed command got the same picture as the test itself (%s): macOS lent it a grant", b)
	}
}

// picture says what a screencapture file holds: none, or its size.
func picture(path string) string {
	b, err := os.ReadFile(path)
	if err != nil || len(b) == 0 {
		return "none"
	}
	img, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return "unreadable"
	}
	return strconv.Itoa(img.Width) + "x" + strconv.Itoa(img.Height) + ", " + strconv.Itoa(len(b)) + " bytes"
}
