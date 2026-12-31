//go:build !linux && !darwin && !windows

package store

import (
	"errors"
	"io"
)

// ErrRunning: another run of the client holds the lock.
var ErrRunning = errors.New("Sleutel client is already running.")

// Lock is built per system: flock on Linux and macOS, a named mutex on Windows.
func Lock(p Paths) (io.Closer, error) {
	return nil, errors.New("one run per user is not kept on this system yet")
}
