// Package winsec holds the Windows client's security decisions as pure functions over the values it is given (DESIGN
// device-control §2.3, §2.7, §6.3), so that they are tested on every system: whether the client may start with the
// token it has, whether the desktop that takes the input now is the person's own, and whether a window's process runs
// above the client. token_windows.go reads the real values: the client's own token, and the token of a window's process.
package winsec

import "strings"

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

// SecureDesktop says whether input must wait because the desktop that takes it now is not the person's own (§2.7):
// OpenInputDesktop failed (err), or the desktop it opened is not named Default. Winlogon's desktop holds UAC's prompt,
// Ctrl+Alt+Del and the lock screen, and the screen saver has one of its own; SendInput would fail there without a word,
// so the step is refused with its reason instead. Desktop names are not case-sensitive.
func SecureDesktop(name string, err error) bool {
	return err != nil || !strings.EqualFold(name, "Default")
}

// A Process is what the client read of the process a window belongs to: the integrity level of its token, with the
// error of opening or reading it.
type Process struct {
	Integrity uint32
	Err       error
}

// Higher says whether a window's process runs above the client (own is the client's integrity level): Windows' UIPI
// drops input sent to such a window without a word, and it is often one run as administrator. A token the client cannot
// open or read counts as higher, as an unreadable token of its own does at the start.
func Higher(own uint32, p Process) bool {
	return p.Err != nil || p.Integrity > own
}
