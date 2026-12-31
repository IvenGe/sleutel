// The tests of the take-over (DESIGN device-control §1.8, §6.2): which raw events of XInput2 mean the person at this
// computer uses the mouse or keyboard while Sleutel acts. Pure: the device list and the events are given.
package x11

import "testing"

func TestARawEventFromARealDeviceIsThePersonAndXTESTInputIsNot(t *testing.T) {
	// A second master pair, as XIChangeHierarchy makes one: its XTEST slaves are XTEST devices too.
	devs := append(append([]device{}, xvfbDevices...), device{8, 1, "Second pointer"}, device{9, 2, "Second keyboard"},
		device{10, 3, "Second XTEST pointer"}, device{11, 4, "Second XTEST keyboard"})
	for _, c := range []struct {
		name string
		r    Raw
		want bool
	}{
		{"a key pressed on the keyboard", Raw{Type: xiRawKeyPress, Detail: 38, Source: kbd}, true},
		{"a button pressed on the mouse", Raw{Type: xiRawButtonPress, Detail: 1, Source: mouse}, true},
		{"the wheel of the mouse", Raw{Type: xiRawButtonPress, Detail: 4, Source: mouse}, true},
		{"the mouse moved", Raw{Type: xiRawMotion, Source: mouse}, true},
		{"a key through XTEST (Sleutel's own, or another program's)", Raw{Type: xiRawKeyPress, Detail: 38, Source: xtestKbd}, false},
		{"a button through XTEST", Raw{Type: xiRawButtonPress, Detail: 1, Source: xtestMouse}, false},
		{"the pointer moved through XTEST", Raw{Type: xiRawMotion, Source: xtestMouse}, false},
		{"a key through the XTEST device of another master", Raw{Type: xiRawKeyPress, Detail: 38, Source: 11}, false},
		{"a pointer moved through the XTEST device of another master", Raw{Type: xiRawMotion, Source: 10}, false},
		// A key or a button let go was pressed before, such as the click on Allow in the question that let the batch go.
		{"a key let go", Raw{Type: xiRawKeyRelease, Detail: 36, Source: kbd}, false},
		{"a button let go", Raw{Type: xiRawButtonRelease, Detail: 1, Source: mouse}, false},
		// A device plugged in a moment ago, which the list does not name yet, is the person's: no program makes one
		// through XTEST.
		{"a key of a device not in the list yet", Raw{Type: xiRawKeyPress, Detail: 38, Source: 14}, true},
		{"a change of the devices", Raw{Type: xiHierarchyChanged}, false},
	} {
		if got := TakesOver(devs, c.r); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
