//go:build linux

// The terminal's own calls on Linux: whether a file is a terminal, and throwing away what was typed so far.
package fallback

import "golang.org/x/sys/unix"

func isTerm(fd int) bool {
	_, err := unix.IoctlGetTermios(fd, unix.TCGETS)
	return err == nil
}

func flushInput(fd int) { unix.IoctlSetInt(fd, unix.TCFLSH, unix.TCIFLUSH) }
