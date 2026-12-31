//go:build linux || darwin

// Commands followed by their process group and by the programs the client saw under them while they ran: how the Mac
// client runs commands (DESIGN device-control §6.4), where there is no systemd scope, no subreaper and no job object.
// The shell starts as the leader of a group of its own; while it runs the client reads the process table every second
// and keeps every program it finds under it (Follow), and every program of the person's that started after the shell
// and carries the job's marks in its environment (one that left the group and the tree between two looks: a double
// fork with setsid); the time limit, Stop, End them and the stop key end the group and every program seen; what still
// runs when the shell has ended is counted (left). A program that clears its environment and leaves the group within
// a moment is not seen (clients/README.md, Stopping commands). How the shell is started and how the
// table is read are given (run_darwin.go: posix_spawn with the responsibility disclaimed, sysctl kern.proc), so that
// this part is the same code that the tests run on Linux with fork and exec and /proc (follow_linux_test.go).
package shell

import (
	"context"
	"maps"
	"os"
	"sort"
	"sync"
	"syscall"
	"time"
)

// A Follower runs commands and follows their programs.
type Follower struct {
	// Spawn starts a program as the leader of a process group of its own, with its output on out and nothing to read.
	Spawn func(path string, argv, env []string, dir string, out *os.File) (pid int, err error)
	// Scan reads the process table: every program, those that ended and were not yet reaped marked as such.
	Scan  func() []Proc
	Every time.Duration // how often the table is read while a command runs; 0: every second
	Uid   int           // the person's user: no other's program is ever a command's
	// Mark reads the marks a program carries in its environment (SLEUTEL_JOB, SLEUTEL_OWNER; ok when it could be read):
	// a program that left its command's group and tree between two looks (a double fork with setsid) still carries
	// them, unless it cleared its environment. Owner is the mark of this client's commands. nil: no marks are read.
	Mark  func(pid int) (job, owner string, ok bool)
	Owner string
	// Forks, where given, tells of a fork in a program it watches as it happens (kqueue's NOTE_FORK on a Mac): the
	// follower then reads the table at once, not at the next look, and watches every program it follows. It ends when
	// stop is closed. nil: the table is read every Every.
	Forks func(stop <-chan struct{}) (watch func(pid int), forked <-chan struct{})

	mu   sync.Mutex
	jobs map[string]*fjob // running, and those whose programs still run
}

type fjob struct {
	id      string
	shell   ProcID
	seen    map[ProcID]Proc
	other   map[ProcID]bool // programs whose marks were read and are not this job's: not read again
	gone    bool            // its group's id is no longer read
	running bool
	stop    chan struct{}
	once    sync.Once
}

// forkGap is the least time between two looks that forks set off.
const forkGap = 20 * time.Millisecond

func (f *Follower) every() time.Duration {
	if f.Every > 0 {
		return f.Every
	}
	return time.Second
}

// skip are the programs never a command's: the client itself, and the system's first (launchd, init).
func skip() map[int]bool { return map[int]bool{os.Getpid(): true, 1: true, 0: true} }

// look adds what one look at the table t finds of a job's programs to what the client saw, and gives those that run now.
func (f *Follower) look(j *fjob, t []Proc) map[ProcID]Proc {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(t) == 0 { // a table that could not be read (it always holds launchd): what was seen stands
		return maps.Clone(j.seen)
	}
	f.marked(j, t)
	now, gone := Follow(t, Followed{Shell: j.shell, Pgid: j.shell.Pid, Uid: f.Uid, Seen: j.seen, GroupGone: j.gone, Skip: skip()})
	j.gone = gone
	j.seen = now // what ended is no longer the job's
	return now
}

// marked adds to what the client saw of a job the person's programs that started after its shell and carry its marks
// (the job and this client's owner): a program that left the command's group and tree between two looks. Each other
// program's marks are read once; one whose environment cannot be read now is read again at the next look. f.mu held.
func (f *Follower) marked(j *fjob, t []Proc) {
	if f.Mark == nil || j.id == "" {
		return
	}
	sk := skip()
	for _, p := range t {
		id := p.id()
		if p.Uid != f.Uid || p.Zombie || sk[p.Pid] || p.Start < j.shell.Start || id == j.shell || j.other[id] {
			continue
		}
		if _, in := j.seen[id]; in {
			continue
		}
		job, owner, ok := f.Mark(p.Pid)
		switch {
		case !ok:
		case job == j.id && owner == f.Owner:
			j.seen[id] = p
		default:
			if j.other == nil {
				j.other = map[ProcID]bool{}
			}
			j.other[id] = true
		}
	}
}

// live gives the programs of jobs that run now, in one look at the table.
func (f *Follower) live(js []*fjob) map[ProcID]Proc {
	t := f.Scan()
	all := map[ProcID]Proc{}
	for _, j := range js {
		for id, p := range f.look(j, t) {
			all[id] = p
		}
	}
	return all
}

// Run runs a command (path argv, in dir, with env) and gives its result. It ends at its limit, at Stop, or when ctx
// ends, with every program of it the client knows.
func (f *Follower) Run(ctx context.Context, s Spec, path string, argv, env []string, dir string) Result {
	t0 := time.Now()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Result{Text: "The working folder " + dir + " could not be made: " + err.Error(), Exit: -1}
	}
	pr, pw, err := os.Pipe()
	if err != nil {
		return Result{Text: err.Error(), Exit: -1}
	}
	pid, err := f.Spawn(path, argv, env, dir, pw)
	pw.Close()
	if err != nil {
		pr.Close()
		return Result{Text: "The command could not start: " + err.Error(), Exit: -1}
	}
	j := &fjob{id: s.Job, shell: ProcID{Pid: pid}, seen: map[ProcID]Proc{}, running: true, stop: make(chan struct{})}
	// The shell's start, read before anything waits for it: until then no other program can have its pid (one that
	// already ended is in the table until it is reaped).
	t := f.Scan()
	for _, p := range t {
		if p.Pid == pid {
			j.shell.Start = p.Start
		}
	}
	f.mu.Lock()
	if f.jobs == nil {
		f.jobs = map[string]*fjob{}
	}
	f.jobs[s.Job] = j
	f.mu.Unlock()
	f.look(j, t)
	exited := make(chan int, 1)
	go func() { exited <- waitExit(pid) }()
	looking := make(chan struct{})
	watch, forked := func(int) {}, (<-chan struct{})(nil)
	if f.Forks != nil {
		watch, forked = f.Forks(looking)
		watch(pid)
	}
	go func() {
		var last time.Time
		for {
			select {
			case <-looking:
				return
			case <-time.After(f.every()):
			case <-forked:
				// A program that forks without end must not keep the table read without a pause.
				if wait := forkGap - time.Since(last); wait > 0 {
					time.Sleep(wait)
				}
			}
			for id := range f.look(j, f.Scan()) {
				watch(id.Pid)
			}
			last = time.Now()
		}
	}()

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
		f.end([]*fjob{j})
		select {
		case res.Exit = <-exited:
		case <-time.After(2 * time.Second): // a shell that does not die
			res.Exit = -1
		}
	}
	close(looking)
	res.Ms = max(time.Since(t0).Milliseconds(), 1)
	select {
	case <-eof:
	case <-time.After(150 * time.Millisecond): // a program left running holds the output open
	}
	pr.Close() // a program left running that writes on gets a closed pipe, as after "| head"
	<-eof
	colMu.Lock()
	res.Text, res.Clipped, res.Binary, res.Hidden = col.result(s.Hide, s.HideTail)
	colMu.Unlock()
	left := f.look(j, f.Scan())
	res.Left = len(left)
	f.mu.Lock()
	j.running = false
	if len(left) == 0 && f.jobs[s.Job] == j {
		delete(f.jobs, s.Job)
	}
	f.mu.Unlock()
	return res
}

// waitExit waits for the shell and gives how it ended: its exit code, or 128 and the signal that ended it, as a shell
// says; -1 when it cannot be waited for.
func waitExit(pid int) int {
	var ws syscall.WaitStatus
	for {
		_, err := syscall.Wait4(pid, &ws, 0, nil)
		if err == syscall.EINTR {
			continue
		}
		if err != nil {
			return -1
		}
		if ws.Signaled() {
			return 128 + int(ws.Signal())
		}
		return ws.ExitStatus()
	}
}

// end ends jobs with every program of theirs: SIGTERM to each group (while it is theirs) and each program, up to 2
// seconds for them to end, then what is left is stopped (SIGSTOP, look again, until a look finds nothing new: a
// program that keeps starting others cannot between a look and the kill) and killed. It gives the programs it ended.
func (f *Follower) end(js []*fjob) map[ProcID]bool {
	ended := map[ProcID]bool{}
	groups := func(sig syscall.Signal) {
		f.mu.Lock()
		defer f.mu.Unlock()
		for _, j := range js {
			if !j.gone {
				syscall.Kill(-j.shell.Pid, sig)
			}
		}
	}
	now := f.live(js)
	groups(syscall.SIGTERM)
	for id := range now {
		ended[id] = true
		syscall.Kill(id.Pid, syscall.SIGTERM)
	}
	for stop := time.Now().Add(2 * time.Second); time.Now().Before(stop); time.Sleep(25 * time.Millisecond) {
		if len(f.live(js)) == 0 {
			return ended
		}
	}
	frozen := map[ProcID]bool{}
	for round := 0; round < 50; round++ {
		fresh := 0
		groups(syscall.SIGSTOP)
		for id := range f.live(js) {
			if !frozen[id] {
				frozen[id], ended[id] = true, true
				syscall.Kill(id.Pid, syscall.SIGSTOP)
				fresh++
			}
		}
		if fresh == 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	groups(syscall.SIGKILL)
	for id := range frozen {
		syscall.Kill(id.Pid, syscall.SIGKILL)
	}
	for round := 0; round < 20; round++ {
		rest := f.live(js)
		if len(rest) == 0 {
			break
		}
		for id := range rest {
			ended[id] = true
			syscall.Kill(id.Pid, syscall.SIGKILL)
		}
		time.Sleep(10 * time.Millisecond)
	}
	return ended
}

// Stop ends a running job (the page's Stop). It says whether that job was running.
func (f *Follower) Stop(id string) bool {
	f.mu.Lock()
	j := f.jobs[id]
	running := j != nil && j.running
	f.mu.Unlock()
	if !running {
		return false
	}
	j.once.Do(func() { close(j.stop) })
	return true
}

// Running says whether a command runs now.
func (f *Follower) Running() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, j := range f.jobs {
		if j.running {
			return true
		}
	}
	return false
}

// left gives the jobs whose commands ended and whose programs the client still follows.
func (f *Follower) left() []*fjob {
	f.mu.Lock()
	defer f.mu.Unlock()
	var js []*fjob
	for _, j := range f.jobs {
		if !j.running {
			js = append(js, j)
		}
	}
	return js
}

// Left lists the programs that commands left running and that still run; a job with none left is followed no more.
func (f *Follower) Left() []Program {
	js := f.left()
	if len(js) == 0 {
		return nil
	}
	t := f.Scan()
	var out []Program
	for _, j := range js {
		now := f.look(j, t)
		if len(now) == 0 {
			f.mu.Lock()
			if f.jobs[j.id] == j && !j.running {
				delete(f.jobs, j.id)
			}
			f.mu.Unlock()
		}
		for _, p := range now {
			out = append(out, Program{Pid: p.Pid, Job: j.id, Name: p.Name})
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].Pid < out[b].Pid })
	return out
}

// EndLeft ends every program that commands left running (End them, in the menu). It gives how many it ended.
func (f *Follower) EndLeft() int {
	js := f.left()
	if len(js) == 0 {
		return 0
	}
	n := len(f.end(js))
	f.Left() // what is gone is followed no more
	return n
}

// StopAll is the stop key's part here: it ends every running command and every program that commands left. It gives
// how many programs it ended.
func (f *Follower) StopAll() int {
	f.mu.Lock()
	var js, running []*fjob
	for _, j := range f.jobs {
		js = append(js, j)
		if j.running {
			running = append(running, j)
		}
	}
	f.mu.Unlock()
	if len(js) == 0 {
		return 0
	}
	ended := map[ProcID]bool{}
	for id := range f.live(js) {
		ended[id] = true
	}
	for _, j := range running {
		j.once.Do(func() { close(j.stop) })
	}
	for id := range f.end(js) {
		ended[id] = true
	}
	f.Left()
	return len(ended)
}
