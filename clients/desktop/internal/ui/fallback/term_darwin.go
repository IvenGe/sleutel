//go:build darwin

// The terminal's own calls on macOS (TIOCGETA, TIOCFLUSH with FREAD): whether a file is a terminal, and throwing away
// what was typed so far. The Mac client asks in the terminal it was started from (sleutel-client run) until its own
// windows come.
package fallback

import "golang.org/x/sys/unix"

func isTerm(fd int) bool {
	_, err := unix.IoctlGetTermios(fd, unix.TIOCGETA)
	return err == nil
}

// fread is FREAD of sys/fcntl.h: TIOCFLUSH throws away what was typed and not yet read.
const fread = 1

func flushInput(fd int) { unix.IoctlSetPointerInt(fd, unix.TIOCFLUSH, fread) }
