//go:build !linux && !windows && !darwin

package store

import (
	"context"
	"errors"
)

// Watch is built per system: inotify on Linux, ReadDirectoryChangesW on Windows, a look every two seconds on macOS
// (watch_darwin.go).
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	return errors.New("the terms file is not watched on this system yet")
}
