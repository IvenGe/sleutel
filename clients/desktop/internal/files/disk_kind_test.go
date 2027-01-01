// How the client reads what its system says of a file system as the OS whose kind of disk it is (disk_kind.go): the
// magic numbers of Linux's statfs, the types and options of the mount table, and which mount a path lies on.
package files

import (
	"strings"
	"testing"
)

func TestAFileSystemIsReadAsTheOSWhoseDiskItIs(t *testing.T) {
	for _, c := range []struct {
		magic           int64
		fstype, options string
		want            string
	}{
		{0x5346544e, "", "", "windows"},          // ntfs
		{0x7366746e, "", "", "windows"},          // ntfs3
		{0x4d44, "", "", "windows"},              // vfat
		{0x2011bab0, "", "", "windows"},          // exfat
		{-0xacb2be, "", "", "windows"},           // cifs, as a signed f_type on some computers
		{0xfe534d42, "", "", "windows"},          // smb2
		{0x482b, "", "", "macos"},                // hfsplus
		{0xef53, "", "", ""},                     // ext4
		{0x65735546, "fuseblk", "rw", "windows"}, // ntfs-3g
		{0x65735546, "fuse.sshfs", "rw", ""},
		{0x01021997, "9p", "rw,aname=drvfs;path=C:\\;uid=1000", "windows"}, // WSL 2's /mnt/c
		{0x01021997, "9p", "rw,trans=virtio", ""},
		{0, "drvfs", "rw", "windows"}, // WSL 1
		{0, "msdos", "", "windows"},   // as macOS names FAT
		{0, "smbfs", "", "windows"},
		{0, "apfs", "", ""},
	} {
		if got := KindOf(c.magic, c.fstype, c.options); got != c.want {
			t.Errorf("%#x %q %q: %q, want %q", c.magic, c.fstype, c.options, got, c.want)
		}
	}
}

func TestTheMountOfAPathIsTheOneThatHoldsItMostClosely(t *testing.T) {
	table := `22 1 0:21 / / rw,relatime shared:1 - ext4 /dev/sda2 rw
30 22 0:26 / /mnt/c rw,noatime - 9p C:\134 rw,aname=drvfs;path=C:\;uid=1000
31 22 8:17 / /media/someone/My\040Disk rw - fuseblk /dev/sdb1 rw,user_id=0
32 22 8:18 / /mnt/cd rw - ext4 /dev/sdc1 rw
33 30 0:27 / /mnt/c rw - ext4 /dev/sdd1 rw`
	for p, want := range map[string]string{
		"/home/someone/Documents":         "ext4",
		"/mnt/c/Users/someone":            "ext4", // mounted over /mnt/c: the last one counts
		"/mnt/cd/x":                       "ext4",
		"/media/someone/My Disk/Projects": "fuseblk",
		"/media/someone/My":               "ext4",
	} {
		if got, _ := MountOf(table, p); got != want {
			t.Errorf("%s: %q, want %q", p, got, want)
		}
	}
	if _, o := MountOf(table[:strings.Index(table, "31 ")], "/mnt/c/x"); o != `rw,aname=drvfs;path=C:\;uid=1000` {
		t.Errorf("options %q", o)
	}
}
