// Who may change the folder Update puts the new version in: only this user and the system's administrators (root, and
// on macOS the admin group, whose members can already replace any program in /Applications). A folder another user
// owns, or one others may write without the sticky bit, gets no Update: such a user could put their own program in the
// new version's place between its write and its rename, and the client would start it at once.
package update

import "testing"

func TestOnlyThisUserAndTheAdministratorsMayChangeTheFolderUpdateWritesIn(t *testing.T) {
	const me, other, staff, admin = 501, 502, 20, 80
	for _, c := range []struct {
		name         string
		goos         string
		mode         uint32
		owner, group uint32
		others       bool
	}{
		{"my own folder", "linux", 0o755, me, staff, false},
		{"my own private folder", "linux", 0o700, me, staff, false},
		{"my own folder that everyone may write", "linux", 0o777, me, staff, true},
		{"my own folder that my group may write", "linux", 0o775, me, staff, true},
		{"my own folder that everyone may write, with the sticky bit", "linux", 0o1777, me, staff, false},
		{"another user's folder", "linux", 0o755, other, staff, true},
		{"another user's folder with the sticky bit", "linux", 0o1777, other, staff, true},
		{"root's folder that root's group may write", "linux", 0o775, 0, 0, false},
		{"root's folder that the admin group may write, on Linux", "linux", 0o775, 0, admin, true},
		{"/Applications: root's, the admin group may write", "darwin", 0o775, 0, admin, false},
		{"root's folder that staff may write, on a Mac", "darwin", 0o775, 0, staff, true},
		{"root's folder that everyone may write", "darwin", 0o777, 0, admin, true},
	} {
		if got := othersMayChange(c.goos, c.mode, c.owner, c.group, me); got != c.others {
			t.Errorf("%s (%o, %d:%d on %s): others may change it %v, want %v", c.name, c.mode, c.owner, c.group, c.goos, got, c.others)
		}
	}
	// Root's own client: a folder of another user is theirs to change.
	if !othersMayChange("linux", 0o755, me, staff, 0) || othersMayChange("linux", 0o755, 0, 0, 0) {
		t.Error("a client root runs takes no folder of another user")
	}
}
