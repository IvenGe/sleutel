// The start decision of the Windows client over given token values (DESIGN device-control §2.7, §6.3): it starts only
// with a token it could read whole that is neither elevated, above medium integrity, nor LocalSystem's.
package winsec

import (
	"errors"
	"testing"
)

func TestTheClientStartsOnlyWithAReadTokenThatIsNotElevated(t *testing.T) {
	unread := errors.New("access denied")
	ok := Token{Integrity: Medium}
	cases := []struct {
		name  string
		tok   Token
		start bool
	}{
		{"a person's own token at medium integrity", ok, true},
		{"a medium-plus token (a UIAccess program)", Token{Integrity: MediumPlus}, true},
		{"a low integrity token (a sandboxed start)", Token{Integrity: Low}, true},
		{"elevated", Token{Elevated: true, Integrity: Medium}, false},
		{"the elevation cannot be read: counted as elevated", Token{ElevationErr: unread, Integrity: Medium}, false},
		{"high integrity without the elevation flag (UAC off)", Token{Integrity: High}, false},
		{"system integrity", Token{Integrity: System}, false},
		{"the integrity level cannot be read", Token{IntegrityErr: unread}, false},
		{"LocalSystem's token", Token{System: true, Integrity: Medium}, false},
		{"the token's user cannot be read", Token{UserErr: unread, Integrity: Medium}, false},
	}
	for _, c := range cases {
		if got := MayStart(c.tok); got != c.start {
			t.Errorf("%s: MayStart = %v, want %v", c.name, got, c.start)
		}
	}
}

func TestTheIntegrityLevelsAreWindowsOwnRIDs(t *testing.T) {
	// SECURITY_MANDATORY_*_RID of winnt.h: the levels are compared as Windows writes them in a token's label.
	for name, v := range map[string]uint32{"low": Low, "medium": Medium, "medium plus": MediumPlus, "high": High, "system": System} {
		want := map[string]uint32{"low": 0x1000, "medium": 0x2000, "medium plus": 0x2100, "high": 0x3000, "system": 0x4000}[name]
		if v != want {
			t.Errorf("%s = %#x, want %#x", name, v, want)
		}
	}
}
