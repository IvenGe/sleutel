//go:build darwin

// Command sleutel-client on macOS 14 and later (DESIGN device-control §1.2, §6.4), the program of Sleutel client.app:
// the same subcommands as on Linux and Windows (commands.go). It refuses to start with root's rights, as the effective
// or the real user or group, before anything else: every command it runs would have them. Its main goroutine stays on
// the process's first thread, where macOS wants AppKit's windows, the menu-bar item and the frame of the client's own.
package main

import (
	"fmt"
	"os"
	"runtime"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/ui/mac"
)

func init() { runtime.LockOSThread() }

// ids are this process's user and groups, as the start check reads them; groups that cannot be read count as root's.
func ids() app.IDs {
	gs, err := os.Getgroups()
	if err != nil {
		gs = []int{0}
	}
	return app.IDs{UID: os.Getuid(), EUID: os.Geteuid(), GID: os.Getgid(), EGID: os.Getegid(), Groups: gs}
}

func main() {
	if !app.MacMayStart(ids()) {
		fmt.Fprintln(os.Stderr, agent.RootText)
		os.Exit(1)
	}
	args := app.MacArgs(os.Args[1:])
	if len(args) > 0 && args[0] != "run" && args[0] != "pair" {
		shell.Init()
		dispatch(args)
		return
	}
	// The client itself, also when pair starts it: AppKit's event loop on this, the first thread, for its windows, its
	// menu-bar item, its frame and its stop key; the client on a goroutine of its own. The process ends when it does.
	mac.Main(func() {
		shell.Init()
		dispatch(args)
	})
}
