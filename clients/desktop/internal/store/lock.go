//go:build linux || darwin

package store

import (
	"errors"
	"io"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

// ErrRunning: another run of the client holds the lock.
var ErrRunning = errors.New("Sleutel client is already running.")

// Lock takes the lock that keeps the client to one run per user, so that two runs never take turns with one key. It
// is held while the returned file is open.
func Lock(p Paths) (io.Closer, error) {
	if err := os.MkdirAll(p.State, 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(filepath.Join(p.State, "lock"), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, unix.EWOULDBLOCK) {
			return nil, ErrRunning
		}
		return nil, err
	}
	return f, nil
}
