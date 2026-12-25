//go:build !linux

package store

import (
	"context"
	"errors"
)

// Watch is built per system: inotify on Linux; ReadDirectoryChangesW on Windows and the Keychain on macOS come with
// their clients.
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	return errors.New("the terms file is not watched on this system yet")
}
