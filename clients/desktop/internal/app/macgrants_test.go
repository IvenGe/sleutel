// The tests of what the Mac client says of macOS's own grants (DESIGN device-control §1.2, §2.7, §6.4): which grant is
// missing for the screen and for the mouse and keyboard, from the checks macOS answers, and the lines of the Terms
// page before and after each grant. Pure: the checks are given.
package app

import (
	"slices"
	"strings"
	"testing"
)

func TestTheMacClientSaysWhichGrantIsMissingForTheScreen(t *testing.T) {
	all := MacGrants{Read: true, Screen: true, PostEvents: true, Trusted: true, Version: "15.4"}
	if w := all.ScreenWords(); w != "" {
		t.Errorf("all allowed: %q", w)
	}
	no := all
	no.Screen = false
	if w := no.ScreenWords(); w != ScreenMissingText {
		t.Errorf("no screen recording: %q", w)
	}
	unread := MacGrants{}
	if w := unread.ScreenWords(); w != GrantsUnreadText {
		t.Errorf("checks not read: %q", w)
	}
	if !strings.Contains(ScreenMissingText, "Screen & System Audio Recording") || !strings.Contains(ScreenMissingText, "quit Sleutel client and open it again") {
		t.Errorf("%q", ScreenMissingText)
	}
}

// The mouse and keyboard need Accessibility (CGEventPost: CGPreflightPostEventAccess, and AXIsProcessTrusted for
// reading which window has the keyboard), and Screen Recording too: without it macOS hides other programs' window
// titles, and the client finds its own Terms page in the browser by its title before it clicks or types (§2.8).
func TestTheMacClientSaysWhichGrantIsMissingForTheMouseAndKeyboard(t *testing.T) {
	all := MacGrants{Read: true, Screen: true, PostEvents: true, Trusted: true, Version: "15.4"}
	for _, c := range []struct {
		name string
		g    func(MacGrants) MacGrants
		want string
	}{
		{"all allowed", func(g MacGrants) MacGrants { return g }, ""},
		{"no posting", func(g MacGrants) MacGrants { g.PostEvents = false; return g }, InputMissingText},
		{"not trusted", func(g MacGrants) MacGrants { g.Trusted = false; return g }, InputMissingText},
		{"neither", func(g MacGrants) MacGrants { g.Trusted, g.PostEvents = false, false; return g }, InputMissingText},
		{"no screen recording", func(g MacGrants) MacGrants { g.Screen = false; return g }, InputNeedsScreenText},
		{"nothing", func(g MacGrants) MacGrants { g.Screen, g.Trusted, g.PostEvents = false, false, false; return g }, InputMissingText + " " + InputNeedsScreenText},
		{"checks not read", func(MacGrants) MacGrants { return MacGrants{} }, GrantsUnreadText},
	} {
		if got := c.g(all).InputWords(); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
	if !strings.Contains(InputMissingText, "Accessibility") || !strings.Contains(InputMissingText, "quit Sleutel client and open it again") {
		t.Errorf("%q", InputMissingText)
	}
}

// The Terms page says what macOS asks itself, and for each grant whether it is given; on macOS 27.3 and later that
// Accessibility may be named otherwise; and, while one is missing, to quit and open the client again after allowing it.
func TestTheTermsPageOfAMacSaysEachGrantBeforeAndAfter(t *testing.T) {
	before := MacGrantLines(MacGrants{Read: true, Version: "14.6"})
	want := []string{
		AsksItselfText,
		"See the screen needs Screen & System Audio Recording (System Settings › Privacy & Security): not allowed yet.",
		"Use the mouse and keyboard needs Accessibility (System Settings › Privacy & Security): not allowed yet.",
		RestartText,
	}
	if !slices.Equal(before, want) {
		t.Fatalf("before:\n%q\nwant\n%q", before, want)
	}
	after := MacGrantLines(MacGrants{Read: true, Screen: true, PostEvents: true, Trusted: true, Version: "15.1"})
	want = []string{
		AsksItselfText,
		"See the screen needs Screen & System Audio Recording (System Settings › Privacy & Security): allowed.",
		"Use the mouse and keyboard needs Accessibility (System Settings › Privacy & Security): allowed.",
	}
	if !slices.Equal(after, want) {
		t.Fatalf("after:\n%q\nwant\n%q", after, want)
	}
	newer := MacGrantLines(MacGrants{Read: true, Screen: true, Version: "27.3"})
	if !slices.Contains(newer, Pane273Text) || !slices.Contains(newer, RestartText) {
		t.Fatalf("27.3: %q", newer)
	}
	if slices.Contains(MacGrantLines(MacGrants{Read: true, Screen: true, PostEvents: true, Trusted: true, Version: "27.2"}), Pane273Text) {
		t.Fatalf("27.2 names the 27.3 pane")
	}
	if got := MacGrantLines(MacGrants{}); !slices.Equal(got, []string{AsksItselfText, GrantsUnreadText}) {
		t.Fatalf("unread: %q", got)
	}
	for _, l := range append(append(before, after...), newer...) {
		if strings.Contains(l, "!") {
			t.Errorf("an exclamation mark: %q", l)
		}
	}
	if AsksItselfText != "macOS asks you itself, once for each. Sleutel cannot grant these for you. macOS asks again about screen recording every month." {
		t.Errorf("%q", AsksItselfText)
	}
}

// The panes of System Settings the Terms page's buttons open, by their addresses.
func TestTheGrantPanesOpenTheirPartOfPrivacyAndSecurity(t *testing.T) {
	if ScreenPane != "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture" ||
		AccessibilityPane != "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" {
		t.Fatalf("%s %s", ScreenPane, AccessibilityPane)
	}
}

// macOS can start an app from the Finder with an argument of its own (-psn_0_12345): the client is started then, as
// when it gets none; every other argument is kept.
func TestTheArgumentMacOSGivesAnAppFromTheFinderIsLeftOut(t *testing.T) {
	for _, c := range []struct{ in, want []string }{
		{nil, nil}, {[]string{"-psn_0_1234567"}, nil}, {[]string{"run"}, []string{"run"}},
		{[]string{"pair", "https://sleutel.example.org/pair#x"}, []string{"pair", "https://sleutel.example.org/pair#x"}},
		{[]string{"-psn_0_99", "run"}, []string{"run"}},
	} {
		if got := MacArgs(c.in); !slices.Equal(got, c.want) {
			t.Errorf("%q: %q, want %q", c.in, got, c.want)
		}
	}
}
