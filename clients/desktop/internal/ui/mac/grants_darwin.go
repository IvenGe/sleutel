//go:build darwin

// macOS's own grants as the Mac client reads them (DESIGN device-control §2.7, §6.4): it asks macOS's checks
// (CGPreflightScreenCaptureAccess, CGPreflightPostEventAccess, AXIsProcessTrustedWithOptions without a prompt) and
// says which is missing (internal/app); from the Terms page, and only from there, it asks macOS to show its own
// question once (CGRequestScreenCaptureAccess, CGRequestPostEventAccess, AXIsProcessTrustedWithOptions with the prompt)
// and opens the pane of System Settings. macOS asks the person; the client never grants itself anything.
package mac

import (
	"errors"
	"sync"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"

	"sleutel/client/internal/app"
	"sleutel/client/internal/macos"
)

var (
	grantsOnce sync.Once
	grantsErr  error

	cgPreflightScreenCaptureAccess func() bool
	cgRequestScreenCaptureAccess   func() bool
	cgPreflightPostEventAccess     func() bool
	cgRequestPostEventAccess       func() bool
	axIsProcessTrustedWithOptions  func(options macos.Ref) uint8
	axTrustedCheckOptionPrompt     macos.Ref
)

func loadGrants() error {
	grantsOnce.Do(func() {
		if grantsErr = macos.Load(); grantsErr != nil {
			return
		}
		cg, err := macos.Framework("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
		if err != nil {
			grantsErr = err
			return
		}
		ax, err := macos.Framework("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
		if err != nil {
			grantsErr = err
			return
		}
		for _, f := range []struct {
			lib  uintptr
			name string
			fn   any
		}{
			{cg, "CGPreflightScreenCaptureAccess", &cgPreflightScreenCaptureAccess}, {cg, "CGRequestScreenCaptureAccess", &cgRequestScreenCaptureAccess},
			{cg, "CGPreflightPostEventAccess", &cgPreflightPostEventAccess}, {cg, "CGRequestPostEventAccess", &cgRequestPostEventAccess},
			{ax, "AXIsProcessTrustedWithOptions", &axIsProcessTrustedWithOptions},
		} {
			if macos.Symbol(f.lib, f.name) == 0 {
				grantsErr = errors.New(f.name + " is not in this macOS")
				return
			}
			purego.RegisterLibFunc(f.fn, f.lib, f.name)
		}
		axTrustedCheckOptionPrompt, grantsErr = macos.Constant(ax, "kAXTrustedCheckOptionPrompt")
	})
	return grantsErr
}

// Grants are macOS's answers now about the client's grants; Read false where the checks cannot be asked.
func Grants() app.MacGrants {
	v, _ := unix.Sysctl("kern.osproductversion")
	if loadGrants() != nil {
		return app.MacGrants{Version: v}
	}
	return app.MacGrants{Read: true, Version: v, Screen: cgPreflightScreenCaptureAccess(),
		PostEvents: cgPreflightPostEventAccess(), Trusted: axIsProcessTrustedWithOptions(0) != 0}
}

// ScreenPermitted is what macOS does not let the client do with the screen, empty where it lets.
func ScreenPermitted() string { return Grants().ScreenWords() }

// InputPermitted is what macOS does not let the client do with the mouse and keyboard, empty where it lets.
func InputPermitted() string { return Grants().InputWords() }

// AskScreen asks macOS to show its own question about recording the screen; macOS shows it at most once a program.
func AskScreen() {
	if loadGrants() == nil {
		cgRequestScreenCaptureAccess()
	}
}

// AskInput asks macOS to show its own questions about posting events and Accessibility.
func AskInput() {
	if loadGrants() != nil {
		return
	}
	cgRequestPostEventAccess()
	opts := macos.Dict(map[macos.Ref]macos.Ref{axTrustedCheckOptionPrompt: macos.Bool(true)})
	defer macos.Release(opts)
	axIsProcessTrustedWithOptions(opts)
}
