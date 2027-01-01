//go:build linux || darwin

// After an update on Linux and macOS, the new program takes this process's place (exec), once this run has let go of
// its lock, its socket and its windows: the same process, terminal and session, now the new version.
package main

import (
	"os"
	"syscall"
)

func startAgain(program string) error { return syscall.Exec(program, []string{program}, os.Environ()) }
