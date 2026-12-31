// The Windows client runs once per user (DESIGN device-control §3.5, §6.3): a named mutex in the namespace of this
// sign-in session, named by the person's own SID, held while the client runs.
package store

import (
	"errors"
	"io"

	"golang.org/x/sys/windows"
)

// ErrRunning: another run of the client holds the mutex.
var ErrRunning = errors.New("Sleutel client is already running.")

type mutex struct{ h windows.Handle }

func (m mutex) Close() error { return windows.CloseHandle(m.h) }

// MutexName is the name of the client's mutex for a user's SID.
func MutexName(sid string) string { return `Local\Sleutel client ` + sid }

// Lock takes the mutex. Another run that holds it gives ErrRunning; a mutex of that name this user may not open
// (another user's, made to stand in the way) is an error of its own, never taken for the client's.
func Lock(p Paths) (io.Closer, error) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	name, err := windows.UTF16PtrFromString(MutexName(u.User.Sid.String()))
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateMutex(nil, true, name)
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		windows.CloseHandle(h)
		return nil, ErrRunning
	}
	if err != nil {
		return nil, err
	}
	return mutex{h}, nil
}
