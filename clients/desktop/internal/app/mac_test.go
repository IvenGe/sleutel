package app

import "testing"

// The Mac client refuses to start with root's rights in any form (DESIGN device-control §1.2, §2.7, §6.4): every command
// it runs would have them. A person's own ids start; root as the effective or the real user, root's group as the
// effective, the real or one of the groups, does not.
func TestTheMacClientStartsOnlyAsAPersonAndNeverWithRootsRights(t *testing.T) {
	person := IDs{UID: 501, EUID: 501, GID: 20, EGID: 20, Groups: []int{20, 12, 61, 79, 80, 81, 98, 701, 33, 100, 204, 250, 395, 398, 399, 400}}
	if !MacMayStart(person) {
		t.Fatal("an administrator of this Mac (group admin, 80) is a person, not root: the client starts")
	}
	for name, ids := range map[string]IDs{
		"sudo":                 {UID: 0, EUID: 0, GID: 0, EGID: 0, Groups: []int{0, 1, 2}},
		"a setuid copy":        {UID: 501, EUID: 0, GID: 20, EGID: 20, Groups: []int{20}},
		"root's real user":     {UID: 0, EUID: 501, GID: 20, EGID: 20, Groups: []int{20}},
		"root's group":         {UID: 501, EUID: 501, GID: 20, EGID: 0, Groups: []int{20}},
		"root's real group":    {UID: 501, EUID: 501, GID: 0, EGID: 20, Groups: []int{20}},
		"wheel among a groups": {UID: 501, EUID: 501, GID: 20, EGID: 20, Groups: []int{20, 0}},
		"ids not read":         {UID: -1, EUID: -1, GID: -1, EGID: -1},
	} {
		if MacMayStart(ids) {
			t.Errorf("%s: the client must refuse to start, with %q", name, "Sleutel client does not run as administrator (or root), …")
		}
	}
}

// The name a Mac gives itself in the pairing (§1.3) is macOS and its version, as sw_vers says it.
func TestAMacIsNamedByItsVersionForThePairing(t *testing.T) {
	for in, want := range map[string]string{"15.2": "macOS 15.2", " 14.7.1\n": "macOS 14.7.1", "27.3": "macOS 27.3", "": "macOS", "15.2\x1b[2J": "macOS"} {
		if got := MacText(in); got != want {
			t.Errorf("MacText(%q) = %q, want %q", in, got, want)
		}
	}
}

// Start at sign-in (SMAppService.mainApp) and the Keychain's access list need the client to run as its app bundle: the
// program in Sleutel client.app/Contents/MacOS. A program run from elsewhere (unzipped by hand, go run) is no bundle.
func TestTheClientKnowsWhetherItRunsAsItsAppBundle(t *testing.T) {
	cases := map[string]string{
		"/Applications/Sleutel client.app/Contents/MacOS/sleutel-client":           "/Applications/Sleutel client.app",
		"/Users/you/Applications/Sleutel client.app/Contents/MacOS/sleutel-client": "/Users/you/Applications/Sleutel client.app",
		"/Users/you/Downloads/sleutel-client":                                      "",
		"/Applications/Sleutel client.app/Contents/Resources/sleutel-client":       "",
		"/Applications/Sleutel client/Contents/MacOS/sleutel-client":               "",
		"Sleutel client.app/Contents/MacOS/sleutel-client":                         "",
		"/Contents/MacOS/sleutel-client":                                           "",
		"/Applications/.app/Contents/MacOS/sleutel-client":                         "",
	}
	for exe, want := range cases {
		got, ok := BundleOf(exe)
		if got != want || ok != (want != "") {
			t.Errorf("BundleOf(%q) = %q, %v; want %q", exe, got, ok, want)
		}
	}
}

// The bundle's names: the folder people move to Applications, the program in it, the identifier macOS keys the
// grants, the Keychain's access list and the start at sign-in on, and the oldest macOS it is built for.
func TestTheBundleIsNamedAsTheDesignSays(t *testing.T) {
	if BundleName != "Sleutel client.app" || BundleProgram != "sleutel-client" || BundleID != AppID || MacMinimum != "14.0" {
		t.Errorf("bundle %q, program %q, id %q, minimum %q", BundleName, BundleProgram, BundleID, MacMinimum)
	}
}
