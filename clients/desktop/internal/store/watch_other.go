//go:build !linux && !windows

package store

import (
	"context"
	"errors"
)

// Watch is built per system: inotify on Linux, ReadDirectoryChangesW on Windows; the Keychain on macOS comes with its
// client.
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	return errors.New("the terms file is not watched on this system yet")
}
