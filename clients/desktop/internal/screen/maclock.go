// The lock of a Mac's screen (DESIGN device-control §2.3, §6.4): read from the dictionary of the session the client
// runs in (CGSessionCopyCurrentDictionary, read into Go's values by lock_darwin.go). Pure, so that every answer the
// dictionary can give is tested on every system.
package screen

// The keys of the session's dictionary that tell the lock: macOS's CGSSessionScreenIsLocked is there and true while
// the screen is locked; kCGSSessionOnConsoleKey is false while another user's session has the screen (fast user
// switching), and kCGSessionLoginDoneKey false before the login is done.
const (
	macLockedKey    = "CGSSessionScreenIsLocked"
	macOnConsoleKey = "kCGSSessionOnConsoleKey"
	macLoginDoneKey = "kCGSessionLoginDoneKey"
)

// truth reads a CFBoolean, or a CFNumber some macOS versions give instead; false for a value of another type.
func truth(v any) (bool, bool) {
	switch b := v.(type) {
	case bool:
		return b, true
	}
	if n, ok := num(v); ok {
		return n != 0, true
	}
	return false, false
}

// MacLock is the lock of the session from its dictionary: unknown where there is none (no window server, a session
// that is not the person's) or it does not say whether it has the screen; locked while the screen is locked, while
// another user's session has the screen, or before the login is done.
func MacLock(session map[string]any) LockState {
	if session == nil {
		return LockUnknown
	}
	on, ok := truth(session[macOnConsoleKey])
	if !ok {
		return LockUnknown
	}
	if !on {
		return Locked
	}
	if done, ok := truth(session[macLoginDoneKey]); ok && !done {
		return Locked
	}
	v, there := session[macLockedKey]
	if !there {
		return Unlocked
	}
	locked, ok := truth(v)
	switch {
	case !ok:
		return LockUnknown
	case locked:
		return Locked
	}
	return Unlocked
}
