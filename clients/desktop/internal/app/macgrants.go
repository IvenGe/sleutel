// What the Mac client says of macOS's own grants (DESIGN device-control §1.2, §2.7, §6.4): the client never grants
// itself anything and never works round a grant; it reads macOS's checks (CGPreflightScreenCaptureAccess,
// CGPreflightPostEventAccess, AXIsProcessTrustedWithOptions; internal/ui/mac reads them at launch) and says which is
// missing, where in System Settings the person gives it, and that macOS tells a program of a new grant only when it
// starts. Pure: the checks are given.
package app

import (
	"strconv"
	"strings"
)

// MacGrants is what macOS answered about the client's grants, at the client's launch. Read is false where the checks
// could not be asked (a macOS without them, or no window server).
type MacGrants struct {
	Read       bool
	Screen     bool // Screen & System Audio Recording: CGPreflightScreenCaptureAccess
	PostEvents bool // posting the mouse and keyboard's events: CGPreflightPostEventAccess
	Trusted    bool // Accessibility: AXIsProcessTrustedWithOptions, which reading the focused window needs too
	Version    string
}

// The texts (§1.2, §2.7). The restart line follows the checks: macOS gives a program the state of its grants as they
// were when it started.
const (
	AsksItselfText       = "macOS asks you itself, once for each. Sleutel cannot grant these for you. macOS asks again about screen recording every month."
	RestartText          = "After you allow one, quit Sleutel client and open it again: macOS tells a program about a new permission only when it starts."
	ScreenMissingText    = "macOS does not let Sleutel client record the screen. Allow it in System Settings › Privacy & Security › Screen & System Audio Recording, then quit Sleutel client and open it again."
	InputMissingText     = "macOS does not let Sleutel client use the mouse and keyboard. Allow it in System Settings › Privacy & Security › Accessibility, then quit Sleutel client and open it again."
	InputNeedsScreenText = "The mouse and keyboard also need Screen & System Audio Recording: without it macOS hides the names of other programs' windows, and the client must see where its own Terms page is before it clicks or types."
	GrantsUnreadText     = "The Sleutel client cannot ask macOS which permissions it has, so it does not see the screen or use the mouse and keyboard here."
	Pane273Text          = "On macOS 27.3 and later the Accessibility list may be under System & App Protection Override, where macOS may offer Choose Apps or Ask First; Sleutel keeps to what you choose there."
)

// The panes of System Settings the Terms page opens for each grant.
const (
	ScreenPane        = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
	AccessibilityPane = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
)

// ScreenWords is why the client may not see the screen, empty where macOS allows it.
func (g MacGrants) ScreenWords() string {
	switch {
	case !g.Read:
		return GrantsUnreadText
	case !g.Screen:
		return ScreenMissingText
	}
	return ""
}

// InputWords is why the client may not use the mouse and keyboard, empty where macOS allows it: posting events and
// reading the focused window need Accessibility, and finding the client's own Terms page by its title needs Screen
// Recording (§2.8).
func (g MacGrants) InputWords() string {
	if !g.Read {
		return GrantsUnreadText
	}
	var out []string
	if !g.PostEvents || !g.Trusted {
		out = append(out, InputMissingText)
	}
	if !g.Screen {
		out = append(out, InputNeedsScreenText)
	}
	return strings.Join(out, " ")
}

// atLeast says whether a version of macOS (14.6, 27.3.1) is major.minor or later.
func atLeast(v string, major, minor int) bool {
	parts := strings.Split(v, ".")
	ma, err := strconv.Atoi(parts[0])
	if err != nil {
		return false
	}
	mi := 0
	if len(parts) > 1 {
		mi, _ = strconv.Atoi(parts[1])
	}
	return ma > major || (ma == major && mi >= minor)
}

func given(ok bool) string {
	if ok {
		return "allowed."
	}
	return "not allowed yet."
}

// MacGrantLines are the Terms page's lines of macOS's grants: what macOS asks itself, each grant and whether it is
// given, where the Accessibility list may be on 27.3 and later while it is not given, and the restart while one is
// missing.
func MacGrantLines(g MacGrants) []string {
	out := []string{AsksItselfText}
	if !g.Read {
		return append(out, GrantsUnreadText)
	}
	input := g.PostEvents && g.Trusted
	out = append(out,
		"See the screen needs Screen & System Audio Recording (System Settings › Privacy & Security): "+given(g.Screen),
		"Use the mouse and keyboard needs Accessibility (System Settings › Privacy & Security): "+given(input))
	if !input && atLeast(g.Version, 27, 3) {
		out = append(out, Pane273Text)
	}
	if !g.Screen || !input {
		out = append(out, RestartText)
	}
	return out
}
