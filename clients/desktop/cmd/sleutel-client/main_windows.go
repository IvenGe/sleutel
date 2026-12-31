// Command sleutel-client on Windows 10 and 11 (DESIGN device-control §1.2, §6.3): the same subcommands as on Linux
// (commands.go). It refuses an elevated token, or one it cannot read, with the design's text, before anything else; it
// sets per-monitor-v2 DPI awareness so that every coordinate is a physical pixel (the manifest clients/build.sh links in
// says the same before the first instruction; this call covers a build without it); and it keeps to one run per user
// (a named mutex, in run.go). The release is a program of the Windows desktop, which opens no console window at sign-in:
// a subcommand typed in a terminal writes to that terminal.
package main

import (
	"fmt"
	"os"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/winsec"
)

// mayRunElevated is set by the test hook of a test build only: GitHub's Windows runner runs elevated (§6.6).
var mayRunElevated func() bool

var (
	user32                        = windows.NewLazySystemDLL("user32.dll")
	kernel32                      = windows.NewLazySystemDLL("kernel32.dll")
	setProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
	attachConsole                 = kernel32.NewProc("AttachConsole")
	dpiAwarenessPerMonitorV2      = ^uintptr(4 - 1) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, (HANDLE)-4
)

// setDPIAware makes the coordinates of this process physical pixels on every monitor, where the manifest did not.
func setDPIAware() {
	if setProcessDpiAwarenessContext.Find() == nil {
		setProcessDpiAwarenessContext.Call(dpiAwarenessPerMonitorV2)
	}
}

// toTerminal lets a subcommand typed in a terminal write there: a program of the Windows desktop has no console of its
// own, so it takes its parent's, where there is one and its output is not already sent elsewhere (a pipe, a file).
func toTerminal(args []string) {
	if len(args) == 0 || args[0] == "run" {
		return // the client itself: no terminal, whose closing would end it
	}
	if h, err := windows.GetStdHandle(windows.STD_OUTPUT_HANDLE); err == nil && h != 0 && h != windows.InvalidHandle {
		return
	}
	if r, _, _ := attachConsole.Call(uintptr(0xffffffff)); r == 0 { // ATTACH_PARENT_PROCESS
		return
	}
	if f, err := os.OpenFile("CONOUT$", os.O_WRONLY, 0); err == nil {
		os.Stdout, os.Stderr = f, f
	}
	if f, err := os.OpenFile("CONIN$", os.O_RDONLY, 0); err == nil {
		os.Stdin = f
	}
}

func main() {
	toTerminal(os.Args[1:])
	if !winsec.MayStart(winsec.ReadToken()) && (mayRunElevated == nil || !mayRunElevated()) {
		fmt.Fprintln(os.Stderr, agent.RootText)
		os.Exit(1)
	}
	setDPIAware()
	dispatch(os.Args[1:])
}
