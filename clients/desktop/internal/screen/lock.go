// The lock of the screen (DESIGN device-control §2.3, §6.2): Sleutel never sees or uses a locked screen. Where the
// client cannot tell whether the screen is locked, the state is unknown: the client then does not use the mouse and
// keyboard, and offers no standing grant for the screen or the mouse and keyboard (the agent decides that).
package screen

// A LockState is whether the screen of this session is locked: not known, not locked, or locked.
type LockState int

const (
	LockUnknown LockState = iota
	Unlocked
	Locked
)

func (s LockState) String() string { return [...]string{"unknown", "unlocked", "locked"}[s] }

// A Lock tells whether the screen of this session is locked now; it is asked anew each time.
type Lock interface {
	State() LockState
}
