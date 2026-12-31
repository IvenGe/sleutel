//go:build darwin

// The watch of the Mac client's terms: macOS tells a program nothing when another one changes its Keychain item (or
// its file), so the client looks at them every two seconds while it runs (Poll, macstore.go).
package store

import (
	"context"
	"time"
)

// Watch tells onChange of every change of the terms the client did not make, while ctx lasts.
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	go s.Poll(ctx, 2*time.Second, onChange)
	return nil
}
