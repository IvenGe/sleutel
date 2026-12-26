//go:build linux

package shell

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"sleutel/client/internal/redact"
)

// asPerson runs the calling test again as a person who is not root (uid 65534, through setpriv) when the tests run as
// root, and gives true when the caller is that root run, which then has nothing more to do: root reads every
// program's environment and memory, a person's own programs do not, and the client runs as a person.
func asPerson(t *testing.T) bool {
	t.Helper()
	if os.Geteuid() != 0 {
		return false
	}
	if _, err := exec.LookPath("setpriv"); err != nil {
		t.Skip("the tests run as root and there is no setpriv to run this one as a person")
	}
	dir, err := os.MkdirTemp("", "sleutel-person-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chown(dir, 65534, 65534); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(dir, "shell.test")
	src, err := os.Open("/proc/self/exe")
	if err != nil {
		t.Fatal(err)
	}
	dst, _ := os.OpenFile(bin, os.O_CREATE|os.O_WRONLY, 0o755)
	io.Copy(dst, src)
	src.Close()
	dst.Close()
	cmd := exec.Command("setpriv", "--reuid=65534", "--regid=65534", "--clear-groups", "--", bin, "-test.run", "^"+t.Name()+"$", "-test.v", "-test.count=1")
	cmd.Dir = dir
	for _, kv := range os.Environ() {
		if k, _, _ := strings.Cut(kv, "="); k != "HOME" && k != "TMPDIR" && k != "XDG_RUNTIME_DIR" {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	cmd.Env = append(cmd.Env, "HOME="+dir, "TMPDIR="+dir)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "--- PASS: "+t.Name()) {
		t.Fatalf("as uid 65534: %v\n%s", err, out)
	}
	return true
}

func killLater(t *testing.T, pid int) { t.Cleanup(func() { syscall.Kill(pid, syscall.SIGKILL) }) }

// leaves runs a command that leaves one program running and writes its pid to PIDFILE: the program is counted in the
// result, listed by Left with its job, and ended by the stop key, whatever it did to get away.
func leaves(t *testing.T, job, command string) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	res := r.Run(context.Background(), Spec{Job: job, Command: strings.ReplaceAll(command, "PIDFILE", pidfile), Timeout: 10 * time.Second})
	pid := readPid(t, pidfile)
	killLater(t, pid)
	if res.Left != 1 {
		t.Errorf("the program left running is not counted in the result: %+v", res)
	}
	if left := r.Left(); len(left) != 1 || left[0].Pid != pid || left[0].Job != job {
		t.Errorf("Left lists %+v, not %d of %s", left, pid, job)
	}
	if n := r.StopAll(); n < 1 {
		t.Errorf("the stop key ended %d programs", n)
	}
	waitGone(t, pid, "the program left running")
	if left := r.Left(); len(left) != 0 {
		t.Errorf("after the stop key Left still lists %+v", left)
	}
}

func TestAProgramThatDropsTheJobsMarkAndLeavesItsSessionIsStillCounted(t *testing.T) {
	leaves(t, "j-leftaaaaaa01", "setsid -f env -u SLEUTEL_JOB sh -c 'echo $$ > PIDFILE; exec sleep 300' </dev/null >/dev/null 2>&1")
}

func TestAProgramThatDropsTheJobsMarkUnderJobControlIsStillCounted(t *testing.T) {
	leaves(t, "j-leftaaaaaa02", "set -m; env -u SLEUTEL_JOB sleep 300 </dev/null >/dev/null 2>&1 & echo $! > PIDFILE")
}

func TestAProgramWithAClearedEnvironmentIsStillCounted(t *testing.T) {
	leaves(t, "j-leftaaaaaa03", "setsid -f env -i /bin/sh -c 'echo $$ > PIDFILE; exec sleep 300' </dev/null >/dev/null 2>&1")
}

// A daemon that makes itself not dumpable, as ssh-agent does: a person's programs cannot read its environment.
func TestADaemonThatIsNotDumpableIsStillCountedAndEnded(t *testing.T) {
	if asPerson(t) {
		return
	}
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("no python3")
	}
	leaves(t, "j-leftaaaaaa04", `python3 -c 'import ctypes,os,time; ctypes.CDLL(None).prctl(4,0,0,0,0); os.setsid(); open("PIDFILE","w").write(str(os.getpid())); time.sleep(300)' </dev/null >/dev/null 2>&1 &`)
}

// Stop of a command whose program leaves its group, ignores SIGTERM and keeps starting new programs while it is ended.
func TestStopEndsAProgramThatKeepsStartingNewOnes(t *testing.T) {
	r, home := runner(t)
	job := "j-leftbbbbbb01"
	// A program of another home's client with the same job's mark (the agent's tests run a job of this name, at the
	// same time as these): it is not this command's, and neither Stop nor this test may end it.
	bystander := exec.Command("sleep", "120")
	bystander.Env = append(os.Environ(), markVar+"="+job, ownerVar+"=0123456789abcdef")
	if err := bystander.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bystander.Process.Kill(); bystander.Wait() })
	done := make(chan Result, 1)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: job, Command: `setsid sh -c 'trap "" TERM; i=0; while [ $i -lt 4000 ]; do setsid sleep 120 </dev/null >/dev/null 2>&1 & i=$((i+1)); sleep 0.005; done' </dev/null >/dev/null 2>&1 & echo started > ` + filepath.Join(home, "started") + `; sleep 60`, Timeout: 90 * time.Second})
	}()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(home, "started")); err == nil {
			break
		}
	}
	time.Sleep(time.Second)
	r.Stop(job)
	res := <-done
	time.Sleep(300 * time.Millisecond)
	var survivors []int
	for _, pid := range pids() {
		if j, o := marksOf(pid); j == job && o == r.owner() && alive(pid) { // this runner's, as Stop finds them
			survivors = append(survivors, pid)
			syscall.Kill(pid, syscall.SIGKILL)
		}
	}
	if !res.Stopped || len(survivors) > 0 {
		t.Errorf("Stop left %d programs of the job running: %+v", len(survivors), res)
	}
	if res.Left != len(survivors) || len(r.Left()) != 0 {
		t.Errorf("what is left after Stop is counted: result %d, Left %d, running %d", res.Left, len(r.Left()), len(survivors))
	}
	if !alive(bystander.Process.Pid) {
		t.Error("a program of another home's client with the same job's mark was ended")
	}
}

// A program left running that goes on writing to the command's output costs the client nothing once the result is in.
func TestAProgramLeftWritingToTheOutputIsCutOff(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	res := r.Run(context.Background(), Spec{Job: "j-leftcccccc01", Command: "(yes & echo $! > " + pidfile + "); echo started", Timeout: 10 * time.Second})
	pid := readPid(t, pidfile)
	killLater(t, pid)
	var ru0, ru1 syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &ru0)
	time.Sleep(3 * time.Second)
	syscall.Getrusage(syscall.RUSAGE_SELF, &ru1)
	cpu := time.Duration(ru1.Utime.Nano() + ru1.Stime.Nano() - ru0.Utime.Nano() - ru0.Stime.Nano())
	r.StopAll()
	if !strings.HasPrefix(res.Text, "y\n") && !strings.Contains(res.Text, "started") {
		t.Errorf("%+v", res)
	}
	if cpu > 600*time.Millisecond {
		t.Errorf("the client kept reading the output of a program left running: %v of CPU in 3 s", cpu)
	}
}

// A command that ends its own sentinel at once, before that sentinel told the client the pid of its shell (the test
// holds the sentinel until the command ran its first line, when nothing else holds the command): the client is told,
// still waits for the shell to end, has what the command printed after, and counts as left running only what the
// command left, not its shell. Before, the result went back about 0.15 s after the sentinel ended, while the command
// still ran: without what it printed after, and with its shell counted as a program left running.
func TestACommandThatEndsItsSentinelAtOnceIsFollowedUntilItsShellEnds(t *testing.T) {
	r, home := runner(t)
	started := filepath.Join(home, "started")
	t.Setenv(tellAfter, started)
	escaped := make(chan string, 1)
	r.OnEscape = func(job string) { escaped <- job }
	res := r.Run(context.Background(), Spec{Job: "j-tellaaaaaa01", Command: "touch " + started + "; kill -KILL $PPID; sleep 0.5; echo after", Timeout: 10 * time.Second})
	if res.Text != "after\n" || res.Exit != -1 || res.Ms < 500 || res.Left != 0 || res.TimedOut || res.Stopped {
		t.Errorf("the command that ended its sentinel at once: %+v", res)
	}
	select {
	case job := <-escaped:
		if job != "j-tellaaaaaa01" {
			t.Errorf("the client was told of %s", job)
		}
	case <-time.After(5 * time.Second):
		t.Error("the client was not told that the command ended its sentinel")
	}
	if left := r.Left(); len(left) != 0 {
		t.Errorf("Left lists %+v once the command ended", left)
	}
}

// Every command runs in a session of its own, without the terminal the client may have been started in: a program
// that a command left running cannot type into the client's own question there.
func TestEveryCommandRunsInASessionOfItsOwnWithoutATerminal(t *testing.T) {
	r, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	res := r.Run(context.Background(), Spec{Job: "j-leftdddddd01", Command: "nohup sleep 30 >/dev/null 2>&1 & echo $! > " + pidfile, Timeout: 10 * time.Second})
	pid := readPid(t, pidfile)
	killLater(t, pid)
	_, _, sid, _ := stat(pid)
	_, _, own, _ := stat(os.Getpid())
	b, _ := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	f := strings.Fields(string(b)[strings.LastIndex(string(b), ")")+1:])
	if sid == own || sid <= 1 || f[4] != "0" {
		t.Errorf("the command's program is in session %d (the client's is %d), terminal %s: %+v", sid, own, f[4], res)
	}
	r.StopAll()
}

// A run of the client after another one ended (a crash, a pkill between two jobs) knows what the earlier run's
// commands left running: it counts them, lists them and the stop key ends them.
func TestALaterRunCountsAndEndsWhatAnEarlierRunLeftRunning(t *testing.T) {
	first, home := runner(t)
	pidfile := filepath.Join(home, "pid")
	first.Run(context.Background(), Spec{Job: "j-lefteeeeee01", Command: "setsid -f env -u SLEUTEL_JOB sh -c 'echo $$ > " + pidfile + "; exec sleep 300' </dev/null >/dev/null 2>&1", Timeout: 10 * time.Second})
	pid := readPid(t, pidfile)
	killLater(t, pid)
	// The next run: a new runner of the same person, that knows nothing of the first one.
	next := &Runner{Shell: "/bin/bash", Workdir: first.Workdir, Home: home, Scope: func() bool { return false }}
	if n := next.AdoptLeft(); n != 1 {
		t.Errorf("the next run found %d programs left running", n)
	}
	if left := next.Left(); len(left) != 1 || left[0].Pid != pid || left[0].Job != "j-lefteeeeee01" {
		t.Errorf("the next run lists %+v", left)
	}
	// Another person's runner (another home) adopts nothing of it.
	other, _ := runner(t)
	if n := other.AdoptLeft(); n != 0 {
		t.Errorf("a runner of another home adopted %d", n)
	}
	next.StopAll()
	waitGone(t, pid, "what the earlier run left running")
}

// Keys and tokens are hidden in what a command printed before it is cut, so that none leaves in the part that is kept.
func TestKeysAreHiddenBeforeTheOutputIsCut(t *testing.T) {
	r, _ := runner(t)
	k, _ := rsa.GenerateKey(rand.Reader, 3072)
	der, _ := x509.MarshalPKCS8PrivateKey(k)
	key := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	os.MkdirAll(r.Workdir, 0o700)
	os.WriteFile(filepath.Join(r.Workdir, "key.pem"), []byte(key), 0o600)
	lines := strings.Split(key, "\n")
	leaked := func(text string) int {
		n := 0
		for _, l := range lines[1 : len(lines)-2] {
			if len(l) == 64 && strings.Contains(text, l) {
				n++
			}
		}
		return n
	}
	for _, c := range []struct{ what, cmd string }{
		{"its BEGIN line in the part left out", `head -c 20000 /dev/zero | tr '\0' a; echo; cat key.pem; head -c 5200 /dev/zero | tr '\0' b; echo`},
		{"in a long output, its BEGIN line in the part left out", `head -c 300000 /dev/zero | tr '\0' a; echo; cat key.pem; head -c 5200 /dev/zero | tr '\0' b; echo`},
		{"its END line in the part left out", `head -c 7000 /dev/zero | tr '\0' a; echo; cat key.pem; head -c 20000 /dev/zero | tr '\0' b; echo`},
	} {
		res := r.Run(context.Background(), Spec{Job: "j-leftffffff01", Command: c.cmd, Timeout: 20 * time.Second, Hide: redact.Hide, HideTail: redact.HideTail})
		if !res.Clipped || leaked(res.Text) > 0 || res.Hidden < 1 {
			t.Errorf("a key with %s: clipped %v, %d of its lines sent, %d hidden", c.what, res.Clipped, leaked(res.Text), res.Hidden)
		}
	}
	tok := "ghp_" + strings.Repeat("Z", 36)
	res := r.Run(context.Background(), Spec{Job: "j-leftffffff02", Command: `head -c 8775 /dev/zero | tr '\0' a; printf ' ` + tok + `\n'; head -c 20000 /dev/zero | tr '\0' b; echo`, Timeout: 20 * time.Second, Hide: redact.Hide, HideTail: redact.HideTail})
	if strings.Contains(res.Text, tok[:12]) || res.Hidden != 1 {
		t.Errorf("a token cut where the output is cut: %q, %d hidden", res.Text[8770:8830], res.Hidden)
	}
	plain := r.Run(context.Background(), Spec{Job: "j-leftffffff03", Command: `cat key.pem`, Timeout: 20 * time.Second})
	if plain.Hidden != 0 || leaked(plain.Text) == 0 {
		t.Errorf("without Hide nothing is hidden: %d", plain.Hidden)
	}
}

// An idle client costs nothing here: Init starts no reaper that looks through every process every 2 seconds, and
// with nothing followed Left looks at no process.
func TestAnIdleClientLooksAtNoProcess(t *testing.T) {
	if err := Init(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	buf := make([]byte, 1<<20)
	for _, g := range strings.Split(string(buf[:runtime.Stack(buf, true)]), "\n\n") {
		if strings.Contains(g, "sleutel/client/internal/shell.Init") {
			t.Errorf("Init left a goroutine running:\n%s", g)
		}
	}
	r, _ := runner(t)
	if left := r.Left(); left != nil {
		t.Errorf("%v", left)
	}
}

// A process of another person whose arguments are those of the sentinel of the job this client ran when it ended (the
// job and the owner can be read in /proc by everyone) is not taken on: what it runs is not counted as left running by
// this client, so it cannot hold back a widening or a pairing. Here root is the client and uid 65534 the other person.
func TestAdoptTakesNoSentinelOfAnotherPerson(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("another person's process needs root to start")
	}
	if _, err := exec.LookPath("setpriv"); err != nil {
		t.Skip("no setpriv")
	}
	r, _ := runner(t)
	dir := t.TempDir()
	os.Chmod(dir, 0o755)
	bin := filepath.Join(dir, "shell.test")
	src, _ := os.Open("/proc/self/exe")
	dst, _ := os.OpenFile(bin, os.O_CREATE|os.O_WRONLY, 0o755)
	io.Copy(dst, src)
	src.Close()
	dst.Close()
	status, w, _ := os.Pipe()
	defer status.Close()
	other := exec.Command("setpriv", "--reuid=65534", "--regid=65534", "--clear-groups", "--", bin, sentinelArg, "j-forgeforge01", r.owner(), "--", "/bin/sh", "-c", "exec sleep 60")
	other.Dir, other.ExtraFiles = "/", []*os.File{w}
	if err := other.Start(); err != nil {
		t.Fatal(err)
	}
	w.Close()
	t.Cleanup(func() { other.Process.Kill(); other.Wait() })
	line := make([]byte, 64)
	n, _ := status.Read(line)
	child, _ := strconv.Atoi(strings.TrimSpace(strings.TrimPrefix(string(line[:n]), "pid ")))
	if child <= 0 {
		t.Fatalf("the other person's sentinel said %q", line[:n])
	}
	killLater(t, child)
	r.Adopt("j-forgeforge01")
	if left := r.Left(); len(left) > 0 {
		t.Errorf("programs of another person are counted as left running by this client: %+v", left)
	}
}
