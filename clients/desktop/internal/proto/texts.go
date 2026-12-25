package proto

import (
	"errors"
	"fmt"
)

// What the server or the way to it can answer, each with the text the client shows (DESIGN device-control §1.3).
var (
	ErrRevoked     = errors.New("revoked")
	ErrCloned      = errors.New("cloned")
	ErrCancelled   = errors.New("cancelled")
	ErrExpired     = errors.New("expired")
	ErrBusy        = errors.New("busy")
	ErrCode        = errors.New("code")
	ErrProof       = errors.New("proof")
	ErrRefused     = errors.New("refused")
	ErrUnreachable = errors.New("unreachable")
	ErrNotSleutel  = errors.New("not sleutel")
	ErrAccess      = errors.New("cloudflare access")
	ErrChallenge   = errors.New("cloudflare challenge")
)

// Text is what the client says for an error of the protocol; host names the server.
func Text(err error, host string) string {
	switch {
	case errors.Is(err, ErrCode):
		return "This pairing code has expired or was already used. Make a new one in Sleutel."
	case errors.Is(err, ErrUnreachable):
		return "Sleutel could not be reached at this address. Check it, and that this computer is online."
	case errors.Is(err, ErrNotSleutel):
		return "This address answered, but not as Sleutel. Check the address."
	case errors.Is(err, ErrAccess):
		return "Sleutel refused the pairing. Ask whoever runs your Sleutel to allow paired devices (a Cloudflare Access Bypass for /api/client/, see the README)."
	case errors.Is(err, ErrChallenge):
		return "Cloudflare asked this computer to prove it is a person, which a program cannot do. Ask whoever runs your Sleutel to let /api/client/ through (see the README: Paired devices, Cloudflare)."
	case errors.Is(err, ErrCancelled):
		return "Pairing was cancelled in Sleutel."
	case errors.Is(err, ErrExpired):
		return "Pairing was not confirmed in Sleutel within 10 minutes. Make a new code there and pair again."
	case errors.Is(err, ErrBusy):
		return "Sleutel has had too many tries from paired devices in the last minute. Wait a minute, then try again."
	case errors.Is(err, ErrProof):
		return "Sleutel could not check this computer's new key. Use the address exactly as Pair a device… shows it."
	case errors.Is(err, ErrRevoked):
		return "This computer was unpaired from Sleutel. Pair it again to use it."
	case errors.Is(err, ErrCloned):
		return "Two programs answer as this computer. Its key may have been copied. Unpair it, then pair it again."
	case errors.Is(err, ErrRefused):
		return "Sleutel at " + host + " refused this computer's request. If this goes on, unpair it and pair it again."
	case errors.Is(err, ErrAddress):
		return ErrAddress.Error()
	}
	return err.Error()
}

// WaitingText is shown while the page has not confirmed.
func WaitingText(check string) string {
	return "Waiting for you to confirm in Sleutel. Check code: " + ShowCheck(check)
}

// PairedText is shown once the page confirmed.
func PairedText(host string) string {
	return fmt.Sprintf("Paired with %s. Everything is off until you turn it on here, in Terms.", host)
}
