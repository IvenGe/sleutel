// The Windows client's own texts (DESIGN device-control §1.2), word for word.
package ui

import "testing"

func TestTheWindowsClientAsksBeforeItInstallsItselfInTheDesignsWords(t *testing.T) {
	c := InstallQuestion()
	if c.Title != "Install Sleutel client for you (no administrator needed)?" || len(c.Lines) != 1 || c.Lines[0] != "It will start when you sign in." {
		t.Errorf("InstallQuestion = %+v", c)
	}
	if c.Yes != "Install" || c.No != "Run once without installing" {
		t.Errorf("buttons %q / %q", c.Yes, c.No)
	}
}

func TestTheFirstRunSaysWhereWindowsHidesTheTrayIcon(t *testing.T) {
	if TrayHint != "Windows may hide the Sleutel icon. To see it always: Settings › Personalization › Taskbar › Other system tray icons › Sleutel client." {
		t.Errorf("TrayHint = %q", TrayHint)
	}
	if TraySettings != "ms-settings:taskbar" {
		t.Errorf("TraySettings = %q", TraySettings)
	}
}
