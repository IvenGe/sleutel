// Package winsec holds the Windows client's security decisions as pure functions over the values it is given (DESIGN
// device-control §2.7, §6.3), so that they are tested on every system: whether the client may start with the token it
// has. The integrity level and the input desktop that input waits for come with the screen and input step, in this
// package too. token_windows.go reads the real values from the client's own token.
package winsec

// The mandatory integrity levels, as the RID of a token's label (SECURITY_MANDATORY_*_RID in winnt.h).
const (
	Untrusted  uint32 = 0x0000
	Low        uint32 = 0x1000
	Medium     uint32 = 0x2000
	MediumPlus uint32 = 0x2100
	High       uint32 = 0x3000
	System     uint32 = 0x4000
)

// A Token is what the client read of its own token: each value with the error of reading it.
type Token struct {
	Elevated     bool  // TokenElevation
	ElevationErr error // TokenElevation could not be read
	Integrity    uint32
	IntegrityErr error // TokenIntegrityLevel could not be read
	System       bool  // the token's user is LocalSystem
	UserErr      error // TokenUser could not be read
}

// MayStart says whether the client may start with this token. It refuses an elevated token, and a token it could not
// read whole: what it cannot read counts as elevated, since every command would then run with rights it cannot see.
// It also refuses a token above medium integrity without the elevation flag (an administrator with UAC off) and
// LocalSystem's, so that "never as administrator or SYSTEM" (§1.2) does not rest on the one flag.
func MayStart(t Token) bool {
	if t.ElevationErr != nil || t.IntegrityErr != nil || t.UserErr != nil {
		return false
	}
	return !t.Elevated && !t.System && t.Integrity < High
}
