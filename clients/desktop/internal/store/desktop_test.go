// The client's .desktop file (DESIGN device-control §1.2, §6.2): the Wayland portals know the client by the app id it
// registers, which must name an installed <app id>.desktop file, and GNOME matches the client's own windows (XWayland,
// WM_CLASS sleutel-client) to it. Its exact contents are pinned, and it is written alone before the client asks the
// desktop's portal anything, without touching the start at sign-in.
package store

import (
	"os"
	"path/filepath"
	"testing"
)

const wantDesktopFile = "[Desktop Entry]\n" +
	"Type=Application\n" +
	"Name=Sleutel client\n" +
	"Comment=Lets your own Sleutel use this computer, only as you allow\n" +
	"Exec=\"/opt/sleutel client/sleutel-client\"\n" +
	"Terminal=false\n" +
	"Categories=Utility;\n" +
	"StartupWMClass=sleutel-client\n"

func TestTheDesktopFileThePortalsKnowTheClientByIsExactlyThis(t *testing.T) {
	p := paths(t)
	if filepath.Base(p.DesktopFile) != "io.github.ivenge.sleutel.desktop" || filepath.Dir(p.DesktopFile) != filepath.Join(p.Home, ".local", "share", "applications") {
		t.Fatalf("the .desktop file is %s", p.DesktopFile)
	}
	if err := WriteDesktopFile(p, "/opt/sleutel client/sleutel-client"); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(p.DesktopFile)
	if err != nil || string(b) != wantDesktopFile {
		t.Errorf("the .desktop file:\n%s\nwant:\n%s", b, wantDesktopFile)
	}
	if _, err := os.Stat(p.Autostart); !os.IsNotExist(err) {
		t.Error("writing the .desktop file alone writes no autostart file")
	}
	// With the start at sign-in on, the autostart file is the same entry with GNOME's mark.
	if err := WriteDesktopFiles(p, "/opt/sleutel client/sleutel-client", true); err != nil {
		t.Fatal(err)
	}
	a, _ := os.ReadFile(p.Autostart)
	if string(a) != wantDesktopFile+"X-GNOME-Autostart-enabled=true\n" {
		t.Errorf("the autostart file:\n%s", a)
	}
	// Written alone again, it leaves the autostart file as it is.
	if err := WriteDesktopFile(p, "/opt/sleutel client/sleutel-client"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(p.Autostart); err != nil {
		t.Errorf("the autostart file went: %v", err)
	}
}
