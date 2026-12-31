// Command sleutel-client on Windows 10 and 11 (DESIGN device-control §1.2, §6.3). This build has the start check (it
// refuses an elevated token, or one it cannot read, with the design's text), keeps to one run per user (a named
// mutex), and sets per-monitor-v2 DPI awareness so that coordinates are physical pixels. The client's own windows, the
// tray and the poll loop come with the next steps of P7; until then it says so and ends, and pairs nothing.
package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/store"
	"sleutel/client/internal/winsec"
)

// mayRunElevated is set by the test hook of a test build only: GitHub's Windows runner runs elevated (§6.6).
var mayRunElevated func() bool

// NotYetText says what this build of the Windows client does not do yet.
const NotYetText = "This build of Sleutel client for Windows does not run for Sleutel yet: its own windows come with the next build. It ends now."

var (
	user32                        = windows.NewLazySystemDLL("user32.dll")
	setProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
	dpiAwarenessPerMonitorV2      = ^uintptr(4 - 1) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, (HANDLE)-4
)

// setDPIAware makes the coordinates of this process physical pixels on every monitor. A manifest would do it before
// the first window; the client has none yet, and no window comes before this call.
func setDPIAware() {
	if setProcessDpiAwarenessContext.Find() == nil {
		setProcessDpiAwarenessContext.Call(dpiAwarenessPerMonitorV2)
	}
}

func main() {
	if !winsec.MayStart(winsec.ReadToken()) && (mayRunElevated == nil || !mayRunElevated()) {
		fmt.Fprintln(os.Stderr, agent.RootText)
		os.Exit(1)
	}
	setDPIAware()
	cmd := "run"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "version", "--version":
		fmt.Printf("sleutel-client %s (%s/%s)\n", app.Version, runtime.GOOS, runtime.GOARCH)
		return
	case "help", "--help", "-h":
		fmt.Println("Usage: sleutel-client [run | version]")
		return
	case "run":
	default:
		fmt.Fprintln(os.Stderr, "Usage: sleutel-client [run | version]")
		os.Exit(2)
	}
	lock, err := store.Lock(store.Default())
	if errors.Is(err, store.ErrRunning) {
		fmt.Println("Sleutel client is already running.")
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
	}
	defer lock.Close()
	title, lines := agent.FirstRun()
	fmt.Fprintln(os.Stderr, title)
	for _, l := range lines {
		fmt.Fprintln(os.Stderr, l)
	}
	fmt.Fprintln(os.Stderr, NotYetText)
}
