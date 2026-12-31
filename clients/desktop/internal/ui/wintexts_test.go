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

func TestTheTrayHintHasAButtonThatOpensTheTaskbarSettings(t *testing.T) {
	c := TrayHintWindow()
	if c.Title != TrayHint || len(c.Lines) != 0 || c.Yes != "Open the taskbar settings" || c.No != "Close" {
		t.Errorf("%+v", c)
	}
}

func TestTheWindowsUninstallSaysWhenItsProgramFolderGoes(t *testing.T) {
	if RemovedLater != "Its program folder is removed a moment after the client has ended." {
		t.Errorf("%q", RemovedLater)
	}
	if NotInstalledNote != "Start the client when I sign in works once the client is installed: start it again and choose Install." {
		t.Errorf("%q", NotInstalledNote)
	}
}
