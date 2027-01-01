// Which OS's kind of disk a folder is on (files-deny.json, os, and DenyOn): a file system of Windows seen from Linux or
// macOS (NTFS, FAT, exFAT, a share of Windows' kind, WSL's drives of Windows), or of macOS seen from Linux (HFS+), is
// read by that OS, which runs what is on it when it starts or opens it, so the rules of its endings hold there too. Here
// the pure reading of what the system says of a file system; the asking is in disk_kind_*.go, per OS.
package files

import (
	"slices"
	"strconv"
	"strings"
)

// KindOf reads a file system's magic number (Linux's statfs f_type; 0 where there is none), and its type and options as
// the mount table gives them, as the OS whose kind of disk it is: windows, macos, or "" for none of another's kind.
func KindOf(magic int64, fstype, options string) string {
	switch uint32(magic) {
	case 0x5346544e, 0x7366746e, 0x4d44, 0x2011bab0, 0xff534d42, 0xfe534d42, 0x517b: // NTFS (ntfs, ntfs3), FAT, exFAT, CIFS, SMB2, SMB
		return "windows"
	case 0x482b, 0x4244: // HFS+, HFS
		return "macos"
	}
	switch fstype {
	case "fuseblk", "ntfs", "ntfs3", "vfat", "msdos", "exfat", "cifs", "smb3", "smbfs", "drvfs":
		return "windows" // fuseblk: a disk of FUSE, as ntfs-3g and exfat-fuse mount one
	case "9p":
		// WSL 2 mounts the drives of Windows (C: as /mnt/c) over 9p, with aname=drvfs; other 9p mounts are no disk of Windows.
		if slices.ContainsFunc(strings.Split(options, ","), func(o string) bool { return strings.HasPrefix(o, "aname=drvfs") }) {
			return "windows"
		}
	case "hfsplus", "hfs":
		return "macos"
	}
	return ""
}

// MountOf reads Linux's mount table (/proc/self/mountinfo) for the mount a path lies on: the one whose mount point holds
// it most closely, the last of those listed when one is mounted over another. It gives that mount's type and options.
func MountOf(mountinfo, p string) (fstype, options string) {
	best := -1
	for _, line := range strings.Split(mountinfo, "\n") {
		f := strings.Fields(line)
		i := slices.Index(f, "-")
		if len(f) < 5 || i < 5 || i+1 >= len(f) {
			continue
		}
		mp := unescapeMount(f[4])
		if mp != p && !strings.HasPrefix(p, strings.TrimSuffix(mp, "/")+"/") || len(mp) < best {
			continue
		}
		best, fstype, options = len(mp), f[i+1], ""
		if i+3 < len(f) {
			options = f[i+3]
		}
	}
	return fstype, options
}

// unescapeMount reads a mount point as the mount table writes it: a space, a tab, a line break and a backslash as \NNN.
func unescapeMount(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+3 < len(s) {
			if n, err := strconv.ParseUint(s[i+1:i+4], 8, 8); err == nil {
				b.WriteByte(byte(n))
				i += 3
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}
