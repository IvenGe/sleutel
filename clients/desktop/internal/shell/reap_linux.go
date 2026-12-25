//go:build linux

package shell

import (
	"context"
	"os"
	"os/exec"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// The client is the subreaper of what its commands start (prctl PR_SET_CHILD_SUBREAPER): a program that leaves its
// group or forks twice stays the client's descendant, so Stop finds it. The client then reaps those orphans itself.
// Every program the client starts goes through start() here, so that the reaper never takes the exit of a program
// that os/exec still waits for.
var reaper struct {
	sync.Mutex
	active map[int]bool
	once   sync.Once
}

// Init makes the client the subreaper of its commands and starts reaping.
func Init() error {
	if err := unix.Prctl(unix.PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0); err != nil {
		return err
	}
	reaper.once.Do(func() {
		reaper.active = map[int]bool{}
		ch := make(chan os.Signal, 8)
		signal.Notify(ch, syscall.SIGCHLD)
		go func() {
			tick := time.NewTicker(2 * time.Second)
			for {
				select {
				case <-ch:
				case <-tick.C:
				}
				reapOrphans()
			}
		}()
	})
	return nil
}

// HideMemory keeps other programs of the person from reading the client's memory through /proc.
func HideMemory() error { return unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0) }

func reapOrphans() {
	reaper.Lock()
	defer reaper.Unlock()
	self := os.Getpid()
	for _, pid := range pids() {
		if reaper.active[pid] {
			continue
		}
		if ppid, _, _, st := stat(pid); ppid == self && st == 'Z' {
			var ws unix.WaitStatus
			unix.Wait4(pid, &ws, unix.WNOHANG, nil)
		}
	}
}

// start starts a program that os/exec will wait for, so that the reaper leaves it alone.
func start(cmd *exec.Cmd) error {
	reaper.Lock()
	defer reaper.Unlock()
	if err := cmd.Start(); err != nil {
		return err
	}
	if reaper.active != nil {
		reaper.active[cmd.Process.Pid] = true
	}
	return nil
}

func wait(cmd *exec.Cmd) error {
	err := cmd.Wait()
	reaper.Lock()
	delete(reaper.active, cmd.Process.Pid)
	reaper.Unlock()
	return err
}

// Output runs a program of the client's own (systemctl, a dialog) and gives what it printed. Every other part of the
// client starts programs through this, for the reaper.
func Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var out limited
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := start(cmd); err != nil {
		return nil, err
	}
	err := wait(cmd)
	return out.b, err
}

type limited struct{ b []byte }

func (l *limited) Write(p []byte) (int, error) {
	if len(l.b) < 1<<20 {
		l.b = append(l.b, p[:min(len(p), 1<<20-len(l.b))]...)
	}
	return len(p), nil
}
