//go:build linux || darwin

// Update in a folder others can change, on this system's own disk: no Update in the notice, with its sentence, and
// Update itself installs nothing there.
package update

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
)

func TestUpdateIsNotOfferedInAFolderOthersCanChange(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": linuxArchive(t, newProgram)}, nil)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"tag_name":"client-v0.5.0","assets":[{"name":"sleutel-client-linux-amd64.tar.gz"},{"name":"manifest.json"},{"name":"manifest.json.sig"}]}]`)
	}))
	defer srv.Close()
	check := func(in *Installer) *Notice {
		return (&Checker{Current: "0.4.0", ReleasesURL: srv.URL, OS: "linux", Arch: "amd64", Target: &in.Target}).Check(context.Background())
	}
	shared := func(name string, in *Installer, exe string) {
		t.Helper()
		if n := check(in); n == nil || n.Update || n.Why != SharedText {
			t.Errorf("%s: the notice %+v, want no Update and %q", name, n, SharedText)
		}
		if _, err := install(in, "0.5.0"); err == nil || err.Error() != SharedText {
			t.Errorf("%s: Update %v, want %q", name, err, SharedText)
		}
		nothingInstalled(t, exe)
	}
	in, exe := linuxClient(t)
	dir := filepath.Dir(exe)
	os.Chmod(dir, 0o777)
	shared("a folder everyone may write", in, exe)
	os.Chmod(dir, 0o775)
	if os.Getuid() == 0 {
		os.Chown(dir, -1, 65534) // root's own group holds no one else; another group does
		shared("a folder a group of others may write", in, exe)
	} else {
		// A user may give their folder only to a group they are in; their own private group, where the system gives
		// them one, is theirs alone, and any other group but root's (and a Mac's admin group) is others.
		me, tried := thisAccount(), false
		gs, _ := os.Getgroups()
		for _, g := range append([]int{os.Getgid()}, gs...) {
			if g != 0 && !(runtime.GOOS == "darwin" && g == 80) && !me.ownGroup(uint32(g)) && os.Chown(dir, -1, g) == nil {
				shared("a folder a group of others may write", in, exe)
				tried = true
				break
			}
		}
		if !tried {
			t.Log("this user is in no group of others: a folder such a group may write is not tried here")
		}
		if me.ownGroup(uint32(os.Getgid())) && os.Chown(dir, -1, os.Getgid()) == nil {
			if n := check(in); n == nil || !n.Update || n.Why != "" {
				t.Errorf("a folder my own private group may write: %+v", n)
			}
		}
	}
	if os.Getuid() == 0 {
		os.Chmod(dir, 0o755)
		os.Chown(dir, 65534, 65534)
		shared("a folder another user owns", in, exe)
		os.Chown(dir, 0, 0)
	}
	// Everyone may write it, but the sticky bit keeps them from renaming over or removing what this user wrote.
	os.Chmod(dir, 0o777|os.ModeSticky)
	if n := check(in); n == nil || !n.Update || n.Why != "" {
		t.Errorf("a folder with the sticky bit: %+v", n)
	}
	if _, err := install(in, "0.5.0"); err != nil {
		t.Errorf("a folder with the sticky bit: %v", err)
	}
	os.Chmod(dir, 0o700)
}

// The members of a group, as the system's files tell them: those /etc/group names in it, and those /etc/passwd gives it
// as their primary group. A group /etc/group does not hold has members this cannot tell.
func TestAGroupsMembersAreThoseTheGroupFileNamesAndThoseWhosePrimaryGroupItIs(t *testing.T) {
	dir := t.TempDir()
	groups, users := filepath.Join(dir, "group"), filepath.Join(dir, "passwd")
	os.WriteFile(groups, []byte("root:x:0:\nadm:x:4:syslog,me\nme:x:1000:\nteam:x:1001:me, other\nlodged:x:1002:\n"), 0o644)
	os.WriteFile(users, []byte("root:x:0:0:root:/root:/bin/sh\nme:x:1000:1000:,,,:/home/me:/bin/sh\n"+
		"other:x:1001:1001::/home/other:/bin/sh\nguest:x:1003:1002::/home/guest:/bin/sh\nhost:x:1004:1002::/home/host:/bin/sh\n"), 0o644)
	for gid, want := range map[uint32][]string{
		0:    {"root"},
		4:    {"syslog", "me"},
		1000: {"me"},
		1001: {"me", "other", "other"},
		1002: {"guest", "host"},
	} {
		if got, err := groupMembers(groups, users, gid); err != nil || !slices.Equal(got, want) {
			t.Errorf("group %d: %v (%v), want %v", gid, got, err, want)
		}
	}
	if got, err := groupMembers(groups, users, 1005); err == nil {
		t.Errorf("a group the group file does not hold: %v", got)
	}
	if _, err := groupMembers(filepath.Join(dir, "none"), users, 1000); err == nil {
		t.Error("no group file: the members are not known")
	}
	if _, err := groupMembers(groups, filepath.Join(dir, "none"), 1000); err == nil {
		t.Error("no passwd file: the members are not known")
	}
}
