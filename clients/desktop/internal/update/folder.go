// Who may change the folder Update writes the new version in. Update writes the new program there under a temporary
// name and renames it into the client's place: whoever else may change that folder could put their own program in its
// place between the write and the rename, and the client would start it at once. So only a folder that no one but this
// user and the system's administrators can change gets Update: root, and on macOS the admin group too, whose members
// can already replace any program in /Applications (root's, admin may write). Anyone else needs the sticky bit, which
// keeps them from renaming over or removing what this user wrote.
package update

// othersMayChange says whether someone other than the user me and the administrators may change what a folder of this
// mode (its permission bits and the sticky bit, as stat gives them), owner and group holds.
func othersMayChange(goos string, mode, owner, group, me uint32) bool {
	const sticky, groupWrite, otherWrite = 0o1000, 0o020, 0o002
	if owner != me && owner != 0 {
		return true // its owner may change it, and may give it to anyone
	}
	if mode&sticky != 0 {
		return false
	}
	if mode&otherWrite != 0 {
		return true
	}
	return mode&groupWrite != 0 && group != 0 && !(goos == "darwin" && group == 80)
}
