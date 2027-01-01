// The OS's own signature of a client (DESIGN device-control §6.6): where the running client is signed by its
// publisher (Authenticode on Windows, a Developer ID on macOS), Update installs only a version signed by the same
// publisher. The system's own reading of a signature is in sign_windows.go and sign_darwin.go; Linux has none.
package update

import "strings"

// A Signature of a program or bundle, as the OS reads it: whether it is signed by a publisher, and by whom (the
// certificate's subject on Windows, the Team ID on macOS).
type Signature struct {
	Signed bool
	Signer string
}

// osSignature reads the OS's signature of a file; nil where the OS signs nothing (Linux).
var osSignature func(path string) (Signature, error)

// SameSigner says whether an update may take the running client's place as far as the OS's signature goes: an
// unsigned client takes any (the release key and the sums still hold); a signed one only an update that verifies and
// is signed by the same publisher.
func SameSigner(running, next Signature, nextErr error) error {
	if !running.Signed {
		return nil
	}
	if nextErr != nil || !next.Signed || running.Signer == "" || next.Signer != running.Signer {
		return ErrOtherSigner
	}
	return nil
}

// teamOf reads the Team ID out of what codesign -dv writes; "" for an ad hoc signature, which names no publisher.
func teamOf(out string) string {
	for _, line := range strings.Split(out, "\n") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(line), "TeamIdentifier="); ok && v != "not set" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
