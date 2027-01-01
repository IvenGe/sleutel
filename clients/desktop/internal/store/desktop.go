package store

import (
	"os"
	"path/filepath"
	"strings"

	"sleutel/client/internal/app"
)

// quoteExec quotes a program for the Exec key of a .desktop file.
func quoteExec(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "`", "\\`", `$`, `\$`).Replace(s) + `"`
}

// desktopEntry is the client's .desktop entry. StartupWMClass is the WM_CLASS of the client's own windows, by which GNOME
// and KDE tie those windows (XWayland on a Wayland desktop) to the app id the portals know the client by.
func desktopEntry(exe string, autostart bool) string {
	b := "[Desktop Entry]\nType=Application\nName=" + app.Name + "\nComment=Lets your own Sleutel use this computer, only as you allow\nExec=" + quoteExec(exe) + "\nTerminal=false\nCategories=Utility;\nStartupWMClass=sleutel-client\n"
	if autostart {
		b += "X-GNOME-Autostart-enabled=true\n"
	}
	return b
}

// WriteDesktopFile writes the client's .desktop file alone, named by its app id: the portal's host app registry takes
// the app id only of an installed .desktop file, so a Wayland client writes it before it asks the portal anything.
func WriteDesktopFile(p Paths, exe string) error {
	if p.DesktopFile == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(p.DesktopFile), 0o755); err != nil {
		return err
	}
	return writeFile(p.DesktopFile, []byte(desktopEntry(exe, false)))
}

// WriteDesktopFiles writes the client's .desktop file (named by its app id, so that the desktop's portals know it) and,
// with Start the client when I sign in, the autostart file; without it, the autostart file is removed.
func WriteDesktopFiles(p Paths, exe string, autostart bool) error {
	if err := WriteDesktopFile(p, exe); err != nil {
		return err
	}
	if !autostart {
		if err := os.Remove(p.Autostart); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(p.Autostart), 0o755); err != nil {
		return err
	}
	return writeFile(p.Autostart, []byte(desktopEntry(exe, true)))
}

// RemoveDesktopFiles removes both, and gives what it could not remove.
func RemoveDesktopFiles(p Paths) []string {
	var left []string
	for _, f := range []string{p.DesktopFile, p.Autostart} {
		if f == "" {
			continue // a system without them (Windows starts the client from its Run key)
		}
		if err := os.Remove(f); err != nil && !os.IsNotExist(err) {
			left = append(left, f+": "+err.Error())
		}
	}
	return left
}
