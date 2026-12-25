//go:build linux

package shell

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// markVar marks every program of a job in its environment, so that Stop finds it also when it left the job's group.
const markVar = "SLEUTEL_JOB"

var jobMark = regexp.MustCompile(`^j-[0-9a-z]{4,32}$`)

// A Runner runs the commands of jobs.
type Runner struct {
	Shell   string // the shell; empty: the person's own, from the passwd entry
	Workdir string // where commands start; empty: ~/Sleutel
	Home    string // empty: the person's home folder
	// Scope says whether to run each command in a transient systemd user scope; nil: when there is a user manager.
	Scope      func() bool
	SystemdRun string // empty: systemd-run
	Systemctl  string // empty: systemctl

	mu      sync.Mutex
	jobs    map[string]*job
	left    map[int]string  // programs left running, by the job that started them
	ran     map[string]bool // the jobs this client ran
	adopted map[string]bool // jobs an earlier run of the client was running when it ended
}

// Adopt takes on a job that an earlier run of the client was running when it ended: the stop key ends its programs
// too, wherever they are now.
func (r *Runner) Adopt(job string) {
	if !jobMark.MatchString(job) {
		return
	}
	r.mu.Lock()
	if r.adopted == nil {
		r.adopted = map[string]bool{}
	}
	r.adopted[job] = true
	r.mu.Unlock()
}

func (r *Runner) isRan(m string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.ran[m]
}

func (r *Runner) isAdopted(m string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.adopted[m]
}

type job struct {
	id   string
	pgid int
	unit string
	stop chan struct{}
	once sync.Once
}

func (r *Runner) home() string {
	if r.Home != "" {
		return r.Home
	}
	h, _ := os.UserHomeDir()
	return h
}

// ShellPath is the shell commands run in.
func (r *Runner) ShellPath() string {
	if r.Shell != "" {
		return r.Shell
	}
	return shellOf("/etc/passwd", os.Getuid(), executable)
}

// Dir is the working folder, ~ written out.
func (r *Runner) Dir() string {
	w := r.Workdir
	if w == "" {
		w = "~/Sleutel"
	}
	if w == "~" || strings.HasPrefix(w, "~/") {
		w = filepath.Join(r.home(), strings.TrimPrefix(w, "~"))
	}
	return w
}

func executable(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0
}

// shellOf reads the shell of a user from a passwd file: /bin/sh when there is none, or when it is one that logs nobody in.
func shellOf(passwd string, uid int, ok func(string) bool) string {
	b, _ := os.ReadFile(passwd)
	for _, line := range strings.Split(string(b), "\n") {
		f := strings.Split(line, ":")
		if len(f) >= 7 && f[2] == strconv.Itoa(uid) {
			sh := strings.TrimSpace(f[6])
			if sh == "" || strings.HasSuffix(sh, "/nologin") || strings.HasSuffix(sh, "/false") || !ok(sh) {
				return "/bin/sh"
			}
			return sh
		}
	}
	return "/bin/sh"
}

// userManager says whether this session has a systemd user manager to make scopes.
func userManager() bool {
	rt := os.Getenv("XDG_RUNTIME_DIR")
	if rt == "" {
		return false
	}
	_, err := os.Stat(filepath.Join(rt, "systemd", "private"))
	return err == nil
}

func (r *Runner) scope() bool {
	if r.Scope != nil {
		return r.Scope()
	}
	return userManager()
}

func or(s, alt string) string {
	if s != "" {
		return s
	}
	return alt
}

func environment(jobID string) []string {
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if k == markVar || k == "SLEUTEL" || k == "NO_COLOR" || k == "TERM" {
			continue
		}
		env = append(env, kv)
	}
	return append(env, "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb", markVar+"="+jobID)
}

// Run runs a command and gives its result. It ends at its limit, at Stop, or when ctx ends, with every program it started.
func (r *Runner) Run(ctx context.Context, s Spec) Result {
	t0 := time.Now()
	dir := r.Dir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Result{Text: "The working folder " + dir + " could not be made: " + err.Error(), Exit: -1}
	}
	args := []string{r.ShellPath(), "-lc", s.Command}
	j := &job{id: s.Job, stop: make(chan struct{})}
	if r.scope() {
		j.unit = "sleutel-cmd-" + s.Job
		args = append([]string{or(r.SystemdRun, "systemd-run"), "--user", "--scope", "--collect", "--quiet", "--unit=" + j.unit, "--"}, args...)
	}
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = dir
	cmd.Env = environment(s.Job)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	pr, pw, err := os.Pipe()
	if err != nil {
		return Result{Text: err.Error(), Exit: -1}
	}
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := start(cmd); err != nil {
		pr.Close()
		pw.Close()
		return Result{Text: "The command could not start: " + err.Error(), Exit: -1}
	}
	pw.Close()
	j.pgid = cmd.Process.Pid
	r.mu.Lock()
	if r.jobs == nil {
		r.jobs, r.ran = map[string]*job{}, map[string]bool{}
	}
	if len(r.ran) > 10000 {
		r.ran = map[string]bool{}
	}
	r.jobs[s.Job], r.ran[s.Job] = j, true
	r.mu.Unlock()
	defer func() { r.mu.Lock(); delete(r.jobs, s.Job); r.mu.Unlock() }()

	col := &collector{}
	var colMu sync.Mutex
	eof := make(chan struct{})
	go func() {
		buf := make([]byte, 32<<10)
		for {
			n, err := pr.Read(buf)
			if n > 0 {
				colMu.Lock()
				col.Write(buf[:n])
				colMu.Unlock()
			}
			if err != nil {
				break
			}
		}
		pr.Close()
		close(eof)
	}()
	exited := make(chan error, 1)
	go func() { exited <- wait(cmd) }()

	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	res := Result{}
	var werr error
	select {
	case werr = <-exited:
	case <-timer.C:
		res.TimedOut = true
	case <-j.stop:
		res.Stopped = true
	case <-ctx.Done():
		res.Stopped = true
	}
	if res.TimedOut || res.Stopped {
		r.end([]*job{j}, func(m string) bool { return m == s.Job }, nil)
		werr = <-exited
	}
	res.Ms = max(time.Since(t0).Milliseconds(), 1)
	res.Exit = exitOf(cmd, werr)
	select {
	case <-eof:
	case <-time.After(150 * time.Millisecond): // a program left running holds the output open
	}
	colMu.Lock()
	res.Text, res.Clipped, res.Binary = col.result()
	colMu.Unlock()
	if !res.TimedOut && !res.Stopped {
		left := members(func(m string) bool { return m == s.Job }, []int{j.pgid}, nil)
		res.Left = len(left)
		if len(left) > 0 {
			r.mu.Lock()
			if r.left == nil {
				r.left = map[int]string{}
			}
			for _, pid := range left {
				r.left[pid] = s.Job
			}
			r.mu.Unlock()
		}
	}
	return res
}

func exitOf(cmd *exec.Cmd, err error) int {
	var ee *exec.ExitError
	if cmd.ProcessState == nil {
		return -1
	}
	if ws, ok := cmd.ProcessState.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		return 128 + int(ws.Signal())
	}
	if err != nil && !errors.As(err, &ee) {
		return -1
	}
	return cmd.ProcessState.ExitCode()
}

// end ends jobs with every program in their groups, their scopes and that carry their mark (see members): SIGTERM,
// then SIGKILL after 2 seconds. It gives how many programs it ended.
func (r *Runner) end(jobs []*job, mark, anywhere func(string) bool) int {
	var groups []int
	for _, j := range jobs {
		groups = append(groups, j.pgid)
		if j.unit != "" {
			Output(context.Background(), or(r.Systemctl, "systemctl"), "--user", "kill", "--signal=SIGTERM", j.unit+".scope")
		}
	}
	procs := members(mark, groups, anywhere)
	for _, g := range groups {
		if g > 1 {
			syscall.Kill(-g, syscall.SIGTERM)
		}
	}
	for _, p := range procs {
		syscall.Kill(p, syscall.SIGTERM)
	}
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(25 * time.Millisecond) {
		if !anyAlive(procs) {
			break
		}
	}
	for _, j := range jobs {
		if j.unit != "" && anyAlive(procs) {
			Output(context.Background(), or(r.Systemctl, "systemctl"), "--user", "kill", "--signal=SIGKILL", j.unit+".scope")
		}
	}
	for _, g := range groups {
		if g > 1 {
			syscall.Kill(-g, syscall.SIGKILL)
		}
	}
	for _, p := range members(mark, groups, anywhere) {
		syscall.Kill(p, syscall.SIGKILL)
	}
	for _, p := range procs {
		syscall.Kill(p, syscall.SIGKILL)
	}
	return len(procs)
}

func anyAlive(procs []int) bool {
	for _, p := range procs {
		if alive(p) {
			return true
		}
	}
	return false
}

// Stop ends a running job (the page's Stop). It says whether that job was running.
func (r *Runner) Stop(id string) bool {
	r.mu.Lock()
	j := r.jobs[id]
	r.mu.Unlock()
	if j == nil {
		return false
	}
	j.once.Do(func() { close(j.stop) })
	return true
}

// Running says whether a job runs now.
func (r *Runner) Running() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.jobs) > 0
}

// Left lists the programs that commands left running and that still run.
func (r *Runner) Left() []Program {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Program
	for pid, j := range r.left {
		if !alive(pid) {
			delete(r.left, pid)
			continue
		}
		out = append(out, Program{Pid: pid, Job: j, Name: nameOf(pid)})
	}
	return out
}

// EndLeft ends every program that commands left running (End them, in the tray). It gives how many it ended.
func (r *Runner) EndLeft() int {
	left := r.Left()
	if len(left) == 0 {
		return 0
	}
	jobs := map[string]bool{}
	for _, p := range left {
		jobs[p.Job] = true
	}
	n := r.end(nil, func(m string) bool { return jobs[m] }, nil)
	r.mu.Lock()
	r.left = nil
	r.mu.Unlock()
	return n
}

// StopAll is the stop key's part here: it ends every running command and every program that this client's commands
// started (each carries its job's mark), and the programs of a job that an earlier run adopted. It gives how many it
// ended.
func (r *Runner) StopAll() int {
	r.mu.Lock()
	var jobs []*job
	for _, j := range r.jobs {
		jobs = append(jobs, j)
		j.once.Do(func() { close(j.stop) })
	}
	r.mu.Unlock()
	n := r.end(jobs, r.isRan, r.isAdopted)
	r.mu.Lock()
	r.left = nil
	r.mu.Unlock()
	return n
}
