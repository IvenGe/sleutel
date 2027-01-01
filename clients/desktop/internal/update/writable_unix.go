//go:build linux || darwin

// Whether Update may put a new version in the client's folder, asked of the system without writing anything there:
// the client must be able to write it (access(2) with W_OK; a client a package manager put in /usr/bin cannot), and no
// one but this user and the administrators may change it (folder.go).
package update

import (
	"os"
	"runtime"

	"golang.org/x/sys/unix"
)

func folderWhy(dir string) error {
	var st unix.Stat_t
	if unix.Access(dir, unix.W_OK) != nil || unix.Stat(dir, &st) != nil {
		return ErrPackaged
	}
	if othersMayChange(runtime.GOOS, uint32(st.Mode), st.Uid, st.Gid, uint32(os.Getuid())) {
		return ErrShared
	}
	return nil
}
