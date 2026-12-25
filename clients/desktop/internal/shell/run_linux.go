//go:build linux

package shell

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// markVar and ownerVar mark every program of a job in its environment: a hint for what a later run of the client
// takes on, never the only way a program is found (a program can drop its environment; see sentinel_linux.go).
const (
	markVar  = "SLEUTEL_JOB"
	ownerVar = "SLEUTEL_OWNER"
)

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
	// Self is the program that serves as a command's sentinel (Init does); empty: this program.
	Self string
	// OnEscape is told when a command's sentinel was ended by a program the client did not start: what that command
	// started may then run where the client cannot see it.
	OnEscape func(job string)
	// IDs are the person's user and groups, for what commands can change (Program); nil: this process's.
	IDs func() (uid int, gids []int)
	// Passwd is the passwd file, for the person's shell and the home folders a folder of the PATH names with ~ (Program);
	// empty: /etc/passwd.
	Passwd string

	mu      sync.Mutex
	running map[string]*job // the jobs whose command runs now
	watch   map[string]*job // the jobs whose programs the client follows: this run's while their sentinel runs, and those taken on
}

// A job whose programs the client follows. Its fields are read and written under the Runner's mu.
type job struct {
	id       string
	sentinel int  // its sentinel's pid; 0: none (it ended, or a job taken on has none)
	mine     bool // this run started it: its sentinel is this process's child
	hint     bool // its programs are also found by their marks: a job taken on, or one whose sentinel another program ended
	unit     string
	ending   bool // the client ends it now: its sentinel's end is the client's doing
	stop     chan struct{}
	once     sync.Once
}

// view is a job as one look at the processes reads it.
type view struct {
	id       string
	sentinel int
	mine     bool
	hint     bool
}

func (j *job) view() view { return view{j.id, j.sentinel, j.mine, j.hint} }

func (r *Runner) home() string {
	if r.Home != "" {
		return r.Home
	}
	h, _ := os.UserHomeDir()
	return h
}

// owner names the home this runner works for: the sentinels and the marks of its commands carry it, so that a runner
// takes on only what a runner of the same home left.
func (r *Runner) owner() string {
	sum := sha256.Sum256([]byte(filepath.Clean(r.home())))
	return hex.EncodeToString(sum[:8])
}

// ShellPath is the shell commands run in.
func (r *Runner) ShellPath() string {
	if r.Shell != "" {
		return r.Shell
	}
	return shellOf(r.passwd(), os.Getuid(), executable)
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

// self is the program a command's sentinel runs: this program, or, when an update replaced its file, the program
// that runs now (not through systemd-run, which would start itself).
func (r *Runner) self(scoped bool) (string, error) {
	if r.Self != "" {
		return r.Self, nil
	}
	exe, err := os.Executable()
	if err == nil && executable(exe) {
		return exe, nil
	}
	if scoped {
		return "", err
	}
	return "/proc/self/exe", nil
}

// defaultPath is the PATH of a command when the client started without one.
const defaultPath = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

// commandPath is the PATH commands run with: the one the client started with.
func commandPath() string {
	if p, ok := os.LookupEnv("PATH"); ok {
		return p
	}
	return defaultPath
}

// environment is what a command runs with: the client's own environment, without BASH_ENV and ENV (files a shell reads
// before the command, which another command could write), with its PATH and Sleutel's marks.
func environment(jobID, owner string) []string {
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if k == markVar || k == ownerVar || k == "SLEUTEL" || k == "NO_COLOR" || k == "TERM" || k == "BASH_ENV" || k == "ENV" || k == "PATH" {
			continue
		}
		env = append(env, kv)
	}
	return append(env, "PATH="+commandPath(), "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb", markVar+"="+jobID, ownerVar+"="+owner)
}

// shellArgs is how a shell runs a command: without its login and start-up files (bash --noprofile --norc, zsh -f, fish
// --no-config, csh -f), so that a file another command wrote in the home folder (~/.profile, ~/.bashrc, ~/.zshenv) is
// not read by the commands after it. The PATH is the one the client started with, that of the person's session.
func shellArgs(sh, command string) []string {
	switch strings.TrimSuffix(filepath.Base(sh), "-static") {
	case "bash":
		return []string{sh, "--noprofile", "--norc", "-c", command}
	case "zsh", "csh", "tcsh":
		return []string{sh, "-f", "-c", command}
	case "fish":
		return []string{sh, "--no-config", "-c", command}
	}
	return []string{sh, "-c", command}
}

// Run runs a command and gives its result. It ends at its limit, at Stop, or when ctx ends, with every program it
// started. The command runs under a sentinel of its own (sentinel_linux.go), in a session of its own: no program of a
// command shares a terminal with the client, which may ask its questions there.
func (r *Runner) Run(ctx context.Context, s Spec) Result {
	t0 := time.Now()
	dir := r.Dir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Result{Text: "The working folder " + dir + " could not be made: " + err.Error(), Exit: -1}
	}
	scoped := r.scope()
	self, err := r.self(scoped)
	if err != nil {
		return Result{Text: "The command could not start: " + err.Error(), Exit: -1}
	}
	args := append([]string{self, sentinelArg, s.Job, r.owner(), "--"}, shellArgs(r.ShellPath(), s.Command)...)
	j := &job{id: s.Job, mine: true, stop: make(chan struct{})}
	if scoped {
		j.unit = "sleutel-cmd-" + s.Job
		args = append([]string{or(r.SystemdRun, "systemd-run"), "--user", "--scope", "--collect", "--quiet", "--unit=" + j.unit, "--"}, args...)
	}
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = dir
	cmd.Env = environment(s.Job, r.owner())
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	pr, pw, err := os.Pipe()
	if err != nil {
		return Result{Text: err.Error(), Exit: -1}
	}
	sr, sw, err := os.Pipe()
	if err != nil {
		pr.Close()
		pw.Close()
		return Result{Text: err.Error(), Exit: -1}
	}
	cmd.Stdout, cmd.Stderr, cmd.ExtraFiles = pw, pw, []*os.File{sw}
	if err := cmd.Start(); err != nil {
		for _, f := range []*os.File{pr, pw, sr, sw} {
			f.Close()
		}
		return Result{Text: "The command could not start: " + err.Error(), Exit: -1}
	}
	pw.Close()
	sw.Close()
	r.mu.Lock()
	j.sentinel = cmd.Process.Pid
	if r.running == nil {
		r.running, r.watch = map[string]*job{}, map[string]*job{}
	}
	r.running[s.Job], r.watch[s.Job] = j, j
	r.mu.Unlock()
	defer func() { r.mu.Lock(); delete(r.running, s.Job); r.mu.Unlock() }()
	go func() { cmd.Wait(); r.ended(j, cmd.ProcessState) }()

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
		close(eof)
	}()
	// How the shell ended, as its sentinel says. When the sentinel ended first (another program ended it), how is not
	// known: -1, once the shell is gone.
	exited := make(chan int, 1)
	go func() {
		code, shellPid, told := -1, 0, false
		sc := bufio.NewScanner(sr)
		for sc.Scan() {
			if v, ok := strings.CutPrefix(sc.Text(), "pid "); ok {
				shellPid, _ = strconv.Atoi(v)
			} else if v, ok := strings.CutPrefix(sc.Text(), "exit "); ok {
				code, _ = strconv.Atoi(v)
				told = true
				break
			}
		}
		sr.Close()
		for !told && shellPid > 0 && alive(shellPid) {
			time.Sleep(50 * time.Millisecond)
		}
		exited <- code
	}()

	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	res := Result{}
	select {
	case res.Exit = <-exited:
	case <-timer.C:
		res.TimedOut = true
	case <-j.stop:
		res.Stopped = true
	case <-ctx.Done():
		res.Stopped = true
	}
	if res.TimedOut || res.Stopped {
		r.end([]*job{j})
		select {
		case res.Exit = <-exited:
		case <-time.After(2 * time.Second): // the shell could not be ended (a program that does not die)
			res.Exit = -1
		}
	}
	res.Ms = max(time.Since(t0).Milliseconds(), 1)
	select {
	case <-eof:
	case <-time.After(150 * time.Millisecond): // a program left running holds the output open
	}
	// The result is taken: a program left running that writes on gets a closed pipe, as after "| head".
	pr.Close()
	<-eof
	colMu.Lock()
	res.Text, res.Clipped, res.Binary, res.Hidden = col.result(s.Hide, s.HideTail)
	colMu.Unlock()
	r.mu.Lock()
	v, skip := j.view(), r.skipLocked()
	r.mu.Unlock()
	res.Left = len(r.members(scan(), v, skip))
	return res
}

// ended notes that a sentinel ended. It ends by itself once nothing its command started runs; one that a signal ended
// while the client did not end it was ended by a program of the command, or of the person: what the command started
// may run on unseen, so the client is told, and looks for those programs by their marks from now on.
func (r *Runner) ended(j *job, ps *os.ProcessState) {
	r.mu.Lock()
	escaped := !j.ending && ps != nil && !ps.Exited()
	j.sentinel = 0
	if escaped {
		j.hint = true
	}
	if !j.hint && r.watch[j.id] == j {
		delete(r.watch, j.id)
	}
	r.mu.Unlock()
	if escaped && r.OnEscape != nil {
		r.OnEscape(j.id)
	}
}

// skipLocked gives the processes a job of another run never holds: the client itself, and the sentinels of this run's
// own commands (a client that a command started may run under an earlier run's job). r.mu is held.
func (r *Runner) skipLocked() map[int]bool {
	skip := map[int]bool{os.Getpid(): true}
	for _, j := range r.watch {
		if j.mine && j.sentinel > 0 {
			skip[j.sentinel] = true
		}
	}
	return skip
}

// members gives the programs of a job that run, by one look at the processes: every descendant of its sentinel, and,
// for a job taken on or whose sentinel is gone, every program of this person that carries its mark and owner, with
// their descendants. The sentinels themselves are never members.
func (r *Runner) members(t table, v view, skip map[int]bool) []int {
	var out []int
	seen := map[int]bool{}
	add := func(p int) {
		if !seen[p] && !skip[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	if s := v.sentinel; s > 0 && t.runs(s) {
		if r.isSentinel(s, v) {
			own := map[int]bool{}
			for k := range skip {
				own[k] = k != s
			}
			for _, p := range t.below(s, own) {
				add(p)
			}
		}
	}
	if v.hint {
		uid := os.Getuid()
		for pid := range t.parent {
			if seen[pid] || skip[pid] || uidOf(pid) != uid {
				continue
			}
			if job, o := marksOf(pid); job != v.id || o != r.owner() {
				continue
			}
			if j, _ := sentinelOf(pid); j != "" {
				continue
			}
			add(pid)
			for _, p := range t.below(pid, skip) {
				add(p)
			}
		}
	}
	return out
}

// isSentinel says whether a process is still the sentinel of a job: this run's own, or one of this person's whose
// arguments name the job and this home (a process of another person can carry the same arguments).
func (r *Runner) isSentinel(pid int, v view) bool {
	if v.mine {
		return true
	}
	job, o := sentinelOf(pid)
	return job == v.id && o == r.owner() && uidOf(pid) == os.Getuid()
}

// all gives the programs of jobs that run now, each once.
func (r *Runner) all(vs []view, skip map[int]bool) []int {
	t := scan()
	seen := map[int]bool{}
	var out []int
	for _, v := range vs {
		for _, p := range r.members(t, v, skip) {
			if !seen[p] {
				seen[p] = true
				out = append(out, p)
			}
		}
	}
	return out
}

// end ends jobs with every program they started: SIGTERM, up to 2 seconds for them to end, then what is left is
// stopped (SIGSTOP, look again, until a look finds nothing new: a program that keeps starting others cannot between
// a look and the kill) and killed. A sentinel with nothing left under it is ended too. It gives the programs it ended.
func (r *Runner) end(js []*job) map[int]bool {
	r.mu.Lock()
	var vs []view
	var units []string
	for _, j := range js {
		j.ending = true
		vs = append(vs, j.view())
		if j.unit != "" {
			units = append(units, j.unit)
		}
	}
	skip := r.skipLocked()
	r.mu.Unlock()
	killed := map[*job]bool{}
	defer func() {
		r.mu.Lock()
		for _, j := range js {
			if j.sentinel > 0 && !killed[j] {
				j.ending = false // it runs on (what is left under it would not die): its end is no longer the client's doing
			}
		}
		r.mu.Unlock()
	}()
	systemctl := func(sig string) {
		for _, u := range units {
			Output(context.Background(), or(r.Systemctl, "systemctl"), "--user", "kill", "--signal="+sig, u+".scope")
		}
	}
	systemctl("SIGTERM")
	ended := map[int]bool{}
	for _, p := range r.all(vs, skip) {
		ended[p] = true
		syscall.Kill(p, syscall.SIGTERM)
	}
	for stop := time.Now().Add(2 * time.Second); time.Now().Before(stop); time.Sleep(25 * time.Millisecond) {
		if len(r.all(vs, skip)) == 0 {
			break
		}
	}
	frozen := map[int]bool{}
	for round := 0; round < 50; round++ {
		fresh := 0
		for _, p := range r.all(vs, skip) {
			if !frozen[p] {
				frozen[p], ended[p] = true, true
				syscall.Kill(p, syscall.SIGSTOP)
				fresh++
			}
		}
		if fresh == 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if len(frozen) > 0 {
		systemctl("SIGKILL")
	}
	for p := range frozen {
		syscall.Kill(p, syscall.SIGKILL)
	}
	for round := 0; round < 20; round++ {
		rest := r.all(vs, skip)
		if len(rest) == 0 {
			break
		}
		for _, p := range rest {
			ended[p] = true
			syscall.Kill(p, syscall.SIGKILL)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(r.all(vs, skip)) == 0 {
		for i, v := range vs {
			if v.sentinel > 0 {
				if r.isSentinel(v.sentinel, v) {
					killed[js[i]] = true
					syscall.Kill(v.sentinel, syscall.SIGKILL)
				}
			}
		}
	}
	return ended
}

// Stop ends a running job (the page's Stop). It says whether that job was running.
func (r *Runner) Stop(id string) bool {
	r.mu.Lock()
	j := r.running[id]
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
	return len(r.running) > 0
}

// leftJobs gives the jobs whose commands ended (or ran in an earlier run) and that the client still follows.
func (r *Runner) leftJobs() ([]*job, []view, map[int]bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var js []*job
	var vs []view
	for id, j := range r.watch {
		if r.running[id] == nil {
			js, vs = append(js, j), append(vs, j.view())
		}
	}
	return js, vs, r.skipLocked()
}

// Left lists the programs that commands left running and that still run, those of an earlier run taken on included.
// A job with nothing left whose sentinel is gone is no longer followed.
func (r *Runner) Left() []Program {
	js, vs, skip := r.leftJobs()
	if len(js) == 0 {
		return nil
	}
	t := scan()
	var out []Program
	for i, v := range vs {
		ms := r.members(t, v, skip)
		if len(ms) == 0 && (v.sentinel == 0 || !t.runs(v.sentinel)) {
			r.mu.Lock()
			if r.watch[v.id] == js[i] && r.running[v.id] == nil {
				delete(r.watch, v.id)
			}
			r.mu.Unlock()
		}
		for _, p := range ms {
			out = append(out, Program{Pid: p, Job: v.id, Name: nameOf(p)})
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].Pid < out[b].Pid })
	return out
}

// EndLeft ends every program that commands left running (End them, in the tray). It gives how many it ended.
func (r *Runner) EndLeft() int {
	js, _, _ := r.leftJobs()
	if len(js) == 0 {
		return 0
	}
	n := len(r.end(js))
	r.Left() // what is gone is no longer followed
	return n
}

// StopAll is the stop key's part here: it ends every running command and every program that commands started, of this
// run and those taken on from an earlier one. It gives how many it ended.
func (r *Runner) StopAll() int {
	r.mu.Lock()
	var js []*job
	var vs []view
	for _, j := range r.watch {
		js, vs = append(js, j), append(vs, j.view())
	}
	skip := r.skipLocked()
	r.mu.Unlock()
	if len(js) == 0 {
		return 0
	}
	// What runs before the running commands hear Stop (they end their own programs too, at the same time): counted.
	ended := map[int]bool{}
	for _, p := range r.all(vs, skip) {
		ended[p] = true
	}
	r.mu.Lock()
	for _, j := range r.running {
		j.once.Do(func() { close(j.stop) })
	}
	r.mu.Unlock()
	for p := range r.end(js) {
		ended[p] = true
	}
	r.Left()
	return len(ended)
}

// Adopt takes on a job that an earlier run of the client was running when it ended: its programs are counted, and the
// stop key ends them, wherever they are now.
func (r *Runner) Adopt(id string) {
	if !jobMark.MatchString(id) {
		return
	}
	owner, s := r.owner(), 0
	for _, pid := range pids() {
		if job, o := sentinelOf(pid); job == id && o == owner && pid != os.Getpid() && uidOf(pid) == os.Getuid() {
			s = pid // another person's process can carry the same arguments: only one of this person's is the sentinel
		}
	}
	r.take(map[string]int{id: s})
}

func (r *Runner) take(found map[string]int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.watch == nil {
		r.running, r.watch = map[string]*job{}, map[string]*job{}
	}
	for id, s := range found {
		if _, known := r.watch[id]; known {
			continue
		}
		j := &job{id: id, sentinel: s, hint: true, stop: make(chan struct{})}
		if r.scope() {
			j.unit = "sleutel-cmd-" + id
		}
		r.watch[id] = j
	}
}

// AdoptLeft takes on every job of this home whose programs an earlier run of the client left running (a run that was
// ended or crashed between two jobs knows nothing of them otherwise): their sentinels, and the programs that carry
// their marks. It gives how many programs run.
func (r *Runner) AdoptLeft() int {
	owner, uid, self := r.owner(), os.Getuid(), os.Getpid()
	found := map[string]int{}
	for _, pid := range pids() {
		if pid == self || uidOf(pid) != uid {
			continue
		}
		if job, o := sentinelOf(pid); job != "" {
			if o == owner {
				found[job] = pid
			}
			continue
		}
		if job, o := marksOf(pid); o == owner && jobMark.MatchString(job) {
			if _, ok := found[job]; !ok {
				found[job] = 0
			}
		}
	}
	r.mu.Lock()
	for id := range r.watch {
		delete(found, id)
	}
	r.mu.Unlock()
	if len(found) == 0 {
		return 0
	}
	r.take(found)
	return len(r.Left())
}
