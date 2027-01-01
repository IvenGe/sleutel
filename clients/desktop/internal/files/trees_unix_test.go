//go:build linux || darwin

// The pieces of a made-up tree that Linux and macOS make their own way: a named pipe; no junctions here.
package files

import (
	"errors"

	"golang.org/x/sys/unix"
)

func mkfifo(p string) error { return unix.Mkfifo(p, 0o644) }

func junction(p, to string) error { return errors.New("junctions are Windows'") }
