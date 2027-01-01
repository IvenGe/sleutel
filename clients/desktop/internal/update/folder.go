// Who may change the folder Update writes the new version in. Update writes the new program there under a temporary
// name and renames it into the client's place: whoever else may change that folder could put their own program in its
// place between the write and the rename, and the client would start it at once. So only a folder that no one but this
// user and the system's administrators can change gets Update: root, and on macOS the admin group too, whose members
// can already replace any program in /Applications (root's, admin may write). The user's own private group is no one
// else either: Ubuntu, Debian and Fedora give each user a group of their own, named as they are, and under their
// umask 002 mkdir makes a folder that group may write. Anyone else needs the sticky bit, which keeps them from renaming
// over or removing what this user wrote.
package update

// account is the user the client runs as: their user id and primary group, and how their login name and a group's name
// and members are looked up (writable_unix.go asks the system; the tests give their own).
type account struct {
	uid, gid uint32
	login    func() (string, error)
	group    func(gid uint32) (name string, members []string, err error)
}

// othersMayChange says whether someone other than the user me and the administrators may change what a folder of this
// mode (its permission bits and the sticky bit, as stat gives them), owner and group holds.
func othersMayChange(goos string, mode, owner, group uint32, me account) bool {
	const sticky, groupWrite, otherWrite = 0o1000, 0o020, 0o002
	if owner != me.uid && owner != 0 {
		return true // its owner may change it, and may give it to anyone
	}
	if mode&sticky != 0 {
		return false
	}
	if mode&otherWrite != 0 {
		return true
	}
	return mode&groupWrite != 0 && group != 0 && !(goos == "darwin" && group == 80) && !me.ownGroup(group)
}

// ownGroup says whether the group gid is the user's own private group: their primary group, named as their login name
// is, with no one else in it. A group whose name or members cannot be told is not.
func (me account) ownGroup(gid uint32) bool {
	if gid != me.gid || me.login == nil || me.group == nil {
		return false
	}
	login, err := me.login()
	if err != nil || login == "" {
		return false
	}
	name, members, err := me.group(gid)
	if err != nil || name != login {
		return false
	}
	for _, m := range members {
		if m != login {
			return false
		}
	}
	return true
}
