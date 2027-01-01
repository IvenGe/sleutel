//go:build linux || darwin

// Whether Update may put a new version in the client's folder, asked of the system without writing anything there:
// the client must be able to write it (access(2) with W_OK; a client a package manager put in /usr/bin cannot), and no
// one but this user and the administrators may change it (folder.go).
package update

import (
	"fmt"
	"os"
	"os/user"
	"runtime"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

func folderWhy(dir string) error {
	var st unix.Stat_t
	if unix.Access(dir, unix.W_OK) != nil || unix.Stat(dir, &st) != nil {
		return ErrPackaged
	}
	if othersMayChange(runtime.GOOS, uint32(st.Mode), st.Uid, st.Gid, thisAccount()) {
		return ErrShared
	}
	return nil
}

// thisAccount is the user the client runs as, as the system tells it: the login name of its user id and a group's name
// (os/user; not $USER, which the environment sets), and the group's members, from /etc/group and /etc/passwd.
func thisAccount() account {
	return account{
		uid: uint32(os.Getuid()),
		gid: uint32(os.Getgid()),
		login: func() (string, error) {
			u, err := user.LookupId(strconv.Itoa(os.Getuid()))
			if err != nil {
				return "", err
			}
			return u.Username, nil
		},
		group: func(gid uint32) (string, []string, error) {
			g, err := user.LookupGroupId(strconv.FormatUint(uint64(gid), 10))
			if err != nil {
				return "", nil, err
			}
			members, err := groupMembers("/etc/group", "/etc/passwd", gid)
			return g.Name, members, err
		},
	}
}

// groupMembers lists the users in the group gid: those the group file names in it, and those the passwd file gives it
// as their primary group. A group the group file does not hold (one of a directory service) has members this cannot
// tell: an error.
func groupMembers(groupFile, passwdFile string, gid uint32) ([]string, error) {
	id := strconv.FormatUint(uint64(gid), 10)
	groups, err := os.ReadFile(groupFile)
	if err != nil {
		return nil, err
	}
	users, err := os.ReadFile(passwdFile)
	if err != nil {
		return nil, err
	}
	var members []string
	held := false
	for _, l := range strings.Split(string(groups), "\n") {
		if f := strings.Split(strings.TrimSpace(l), ":"); len(f) == 4 && f[2] == id { // name:password:gid:members
			held = true
			for _, m := range strings.Split(f[3], ",") {
				if m = strings.TrimSpace(m); m != "" {
					members = append(members, m)
				}
			}
		}
	}
	if !held {
		return nil, fmt.Errorf("%s does not hold the group %s", groupFile, id)
	}
	for _, l := range strings.Split(string(users), "\n") {
		if f := strings.Split(strings.TrimSpace(l), ":"); len(f) == 7 && f[3] == id { // name:password:uid:gid:gecos:home:shell
			members = append(members, f[0])
		}
	}
	return members, nil
}
