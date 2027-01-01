// Who may change the folder Update puts the new version in: only this user and the system's administrators (root, and
// on macOS the admin group, whose members can already replace any program in /Applications). A folder another user
// owns, or one others may write without the sticky bit, gets no Update: such a user could put their own program in the
// new version's place between its write and its rename, and the client would start it at once. The user's own private
// group, named as they are and with no one else in it, is not others.
package update

import (
	"errors"
	"testing"
)

// The groups of the system these tests pretend to be on: each user has a group of their own (1000 is mine, named as I
// am), staff and team hold others too, and 1003 is named as I am but holds someone else.
func testGroups(gid uint32) (string, []string, error) {
	switch gid {
	case 0:
		return "root", nil, nil
	case 20:
		return "staff", []string{"me", "other"}, nil
	case 80:
		return "admin", []string{"root"}, nil
	case 1000:
		return "me", []string{"me"}, nil
	case 1001:
		return "team", []string{"me", "other"}, nil
	case 1003:
		return "me", []string{"other"}, nil
	}
	return "", nil, errors.New("no such group")
}

func TestOnlyThisUserAndTheAdministratorsMayChangeTheFolderUpdateWritesIn(t *testing.T) {
	const me, other, staff, admin, mine, team, crowded = 501, 502, 20, 80, 1000, 1001, 1003
	login := func() (string, error) { return "me", nil }
	i := account{uid: me, gid: mine, login: login, group: testGroups}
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
		// mkdir under umask 002, the default on Ubuntu, Debian and Fedora, which give each user a group of their own.
		{"my own folder that my own private group may write", "linux", 0o775, me, mine, false},
		{"my own folder that my own private group may write, on a Mac", "darwin", 0o775, me, mine, false},
		{"root's folder that my own private group may write", "linux", 0o775, 0, mine, false},
		{"my own folder that my own private group and everyone may write", "linux", 0o777, me, mine, true},
		{"my own folder that a group of mine others are in may write", "linux", 0o775, me, team, true},
		{"my own folder that a group named as I am, with someone else in it, may write", "linux", 0o775, me, crowded, true},
		{"my own folder that a group the system does not know may write", "linux", 0o775, me, 1004, true},
	} {
		if got := othersMayChange(c.goos, c.mode, c.owner, c.group, i); got != c.others {
			t.Errorf("%s (%o, %d:%d on %s): others may change it %v, want %v", c.name, c.mode, c.owner, c.group, c.goos, got, c.others)
		}
	}
	// My own private group is my primary group, named as I am: a group named as I am that is not my primary group, my
	// primary group when it is named otherwise (staff, on a Mac), or one whose name or mine cannot be looked up, is others.
	unknown := func() (string, error) { return "", errors.New("no such user") }
	for _, c := range []struct {
		name  string
		as    account
		group uint32
	}{
		{"a group named as I am, not my primary group", account{uid: me, gid: team, login: login, group: testGroups}, mine},
		{"my primary group, named staff", account{uid: me, gid: staff, login: login, group: testGroups}, staff},
		{"my login name cannot be looked up", account{uid: me, gid: mine, login: unknown, group: testGroups}, mine},
		{"my login name is empty", account{uid: me, gid: mine, login: func() (string, error) { return "", nil }, group: testGroups}, mine},
		{"the group's name cannot be looked up", account{uid: me, gid: mine, login: login, group: func(uint32) (string, []string, error) { return "", nil, errors.New("no such group") }}, mine},
		{"nothing can be looked up", account{uid: me, gid: mine}, mine},
	} {
		if !othersMayChange("linux", 0o775, me, c.group, c.as) {
			t.Errorf("%s: my own folder that group %d may write is taken for mine alone", c.name, c.group)
		}
	}
	// Root's own client: a folder of another user is theirs to change.
	if !othersMayChange("linux", 0o755, me, staff, account{}) || othersMayChange("linux", 0o755, 0, 0, account{}) {
		t.Error("a client root runs takes no folder of another user")
	}
}
