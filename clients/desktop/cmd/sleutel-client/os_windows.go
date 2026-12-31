// What the Windows client does its own way (DESIGN device-control §1.2, §6.3, §7.10): its name for the pairing, its
// install into the person's own folder for programs, its start at sign-in in the person's own Run key, and the removal
// of its program folder after it has ended. No service and no administrator anywhere.
package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/localui"
)

const osName = "windows"

// osText names this Windows from its own registry (ProductName, DisplayVersion, CurrentBuild).
func osText() string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion`, registry.QUERY_VALUE)
	if err != nil {
		return "Windows"
	}
	defer k.Close()
	product, _, _ := k.GetStringValue("ProductName")
	display, _, _ := k.GetStringValue("DisplayVersion")
	buildText, _, _ := k.GetStringValue("CurrentBuild")
	build, _ := strconv.Atoi(buildText)
	return app.WindowsText(product, display, build)
}

// desktopFiles keeps the Run value as Start the client when I sign in says: only the installed program writes it
// (firstrun.go, runKeyChange).
func (c *core) desktopFiles(autostart bool) {
	exe, _ := os.Executable()
	switch write, remove := runKeyChange(store.IsInstalled(c.p, exe), autostart); {
	case write:
		store.SetStartAtSignIn(c.p, true)
	case remove:
		store.SetStartAtSignIn(c.p, false)
	}
}

// installSelf copies the program into %LOCALAPPDATA%\Programs\Sleutel client and, while Start the client when I sign
// in is on (it is at first), names it in the Run key.
func (c *core) installSelf(exe string) error {
	if err := store.InstallProgram(c.p, exe); err != nil {
		return err
	}
	on := terms.Defaults().Settings.StartAtSignIn
	if st, _, err := c.st.Load(); err == nil {
		on = st.Terms.Settings.StartAtSignIn
	}
	if on {
		return store.SetStartAtSignIn(c.p, true)
	}
	return nil
}

// startInstalled starts the installed program, on its own: this run has let go of the one-run-per-user mutex.
func startInstalled(p store.Paths) error {
	cmd := exec.Command(p.Program)
	cmd.Dir = filepath.Dir(p.Program)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// removeProgram ends the Run value and, when the client is installed, has cmd remove its program folder a moment after
// the client has ended (a program that runs cannot be removed on Windows). A program run once from elsewhere is the
// person's own file to delete.
func (c *core) removeProgram() (lines, left []string) {
	if err := store.SetStartAtSignIn(c.p, false); err != nil {
		left = append(left, "the start at sign-in (Run key "+store.RunValueName+"): "+err.Error())
	}
	exe, _ := os.Executable()
	if _, err := os.Stat(c.p.Install); err == nil && c.p.Install != "" {
		sys, err := windows.GetSystemDirectory()
		line := ""
		if err == nil {
			line, err = store.RemoveLaterCommandLine(filepath.Join(sys, "cmd.exe"), c.p.Install)
		}
		if err == nil {
			cmd := exec.Command(filepath.Join(sys, "cmd.exe"))
			cmd.Dir = sys // not inside the folder it removes
			// A console that never shows, which the ping it starts shares (store.RemoveLaterFlags).
			cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: line, HideWindow: true, CreationFlags: store.RemoveLaterFlags}
			err = cmd.Start()
			if err == nil {
				cmd.Process.Release()
				lines = append(lines, ui.RemovedLater)
			}
		}
		if err != nil {
			left = append(left, c.p.Install+": "+err.Error())
		}
	}
	if !store.IsInstalled(c.p, exe) && exe != "" {
		left = append(left, "the program itself, "+exe+": delete it")
	}
	return lines, left
}

// isTerminal: the Windows client always asks in its own windows.
func isTerminal() bool { return false }

// noTrayText says why no tray icon shows.
const noTrayText = "Windows did not show the Sleutel icon in the tray, so the client is only visible while it acts."

// noWindowsText says why every question is a No.
const noWindowsText = "This computer has no window the client can draw and no terminal it runs in, so every question is answered No. Start the client in a terminal, or on a desktop with an X server."

// osNotes are the Terms page's lines of this system.
func (c *core) osNotes() []string {
	exe, _ := os.Executable()
	if c.a.State().Terms.Settings.StartAtSignIn && !store.IsInstalled(c.p, exe) {
		return []string{ui.NotInstalledNote}
	}
	return nil
}

// stopKeyName is the stop key as this system's keyboards name it.
const stopKeyName = "Ctrl+Alt+Shift+Esc"

// grants are the system's own grants the Terms page offers to have asked: this system has none the client asks for.
func (c *core) grants() (func() []localui.GrantView, func(context.Context, string) (string, error)) {
	return nil, nil
}

// osWire hands the runner what only some systems' runners tell; Windows has nothing more.
func (c *core) osWire() {}

// menuName is the menu the client's icon opens on this system, where Stop and Resume are.
const menuName = agent.TrayMenu
