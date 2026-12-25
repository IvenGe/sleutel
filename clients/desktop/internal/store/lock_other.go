//go:build !linux && !darwin

package store

import (
	"errors"
	"os"
)

// ErrRunning: another run of the client holds the lock.
var ErrRunning = errors.New("Sleutel client is already running.")

// Lock is built per system: flock on Linux and macOS; a named mutex on Windows comes with its client.
func Lock(p Paths) (*os.File, error) {
	return nil, errors.New("one run per user is not kept on this system yet")
}
