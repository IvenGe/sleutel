// Package store keeps what the client keeps on this computer (DESIGN device-control §2.8, §3.4, §6.2): the terms with
// the pairing in one file under a MAC whose key, like the device key, is in the Secret Service when there is one (else
// in files only this user can read), the watch that sees every write the client did not make, the mark of a job that
// runs, the lock that keeps the client to one run per user, and its .desktop and autostart files.
package store

import (
	"os"
	"path/filepath"
	"runtime"

	"sleutel/client/internal/app"
)

// Paths are the client's places on Linux.
type Paths struct {
	Home        string
	Config      string // ~/.config/sleutel-client: the terms and, without a keyring, the keys
	State       string // ~/.local/state/sleutel-client: the log, the lock, the running mark
	Logs        string // Mac: ~/Library/Logs/Sleutel client, where macOS keeps a person's logs; empty: the log is in State
	Socket      string // where the running client listens for a second start and the command line
	Autostart   string // ~/.config/autostart/sleutel-client.desktop
	DesktopFile string // ~/.local/share/applications/<app id>.desktop, by which the portals know the client
	Install     string // Windows: %LOCALAPPDATA%\Programs\Sleutel client, where the client installs itself
	Program     string // Windows: the installed program, sleutel-client.exe in Install
}

func or(v, alt string) string {
	if v != "" {
		return v
	}
	return alt
}

// PathsFor gives the places for a home folder and the XDG variables in env.
func PathsFor(home string, env map[string]string) Paths {
	config := or(env["XDG_CONFIG_HOME"], filepath.Join(home, ".config"))
	state := or(env["XDG_STATE_HOME"], filepath.Join(home, ".local", "state"))
	data := or(env["XDG_DATA_HOME"], filepath.Join(home, ".local", "share"))
	p := Paths{
		Home:        home,
		Config:      filepath.Join(config, "sleutel-client"),
		State:       filepath.Join(state, "sleutel-client"),
		Autostart:   filepath.Join(config, "autostart", "sleutel-client.desktop"),
		DesktopFile: filepath.Join(data, "applications", app.AppID+".desktop"),
	}
	p.Socket = filepath.Join(p.State, "control.sock")
	if rt := env["XDG_RUNTIME_DIR"]; rt != "" {
		p.Socket = filepath.Join(rt, "sleutel-client.sock")
	}
	return p
}

// Default gives the places of the person running the client.
func Default() Paths {
	if runtime.GOOS == "windows" {
		return WindowsPathsFor(map[string]string{"APPDATA": os.Getenv("APPDATA"), "LOCALAPPDATA": os.Getenv("LOCALAPPDATA"), "USERPROFILE": os.Getenv("USERPROFILE")})
	}
	home, _ := os.UserHomeDir()
	if runtime.GOOS == "darwin" {
		return MacPathsFor(home, os.TempDir())
	}
	env := map[string]string{}
	for _, k := range []string{"XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"} {
		env[k] = os.Getenv(k)
	}
	return PathsFor(home, env)
}

// Log is the local log (§3.8): in Logs where the system has a place of its own for logs (a Mac), else in State.
func (p Paths) Log() string { return filepath.Join(or(p.Logs, p.State), "log.jsonl") }
