// The person taking over (DESIGN device-control §1.8, §6.2): while Sleutel acts on the screen, a raw event of XInput2
// that a device of the person's made means they use the mouse or keyboard themselves, and the batch stops. Sleutel's
// own input, and any other program's, goes through XTEST and comes from the XTEST devices.
package x11

import "strings"

// xtestDevice says whether a device is one of the XTEST devices of a master (every master pair has its own): input a
// program sent through XTEST comes from one of these.
func xtestDevice(d device) bool {
	return strings.HasSuffix(d.Name, " XTEST pointer") || strings.HasSuffix(d.Name, " XTEST keyboard")
}

// TakesOver says whether a raw event is the person at this computer using the mouse or keyboard: a key or a button
// pressed, or the pointer moved, by a device that is not an XTEST device. A key or a button let go is not: it was
// pressed before, as the click on Allow that let the batch go. A device the list does not name yet (one plugged in a
// moment ago, before the client read the list again) counts as the person's, since no program makes one through XTEST.
func TakesOver(devs []device, r Raw) bool {
	switch r.Type {
	case xiRawKeyPress, xiRawButtonPress, xiRawMotion:
	default:
		return false
	}
	for _, d := range devs {
		if d.ID == r.Source {
			return !xtestDevice(d)
		}
	}
	return true
}
