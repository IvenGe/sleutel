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
	}
	shared("a folder a group of others may write", in, exe)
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
