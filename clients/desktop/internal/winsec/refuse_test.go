// The refusals before input on Windows over given values (DESIGN device-control §2.3, §2.7, §6.3): the input desktop
// that is not the person's own, or cannot be opened, is the secure desktop; a window whose process runs at a higher
// integrity level than the client, or whose token cannot be read, is elevated.
package winsec

import (
	"errors"
	"testing"
)

func TestInputWaitsWhileTheInputDesktopIsNotThePersonsOwnOrCannotBeOpened(t *testing.T) {
	denied := errors.New("OpenInputDesktop: access is denied")
	cases := []struct {
		name   string
		desk   string
		err    error
		secure bool
	}{
		{"the person's own desktop", "Default", nil, false},
		{"its name in another case: desktop names are not case-sensitive", "default", nil, false},
		{"UAC's prompt or Ctrl+Alt+Del: winlogon's desktop", "Winlogon", nil, true},
		{"the screen saver's desktop", "Screen-saver", nil, true},
		{"a desktop another program made", "Sandbox", nil, true},
		{"OpenInputDesktop fails (the lock screen, UAC)", "", denied, true},
		{"its name could be read but came with an error", "Default", denied, true},
		{"no name at all", "", nil, true},
	}
	for _, c := range cases {
		if got := SecureDesktop(c.desk, c.err); got != c.secure {
			t.Errorf("%s: SecureDesktop(%q, %v) = %v, want %v", c.name, c.desk, c.err, got, c.secure)
		}
	}
}

func TestAWindowOfAProcessAboveTheClientOrWhoseTokenCannotBeReadIsElevated(t *testing.T) {
	denied := errors.New("OpenProcessToken: access is denied")
	cases := []struct {
		name     string
		own      uint32
		p        Process
		elevated bool
	}{
		{"an app of the person's at medium integrity", Medium, Process{Integrity: Medium}, false},
		{"a sandboxed app at low integrity (a browser's tab)", Medium, Process{Integrity: Low}, false},
		{"an app at untrusted integrity", Medium, Process{Integrity: Untrusted}, false},
		{"Task Manager or another app run as administrator", Medium, Process{Integrity: High}, true},
		{"an app with UI access (the on-screen keyboard)", Medium, Process{Integrity: MediumPlus}, true},
		{"a window of a SYSTEM service", Medium, Process{Integrity: System}, true},
		{"the token cannot be opened: counted as elevated", Medium, Process{Err: denied}, true},
		{"the token cannot be opened, whatever level it says", Medium, Process{Integrity: Low, Err: denied}, true},
		{"a client started at low integrity, before a medium app", Low, Process{Integrity: Medium}, true},
	}
	for _, c := range cases {
		if got := Higher(c.own, c.p); got != c.elevated {
			t.Errorf("%s: Higher(%#x, %+v) = %v, want %v", c.name, c.own, c.p, got, c.elevated)
		}
	}
}
