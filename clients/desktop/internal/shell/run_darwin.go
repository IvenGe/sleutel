//go:build darwin

// The Mac client's runner of commands (DESIGN device-control §6.4): /bin/zsh (or the shell the terms name) without its
// start-up files, with the PATH of macOS's login shells, started with posix_spawn and its responsibility disclaimed so
// that macOS asks for a command's own rights (spawn_darwin.go), as the leader of a process group of its own, and
// followed by that group, by the programs the client saw under it and by the programs that carry the job's marks in
// their environment, read from the process table each second through sysctl kern.proc and kern.procargs2, and at once
// when a followed program forks (kqueue's NOTE_FORK) (follow.go). Stop, the time limit, End them and the stop key end
// them; what still runs when the shell has ended is counted.
package shell

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

// A Runner runs the commands of jobs on a Mac.
type Runner struct {
	Shell   string // the shell the terms name; empty: /bin/zsh
	Workdir string // where commands start; empty: ~/Sleutel
	Home    string // empty: the person's home folder
	// OnEscape is the Linux runner's (a sentinel ended by another program); a Mac's commands have no sentinel.
	OnEscape func(job string)
	// IDs are the person's user and groups, for what commands can change (Program); nil: this process's.
	IDs func() (uid int, gids []int)
	// Passwd is read for the home folders a folder of the PATH names with ~ (Program); empty: /etc/passwd, which on a
	// Mac lists the system's own users only, so such a folder counts as one commands can change.
	Passwd string
	// OnDisclaimLost is told once when macOS shows that a command it started does not answer for itself: from then on
	// the Terms page says commands can use the client's rights (Disclaims).
	OnDisclaimLost func()

	once sync.Once
	f    *Follower
	sp   spawner
}

func (r *Runner) follower() *Follower {
	r.once.Do(func() {
		r.sp = newSpawner(func() {
			if r.OnDisclaimLost != nil {
				r.OnDisclaimLost()
			}
		})
		r.f = &Follower{Spawn: r.sp.spawn, Scan: procTable, Uid: os.Getuid(), Mark: procMark, Owner: r.owner(), Forks: forks}
	})
	return r.f
}

// ShellPath is the shell commands run in.
func (r *Runner) ShellPath() string { return MacShellPath(r.Shell, executable) }

// Disclaims says whether commands start with their responsibility disclaimed, so that macOS asks for their own
// rights, as macOS last showed it; where this macOS has no way to, or ignored it, they have the client's
// (MacRightsLine).
func (r *Runner) Disclaims() bool {
	r.follower()
	return r.sp.disclaim.On()
}

// commandPath is the PATH commands run with: that of macOS's login shells (MacPath, from root's /etc/paths and
// /etc/paths.d), then the client's own.
func commandPath() string {
	etc, _ := os.ReadFile("/etc/paths")
	d := map[string]string{}
	if ents, err := os.ReadDir("/etc/paths.d"); err == nil {
		for _, e := range ents {
			if b, err := os.ReadFile(filepath.Join("/etc/paths.d", e.Name())); err == nil && e.Type().IsRegular() {
				d[e.Name()] = string(b)
			}
		}
	}
	return MacPath(string(etc), d, os.Getenv("PATH"))
}

// Run runs a command and gives its result.
func (r *Runner) Run(ctx context.Context, s Spec) Result {
	if strings.IndexByte(s.Command, 0) >= 0 {
		return Result{Text: "The command could not start: it holds a NUL character.", Exit: -1}
	}
	sh := r.ShellPath()
	env := macEnvironment(os.Environ(), s.Job, r.owner(), commandPath())
	return r.follower().Run(ctx, s, sh, shellArgs(sh, s.Command), env, r.Dir())
}

func (r *Runner) Stop(id string) bool { return r.follower().Stop(id) }
func (r *Runner) StopAll() int        { return r.follower().StopAll() }
func (r *Runner) Left() []Program     { return r.follower().Left() }
func (r *Runner) EndLeft() int        { return r.follower().EndLeft() }
func (r *Runner) Running() bool       { return r.follower().Running() }

// Adopt and AdoptLeft take on what an earlier run left on Linux, by the sentinels and marks /proc shows; on a Mac a
// client that ended during a job starts paused (§2.8), and the programs that job left are not found again.
func (r *Runner) Adopt(string)   {}
func (r *Runner) AdoptLeft() int { return 0 }

// procTable reads every program from the process table (sysctl kern.proc.all): pid, parent, group, start, user,
// name, and whether it ended and was not yet reaped. A table that cannot be read gives none, and the follower then
// keeps what it saw before.
func procTable() []Proc {
	ks, err := unix.SysctlKinfoProcSlice("kern.proc.all")
	if err != nil {
		return nil
	}
	out := make([]Proc, 0, len(ks))
	for i := range ks {
		k := &ks[i]
		p := &k.Proc
		name := string(p.P_comm[:])
		if n := strings.IndexByte(name, 0); n >= 0 {
			name = name[:n]
		}
		out = append(out, Proc{Pid: int(p.P_pid), Ppid: int(k.Eproc.Ppid), Pgid: int(k.Eproc.Pgid),
			Start: p.P_starttime.Sec*1_000_000 + int64(p.P_starttime.Usec), Uid: int(k.Eproc.Ucred.Uid), Name: name,
			Zombie: p.P_stat == sZomb})
	}
	return out
}

// sZomb is a process that ended and was not yet reaped (SZOMB, sys/proc.h).
const sZomb = 5

// procMark reads the marks a program carries in its environment, from its block of sysctl kern.procargs2, which macOS
// gives for the person's own programs; ok is false where it gives none (another user's, or one that ended).
func procMark(pid int) (job, owner string, ok bool) {
	b, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return "", "", false
	}
	return ProcArgsMarks(b)
}

// forks tells of every fork of a program it watches as it happens (kqueue, EVFILT_PROC with NOTE_FORK), so that the
// follower reads the table at once rather than at the next second; it ends when stop is closed. Where there is no
// kqueue, it tells of none, and the table is read each second.
func forks(stop <-chan struct{}) (func(pid int), <-chan struct{}) {
	kq, err := unix.Kqueue()
	if err != nil {
		return func(int) {}, nil
	}
	out := make(chan struct{}, 1)
	var mu sync.Mutex
	watched := map[int]bool{}
	closed := false
	end := func() {
		mu.Lock()
		if !closed {
			closed = true
			unix.Close(kq)
		}
		mu.Unlock()
	}
	watch := func(pid int) {
		mu.Lock()
		defer mu.Unlock()
		if closed || watched[pid] {
			return
		}
		watched[pid] = true
		var ev unix.Kevent_t
		unix.SetKevent(&ev, pid, unix.EVFILT_PROC, unix.EV_ADD|unix.EV_ENABLE)
		ev.Fflags = unix.NOTE_FORK
		unix.Kevent(kq, []unix.Kevent_t{ev}, nil, nil) // a program that already ended cannot be watched: nothing to do
	}
	go func() {
		defer end()
		evs := make([]unix.Kevent_t, 16)
		wait := unix.NsecToTimespec(int64(200 * time.Millisecond)) // how often stop is looked at
		for {
			select {
			case <-stop:
				return
			default:
			}
			n, err := unix.Kevent(kq, nil, evs, &wait)
			if err != nil && err != unix.EINTR {
				return
			}
			if n > 0 {
				select {
				case out <- struct{}{}:
				default: // a look is due already
				}
			}
		}
	}()
	return watch, out
}

// Init is the Linux client's sentinel of a command; a Mac's commands have none.
func Init() error { return nil }

// HideMemory keeps other programs of the person's from attaching to the client as a debugger and reading its memory
// (PT_DENY_ATTACH), as PR_SET_DUMPABLE does on Linux.
func HideMemory() error { return unix.PtraceDenyAttach() }
