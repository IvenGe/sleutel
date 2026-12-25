//go:build linux

package shell

import (
	"context"
	"os/exec"

	"golang.org/x/sys/unix"
)

// Init is called first by every program that runs commands (the client, and the tests that run commands): when this
// process was started as the sentinel of a command (sentinel_linux.go), it serves as one and never returns.
//
// The client itself is no subreaper: each command's own sentinel is the subreaper of what that command starts, so
// that the programs of one command stay apart from those of another, and from the programs the client starts for
// itself (a dialog, a browser for the Terms page), which are never mistaken for programs a command left running.
func Init() error {
	serveSentinel()
	return nil
}

// HideMemory keeps other programs of the person from reading the client's memory through /proc.
func HideMemory() error { return unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0) }

// Output runs a program of the client's own (systemctl, a dialog) and gives what it printed.
func Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var out limited
	cmd.Stdout, cmd.Stderr = &out, &out
	err := cmd.Run()
	return out.b, err
}

type limited struct{ b []byte }

func (l *limited) Write(p []byte) (int, error) {
	if len(l.b) < 1<<20 {
		l.b = append(l.b, p[:min(len(p), 1<<20-len(l.b))]...)
	}
	return len(p), nil
}
