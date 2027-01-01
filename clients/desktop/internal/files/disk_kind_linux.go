// Which OS's kind of disk a folder of Linux is on: its file system's magic number, and for a disk of FUSE or of 9p the
// type and options the mount table gives it (ntfs-3g mounts as fuseblk, WSL's drives of Windows as 9p with drvfs).
package files

import (
	"os"

	"golang.org/x/sys/unix"
)

// DiskOS is which OS's kind of disk a folder is on, when it is not this computer's own: windows, macos, or "".
func DiskOS(p string) string {
	var st unix.Statfs_t
	if unix.Statfs(p, &st) != nil {
		return ""
	}
	if k := KindOf(int64(st.Type), "", ""); k != "" {
		return k
	}
	b, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return ""
	}
	fstype, options := MountOf(string(b), p)
	return KindOf(0, fstype, options)
}
