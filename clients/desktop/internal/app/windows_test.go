// What a Windows computer says it is, as the pairing tells the page (DESIGN device-control §1.3, §6.3).
package app

import "testing"

func TestAWindowsComputerSaysWhichWindowsItRuns(t *testing.T) {
	for _, c := range []struct {
		product, display string
		build            int
		want             string
	}{
		{"Windows 10 Pro", "23H2", 22631, "Windows 11 Pro 23H2"}, // Windows 11 still says 10 in ProductName
		{"Windows 10 Home", "22H2", 19045, "Windows 10 Home 22H2"},
		{"Windows 11 Pro", "24H2", 26100, "Windows 11 Pro 24H2"},
		{"Windows 10 Enterprise", "", 19041, "Windows 10 Enterprise"},
		{"  Windows 10 Pro  ", " 21H2 ", 22000, "Windows 11 Pro 21H2"},
		{"", "", 0, "Windows"},
		{"", "24H2", 26100, "Windows 24H2"},
	} {
		if got := WindowsText(c.product, c.display, c.build); got != c.want {
			t.Errorf("%q %q %d: %q, want %q", c.product, c.display, c.build, got, c.want)
		}
	}
}
