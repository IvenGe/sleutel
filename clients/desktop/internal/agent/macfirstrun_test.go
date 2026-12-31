// The test of the first-run screen naming this computer's own stop key (Control+Option+Shift+Esc on a Mac).
package agent

import (
	"strings"
	"testing"
)

func TestTheFirstRunScreenNamesTheStopKeyOfThisComputer(t *testing.T) {
	title, mac := FirstRunWith("Control+Option+Shift+Esc")
	if title != "Sleutel client" || mac[3] != "  · a frame shows while Sleutel uses the screen, and Control+Option+Shift+Esc stops it at once;" {
		t.Errorf("a Mac's first run: %q %q", title, mac)
	}
	_, linux := FirstRun()
	_, same := FirstRunWith("Ctrl+Alt+Shift+Esc")
	if strings.Join(linux, "\n") != strings.Join(same, "\n") || !strings.Contains(linux[3], "Ctrl+Alt+Shift+Esc stops it at once") {
		t.Errorf("Linux and Windows: %q", linux)
	}
	for i := range linux {
		if i != 3 && linux[i] != mac[i] {
			t.Errorf("line %d differs: %q and %q", i, linux[i], mac[i])
		}
	}
}

// The stop key's notification names the menu the client's icon opens on this computer: the tray's on Linux and
// Windows, the one in the menu bar on a Mac, which has no tray (§1.8).
func TestTheStopNotificationNamesTheMenuOfThisComputer(t *testing.T) {
	if StopTextIn(TrayMenu) != StopText || StopText != "Sleutel stopped and is paused on this computer. Resume it in the tray menu." {
		t.Errorf("Linux and Windows: %q", StopTextIn(TrayMenu))
	}
	if got := StopTextIn(MenuBarMenu); got != "Sleutel stopped and is paused on this computer. Resume it in its menu in the menu bar." {
		t.Errorf("a Mac: %q", got)
	}
	if (&Agent{Mac: true}).menuName() != MenuBarMenu || (&Agent{}).menuName() != TrayMenu {
		t.Error("the agent names the wrong menu")
	}
}
