// The tests of the lock of a Mac's screen (DESIGN device-control §2.3, §6.4): read from the session's dictionary
// (CGSessionCopyCurrentDictionary) as CoreFoundation's values read into Go's. Pure.
package screen

import "testing"

func TestTheLockOfAMacIsReadFromItsSessionDictionary(t *testing.T) {
	on := func(m map[string]any) map[string]any {
		m["kCGSSessionOnConsoleKey"] = true
		m["kCGSessionLoginDoneKey"] = true
		return m
	}
	for _, c := range []struct {
		name    string
		session map[string]any
		want    LockState
	}{
		{"no session to read (no window server, or not the person's)", nil, LockUnknown},
		{"the person's session, unlocked", on(map[string]any{"kCGSSessionUserNameKey": "you"}), Unlocked},
		{"locked", on(map[string]any{"CGSSessionScreenIsLocked": true}), Locked},
		{"the lock key there and false", on(map[string]any{"CGSSessionScreenIsLocked": false}), Unlocked},
		{"locked, as a number", on(map[string]any{"CGSSessionScreenIsLocked": int64(1)}), Locked},
		{"another user's session is on the screen (fast user switching)", map[string]any{"kCGSSessionOnConsoleKey": false, "kCGSessionLoginDoneKey": true}, Locked},
		{"the login is not done", map[string]any{"kCGSSessionOnConsoleKey": true, "kCGSessionLoginDoneKey": false}, Locked},
		{"a session that does not say whether it is on the screen", map[string]any{"kCGSessionLoginDoneKey": true}, LockUnknown},
		{"a lock key of another type", on(map[string]any{"CGSSessionScreenIsLocked": "yes"}), LockUnknown},
	} {
		if got := MacLock(c.session); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
