// The Mac client's names and its start check, pure and tested on every system (DESIGN device-control §1.2, §2.7,
// §6.4): the bundle people move to Applications, the program in it, the identifier macOS keys its grants, the
// Keychain's access list and the start at sign-in on, and the refusal to start with root's rights. The macOS calls that
// read these values are in *_darwin.go files elsewhere.
package app

import (
	"path/filepath"
	"slices"
	"strings"
	"unicode"
)

// The bundle (§6.4): Sleutel client.app/Contents/{Info.plist, MacOS/sleutel-client, Resources/}.
const (
	BundleName    = Name + ".app"
	BundleProgram = "sleutel-client"
	// BundleID is the client's permanent identifier, the same as the Linux app id: macOS keys the person's grants, the
	// Keychain items' access list and the start at sign-in on it, so it cannot change later (open question 3).
	BundleID = AppID
	// MacMinimum is the oldest macOS the client is made for (LSMinimumSystemVersion).
	MacMinimum = "14.0"
)

// IDs are a process's user and group ids, as the start check reads them; -1 where one could not be read.
type IDs struct {
	UID, EUID, GID, EGID int
	Groups               []int
}

// MacMayStart says whether the client may start with these ids: never with root's rights, as the effective or the real
// user (sudo, a copy made setuid), nor with root's group as the effective, the real or one of the groups, since every
// command it runs would have them too; and not when the ids could not be read.
func MacMayStart(ids IDs) bool {
	for _, id := range []int{ids.UID, ids.EUID, ids.GID, ids.EGID} {
		if id <= 0 {
			return false
		}
	}
	return !slices.Contains(ids.Groups, 0)
}

// MacText names a Mac for the pairing: macOS and its version as sw_vers says it (kern.osproductversion); macOS alone
// when the version is not plain numbers and dots.
func MacText(productVersion string) string {
	v := strings.TrimSpace(productVersion)
	if v == "" || strings.IndexFunc(v, func(r rune) bool { return r != '.' && !unicode.IsDigit(r) }) >= 0 {
		return "macOS"
	}
	return "macOS " + v
}

// BundleOf gives the app bundle a program runs from: the folder ending in .app whose Contents/MacOS holds it. A program
// run from anywhere else is no bundle (ok false): macOS then starts it at sign-in for nobody, and keys nothing on it.
func BundleOf(exe string) (bundle string, ok bool) {
	if !filepath.IsAbs(exe) {
		return "", false
	}
	macos := filepath.Dir(exe)
	contents := filepath.Dir(macos)
	app := filepath.Dir(contents)
	if filepath.Base(macos) != "MacOS" || filepath.Base(contents) != "Contents" || !strings.HasSuffix(app, ".app") || filepath.Base(app) == ".app" {
		return "", false
	}
	return app, true
}

// MacArgs are the client's arguments without the one macOS may give an app started from the Finder (-psn_…, the
// process serial number of old): started so, the client runs as when it gets none.
func MacArgs(args []string) []string {
	var out []string
	for _, a := range args {
		if !strings.HasPrefix(a, "-psn_") {
			out = append(out, a)
		}
	}
	return out
}
