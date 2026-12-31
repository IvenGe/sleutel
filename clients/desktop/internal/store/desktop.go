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

func desktopEntry(exe string, autostart bool) string {
	b := "[Desktop Entry]\nType=Application\nName=" + app.Name + "\nComment=Lets your own Sleutel use this computer, only as you allow\nExec=" + quoteExec(exe) + "\nTerminal=false\nCategories=Utility;\n"
	if autostart {
		b += "X-GNOME-Autostart-enabled=true\n"
	}
	return b
}

// WriteDesktopFiles writes the client's .desktop file (named by its app id, so that the desktop's portals know it) and,
// with Start the client when I sign in, the autostart file; without it, the autostart file is removed.
func WriteDesktopFiles(p Paths, exe string, autostart bool) error {
	for path, body := range map[string]string{p.DesktopFile: desktopEntry(exe, false)} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := writeFile(path, []byte(body)); err != nil {
			return err
		}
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
