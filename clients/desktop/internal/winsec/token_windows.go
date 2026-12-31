// The Windows client's own token, read for the start decision (winsec.go): TokenElevation, the integrity level of its
// label and its user. x/sys/windows's Token.IsElevated answers false when the token cannot be read, so each value is
// read here with its error.
package winsec

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// ReadToken reads this process's own token.
func ReadToken() Token {
	var t Token
	tok := windows.GetCurrentProcessToken()
	var elev uint32
	var n uint32
	if err := windows.GetTokenInformation(tok, windows.TokenElevation, (*byte)(unsafe.Pointer(&elev)), uint32(unsafe.Sizeof(elev)), &n); err != nil {
		t.ElevationErr = err
	}
	t.Elevated = elev != 0
	t.Integrity, t.IntegrityErr = integrity(tok)
	if u, err := tok.GetTokenUser(); err != nil {
		t.UserErr = err
	} else {
		t.System = u.User.Sid.IsWellKnown(windows.WinLocalSystemSid)
	}
	return t
}

// integrity reads the RID of a token's mandatory label: the last sub-authority of its SID.
func integrity(tok windows.Token) (uint32, error) {
	var n uint32
	windows.GetTokenInformation(tok, windows.TokenIntegrityLevel, nil, 0, &n)
	if n == 0 {
		n = 64
	}
	buf := make([]byte, n)
	if err := windows.GetTokenInformation(tok, windows.TokenIntegrityLevel, &buf[0], n, &n); err != nil {
		return 0, err
	}
	label := (*windows.Tokenmandatorylabel)(unsafe.Pointer(&buf[0]))
	sid := label.Label.Sid
	count := sid.SubAuthorityCount()
	if count == 0 {
		return 0, windows.ERROR_INVALID_SID
	}
	return sid.SubAuthority(uint32(count) - 1), nil
}

// ProcessIntegrity reads the integrity level of a process's token, for the refusal of a window that runs above the
// client (Higher): a process the client cannot open, or whose token it cannot read, comes back with the error.
// PROCESS_QUERY_LIMITED_INFORMATION is the least a token needs, and it is what Windows grants a process of the same
// user that runs at a lower level.
func ProcessIntegrity(pid uint32) Process {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return Process{Err: err}
	}
	defer windows.CloseHandle(h)
	var tok windows.Token
	if err := windows.OpenProcessToken(h, windows.TOKEN_QUERY, &tok); err != nil {
		return Process{Err: err}
	}
	defer tok.Close()
	level, err := integrity(tok)
	return Process{Integrity: level, Err: err}
}

// OwnIntegrity is the integrity level of the client's own token (the start refused one it could not read).
func OwnIntegrity() uint32 {
	level, err := integrity(windows.GetCurrentProcessToken())
	if err != nil {
		return 0 // nothing is below the lowest level: every window counts as higher, and no input is sent
	}
	return level
}
