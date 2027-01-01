// Which OS's kind of disk a folder of macOS is on: the type of its file system as statfs names it (msdos, exfat, ntfs and
// smbfs are disks and shares of Windows' kind).
package files

import "golang.org/x/sys/unix"

// DiskOS is which OS's kind of disk a folder is on, when it is not this computer's own: windows, or "".
func DiskOS(p string) string {
	var st unix.Statfs_t
	if unix.Statfs(p, &st) != nil {
		return ""
	}
	if k := KindOf(0, unix.ByteSliceToString(st.Fstypename[:]), ""); k == "windows" {
		return k
	}
	return ""
}
