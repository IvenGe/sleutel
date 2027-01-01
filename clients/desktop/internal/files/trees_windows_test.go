//go:build windows

// The pieces of a made-up tree that Windows makes its own way: a junction, which any user may make; no named pipes in a
// folder.
package files

import (
	"errors"
	"os/exec"
)

func mkfifo(p string) error { return errors.New("Windows keeps no named pipes in folders") }

func junction(p, to string) error { return exec.Command("cmd", "/c", "mklink", "/J", p, to).Run() }
