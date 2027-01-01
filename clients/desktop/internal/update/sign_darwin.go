// macOS's own signature of the client's bundle (DESIGN device-control §6.4, §6.6): codesign names the Team ID of a
// Developer ID signature, and checks a whole bundle with --verify --deep --strict. An ad hoc signature names no
// publisher, so a client signed ad hoc counts as unsigned here.
package update

import (
	"errors"
	"os/exec"
	"strings"
)

func init() { osSignature = macSignature }

func macSignature(path string) (Signature, error) {
	out, err := exec.Command("/usr/bin/codesign", "-dv", "--verbose=2", path).CombinedOutput()
	if err != nil {
		if strings.Contains(string(out), "not signed at all") {
			return Signature{}, nil
		}
		return Signature{Signed: true}, errors.New(strings.TrimSpace(string(out)))
	}
	team := teamOf(string(out))
	if team == "" {
		return Signature{}, nil
	}
	if out, err := exec.Command("/usr/bin/codesign", "--verify", "--deep", "--strict", path).CombinedOutput(); err != nil {
		return Signature{Signed: true, Signer: team}, errors.New(strings.TrimSpace(string(out)))
	}
	return Signature{Signed: true, Signer: team}, nil
}
