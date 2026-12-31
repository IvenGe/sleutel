// The names the portal documentation gives requests and sessions, and the systemd scope an older portal reads a
// program's app id from (pure).
package portal

import (
	"errors"
	"strings"
	"testing"
)

func TestRequestsAndSessionsAreNamedFromTheUniqueNameAndTheToken(t *testing.T) {
	if got := RequestPath(":1.42", "sleutel_ab"); got != "/org/freedesktop/portal/desktop/request/1_42/sleutel_ab" {
		t.Error(got)
	}
	if got := SessionPath(":1.42", "sleutel_cd"); got != "/org/freedesktop/portal/desktop/session/1_42/sleutel_cd" {
		t.Error(got)
	}
	a, b := newToken(), newToken()
	if a == b || !strings.HasPrefix(a, "sleutel_") || strings.Trim(a, "abcdefghijklmnopqrstuvwxyz0123456789_") != "" {
		t.Errorf("tokens %q %q: each a valid object path element, used once", a, b)
	}
}

func TestTheAppIDOfAProgramIsReadFromItsScopeAsAnOlderPortalReadsIt(t *testing.T) {
	cases := map[string]string{
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-io.github.ivenge.sleutel-4242.scope":                   "io.github.ivenge.sleutel",
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-io.github.ivenge.sleutel-4242.scope":             "io.github.ivenge.sleutel",
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-io.github.ivenge.sleutel@7.service":                    "io.github.ivenge.sleutel",
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-org.kde.konsole-1234.scope":                            "org.kde.konsole",
		"0::/user.slice/user-1000.slice/session-2.scope":                                                                       "",
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/sleutel-cmd-j-1.scope":                                     "",
		"0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-firefox-1.scope":                                 "",
		"12:pids:/user.slice\n0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-io.github.ivenge.sleutel-9.scope": "io.github.ivenge.sleutel",
		"": "",
	}
	for in, want := range cases {
		if got := AppIDOfCgroup(in); got != want {
			t.Errorf("AppIDOfCgroup(%q) = %q, want %q", in, got, want)
		}
	}
	if u := ScopeUnit("io.github.ivenge.sleutel", 4242); u != "app-io.github.ivenge.sleutel-4242.scope" {
		t.Error(u)
	}
	if got := AppIDOfCgroup("0::/user.slice/app.slice/" + ScopeUnit("io.github.ivenge.sleutel", 7)); got != "io.github.ivenge.sleutel" {
		t.Errorf("the scope the client starts itself in names its app id: %q", got)
	}
}

func TestTheDesktopsAnswersAreToldApartByTheirErrors(t *testing.T) {
	for _, e := range []error{ErrDenied, ErrEnded, ErrSlow, ErrMissing} {
		for _, o := range []error{ErrDenied, ErrEnded, ErrSlow, ErrMissing} {
			if (e == o) != errors.Is(e, o) {
				t.Errorf("%v and %v", e, o)
			}
		}
	}
}
