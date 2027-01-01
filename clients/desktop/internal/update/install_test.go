// Update end to end against a release server of the test's own that plays GitHub (decision 7): an HTTPS server that
// answers for github.com and its download hosts, reached only through the test's release (key and transport), with a
// release key made for the test. A newer signed version installs; every other case installs nothing and leaves the
// running file as it was.
package update

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// A fake release on the test's GitHub.
type fakeGitHub struct {
	t        *testing.T
	srv      *httptest.Server
	priv     ed25519.PrivateKey
	pub      string
	mu       sync.Mutex
	files    map[string][]byte // by path on the download host
	redirect func(path string) string
	seen     []*http.Request
}

func newFakeGitHub(t *testing.T) *fakeGitHub {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	g := &fakeGitHub{t: t, priv: priv, pub: base64.StdEncoding.EncodeToString(pub), files: map[string][]byte{}}
	g.srv = httptest.NewTLSServer(http.HandlerFunc(g.serve))
	t.Cleanup(g.srv.Close)
	// Every host is dialled at the test's server, which shows its own certificate for example.com: the client keeps the
	// real hosts in its addresses, and so checks them.
	tr := g.srv.Client().Transport.(*http.Transport).Clone()
	addr := g.srv.Listener.Addr().String()
	tr.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	tr.TLSClientConfig.ServerName = "example.com"
	was := testRelease
	testRelease = &testSetup{Key: g.pub, Transport: tr}
	t.Cleanup(func() { testRelease = was })
	return g
}

func (g *fakeGitHub) serve(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	g.seen = append(g.seen, r.Clone(context.Background()))
	redirect := g.redirect
	g.mu.Unlock()
	switch r.Host {
	case "github.com":
		if !strings.HasPrefix(r.URL.Path, "/ivenge/sleutel/releases/download/") {
			w.WriteHeader(404)
			return
		}
		to := "https://release-assets.githubusercontent.com/assets" + r.URL.Path
		if redirect != nil {
			to = redirect(r.URL.Path)
		}
		http.Redirect(w, r, to, http.StatusFound)
	case "release-assets.githubusercontent.com", "objects.githubusercontent.com":
		g.mu.Lock()
		b, ok := g.files[strings.TrimPrefix(r.URL.Path, "/assets")]
		g.mu.Unlock()
		if !ok {
			w.WriteHeader(404)
			return
		}
		w.Write(b)
	default:
		w.Write([]byte("a host that is not GitHub's"))
	}
}

func (g *fakeGitHub) put(version, name string, b []byte) {
	g.mu.Lock()
	g.files["/ivenge/sleutel/releases/download/client-v"+version+"/"+name] = b
	g.mu.Unlock()
}

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

// canonical is a manifest as sleutel-sign manifest writes it: its fields in their order, two spaces, a newline at the end.
func canonical(version string, sums map[string]string) []byte {
	b, _ := json.MarshalIndent(manifest{Version: version, Released: "2027-01-10", Files: sums}, "", "  ")
	return append(b, '\n')
}

// signRaw puts a manifest of exactly these bytes on the test's GitHub, signed with the test's key (or key).
func (g *fakeGitHub) signRaw(version string, m []byte, key ed25519.PrivateKey) {
	g.put(version, "manifest.json", m)
	if key == nil {
		key = g.priv
	}
	g.put(version, "manifest.json.sig", []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(key, m))+"\n"))
}

// release puts the files of a release and its manifest of sleutel-sign's shape, signed with the test's key (or key).
func (g *fakeGitHub) release(version, manifestVersion string, files map[string][]byte, key ed25519.PrivateKey) []byte {
	sums := map[string]string{}
	for n, b := range files {
		sums[n] = sum(b)
		g.put(version, n, b)
	}
	m := canonical(manifestVersion, sums)
	g.signRaw(version, m, key)
	return m
}

func tarGz(t *testing.T, entries map[string][]byte) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	var names []string
	for n := range entries {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		if strings.HasSuffix(n, "/") {
			tw.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeDir, Mode: 0o755})
			continue
		}
		tw.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeReg, Mode: 0o755, Size: int64(len(entries[n]))})
		tw.Write(entries[n])
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

func zipOf(t *testing.T, entries map[string][]byte) []byte {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	var names []string
	for n := range entries {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		h := &zip.FileHeader{Name: n, Method: zip.Deflate}
		switch {
		case strings.HasSuffix(n, "/"):
			h.SetMode(0o755 | os.ModeDir)
		case strings.HasSuffix(n, "/MacOS/sleutel-client") || strings.HasSuffix(n, ".exe"):
			h.SetMode(0o755)
		default:
			h.SetMode(0o644)
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		w.Write(entries[n])
	}
	zw.Close()
	return buf.Bytes()
}

const newProgram = "#!/bin/sh\necho 'Sleutel client 0.5.0'\n"

func linuxArchive(t *testing.T, program string) []byte {
	return tarGz(t, map[string][]byte{"sleutel-client-linux-amd64/": nil, "sleutel-client-linux-amd64/sleutel-client": []byte(program)})
}

// A Linux client in a folder of the test's own.
func linuxClient(t *testing.T) (*Installer, string) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "sleutel-client")
	os.WriteFile(exe, []byte("the program as it runs now"), 0o755)
	tg, ok := TargetOf("linux", exe)
	if !ok {
		t.Fatal("a program on its own is its own target")
	}
	return &Installer{Current: "0.4.0", OS: "linux", Arch: "amd64", Target: tg}, exe
}

func install(in *Installer, version string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r, err := in.Fetch(ctx, version)
	if err != nil {
		return "", err
	}
	return r.Put()
}

// nothingInstalled says the running file is as it was and nothing was left next to it.
func nothingInstalled(t *testing.T, exe string) {
	t.Helper()
	if b, _ := os.ReadFile(exe); string(b) != "the program as it runs now" {
		t.Errorf("the running file changed: %q", b)
	}
	es, _ := os.ReadDir(filepath.Dir(exe))
	if len(es) != 1 {
		var names []string
		for _, e := range es {
			names = append(names, e.Name())
		}
		t.Errorf("something was written next to the client: %v", names)
	}
}

func TestANewerSignedVersionInstallsAndTheNewProgramIsInPlace(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": linuxArchive(t, newProgram), "sleutel-client-linux-arm64.tar.gz": []byte("another")}, nil)
	in, exe := linuxClient(t)
	next, err := install(in, "0.5.0")
	if err != nil {
		t.Fatal(err)
	}
	if next != exe {
		t.Errorf("the program to start again is %q, want %q", next, exe)
	}
	b, _ := os.ReadFile(exe)
	fi, _ := os.Stat(exe)
	if string(b) != newProgram || runtime.GOOS != "windows" && fi.Mode().Perm() != 0o755 {
		t.Errorf("the new program is in place, executable: %q %v", b, fi.Mode())
	}
	if es, _ := os.ReadDir(filepath.Dir(exe)); len(es) != 1 {
		t.Errorf("nothing else is left next to it: %v", es)
	}
	// What the client asked: three files, over HTTPS, without a key, a cookie, the terms or anything of its own.
	for _, r := range g.seen {
		if r.Method != "GET" || r.ContentLength > 0 || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Errorf("a request with more than a question: %s %s %v", r.Method, r.URL, r.Header)
		}
		for k := range r.Header {
			if lk := strings.ToLower(k); strings.Contains(lk, "sleutel") || strings.HasPrefix(lk, "x-") {
				t.Errorf("a header of the client's own: %s", k)
			}
		}
	}
	var paths []string
	for _, r := range g.seen {
		if r.Host == "github.com" {
			paths = append(paths, r.URL.Path)
		}
	}
	want := []string{"/ivenge/sleutel/releases/download/client-v0.5.0/manifest.json", "/ivenge/sleutel/releases/download/client-v0.5.0/manifest.json.sig", "/ivenge/sleutel/releases/download/client-v0.5.0/sleutel-client-linux-amd64.tar.gz"}
	if strings.Join(paths, " ") != strings.Join(want, " ") {
		t.Errorf("asked GitHub for %v, want %v", paths, want)
	}
}

func TestAnEqualOrOlderVersionIsRefusedWithItsText(t *testing.T) {
	g := newFakeGitHub(t)
	archive := linuxArchive(t, newProgram)
	g.release("0.4.0", "0.4.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	g.release("0.3.0", "0.3.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	// An old release's signed manifest under a new tag: signed, but not newer.
	g.release("0.6.0", "0.3.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	for _, v := range []string{"0.4.0", "0.3.0", "0.6.0", "none", "0.5"} {
		in, exe := linuxClient(t)
		_, err := install(in, v)
		if err == nil || err.Error() != NotNewerText {
			t.Errorf("%s: %v, want %q", v, err, NotNewerText)
		}
		nothingInstalled(t, exe)
	}
}

func TestABadSignatureOrAChangedByteOfTheManifestIsRefused(t *testing.T) {
	g := newFakeGitHub(t)
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	archive := linuxArchive(t, newProgram)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, other)
	in, exe := linuxClient(t)
	if _, err := install(in, "0.5.0"); err == nil || err.Error() != NotSignedText {
		t.Errorf("signed by another key: %v", err)
	}
	nothingInstalled(t, exe)

	m := g.release("0.5.1", "0.5.1", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	changed := bytes.Replace(m, []byte(`"released": "2027-01-10"`), []byte(`"released": "2027-01-11"`), 1)
	g.put("0.5.1", "manifest.json", changed)
	if _, err := install(in, "0.5.1"); err == nil || err.Error() != NotSignedText {
		t.Errorf("a changed byte of the manifest: %v", err)
	}
	nothingInstalled(t, exe)

	g.release("0.5.2", "0.5.2", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	g.put("0.5.2", "manifest.json.sig", []byte("not a signature\n"))
	if _, err := install(in, "0.5.2"); err == nil || err.Error() != NotSignedText {
		t.Errorf("a signature that is none: %v", err)
	}
	nothingInstalled(t, exe)
}

// A manifest signed by the release key is installed only in the very form sleutel-sign manifest writes: Go's JSON
// reader takes the last of two keys of one name, a key of another case and any white space, so a manifest that looks
// like the owner's to a person could list another sum that a client would read. Each of these is signed, and refused.
func TestAManifestNotWrittenAsSleutelSignWritesItIsRefused(t *testing.T) {
	g := newFakeGitHub(t)
	good := linuxArchive(t, newProgram)
	evil := linuxArchive(t, "#!/bin/sh\necho 'not the owner build'\n")
	mac := []byte("the Mac zip")
	owners := canonical("0.5.0", map[string]string{"sleutel-client-linux-amd64.tar.gz": sum(good), "sleutel-client-macos.zip": sum(mac)})
	edit := func(old, new string) []byte { return bytes.Replace(owners, []byte(old), []byte(new), 1) }
	macLine := `    "sleutel-client-macos.zip": "` + sum(mac) + `"`
	evilLine := `    "sleutel-client-linux-amd64.tar.gz": "` + sum(evil) + `"`
	for _, c := range []struct {
		name string
		m    []byte
		file []byte // what GitHub serves as this computer's file
	}{
		// A second entry for the Linux file hidden on the Mac line behind a carriage return: a terminal shows one Mac line.
		{"a second entry behind a carriage return", edit(macLine, evilLine+",\r"+macLine), evil},
		{"a key twice", edit(macLine, macLine+",\n"+evilLine), evil},
		{"a files key of another case", edit("\n  }\n}\n", "\n  },\n  \"FILES\": {\"sleutel-client-linux-amd64.tar.gz\": \""+sum(evil)+"\"}\n}\n"), evil},
		// The owner's own sums in another form: the form alone is refused.
		{"a field of its own", edit(`  "released"`, "  \"note\": \"x\",\n  \"released\""), good},
		{"other white space", edit(`"version": "0.5.0"`, `"version":  "0.5.0"`), good},
		{"CR LF line ends", bytes.ReplaceAll(owners, []byte("\n"), []byte("\r\n")), good},
		{"no newline at the end", owners[:len(owners)-1], good},
		{"a key of another case", edit(`"version"`, `"Version"`), good},
		{"the fields in another order", []byte(`{"files": {"sleutel-client-linux-amd64.tar.gz": "` + sum(good) + `", "sleutel-client-macos.zip": "` + sum(mac) + `"}, "released": "2027-01-10", "version": "0.5.0"}` + "\n"), good},
	} {
		g.signRaw("0.5.0", c.m, nil)
		g.put("0.5.0", "sleutel-client-linux-amd64.tar.gz", c.file)
		in, exe := linuxClient(t)
		if _, err := install(in, "0.5.0"); err == nil || err.Error() != NotListedText {
			t.Errorf("%s: %v, want %q", c.name, err, NotListedText)
		}
		nothingInstalled(t, exe)
	}
	// The owner's own manifest, signed, installs the owner's file.
	g.signRaw("0.5.0", owners, nil)
	g.put("0.5.0", "sleutel-client-linux-amd64.tar.gz", good)
	in, exe := linuxClient(t)
	if _, err := install(in, "0.5.0"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(exe); string(b) != newProgram {
		t.Errorf("the owner's manifest installs the owner's file: %q", b)
	}
}

func TestAChangedByteOfTheFileIsRefused(t *testing.T) {
	g := newFakeGitHub(t)
	archive := linuxArchive(t, newProgram)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	changed := append([]byte(nil), archive...)
	changed[len(changed)/2] ^= 1
	g.put("0.5.0", "sleutel-client-linux-amd64.tar.gz", changed)
	in, exe := linuxClient(t)
	if _, err := install(in, "0.5.0"); err == nil || err.Error() != NotListedText {
		t.Errorf("a changed byte of the file: %v", err)
	}
	nothingInstalled(t, exe)
	// Another archive that reads well, in the place of the listed one: its sum alone tells it apart.
	g.release("0.5.1", "0.5.1", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	g.put("0.5.1", "sleutel-client-linux-amd64.tar.gz", linuxArchive(t, "#!/bin/sh\necho 'not the release'\n"))
	if _, err := install(in, "0.5.1"); err == nil || err.Error() != NotListedText {
		t.Errorf("another archive than the listed one: %v", err)
	}
	nothingInstalled(t, exe)
}

func TestANameWithAPathOrAFileTheManifestDoesNotListIsRefused(t *testing.T) {
	g := newFakeGitHub(t)
	archive := linuxArchive(t, newProgram)
	for v, files := range map[string]map[string][]byte{
		"0.5.0": {"../sleutel-client-linux-amd64.tar.gz": archive},
		"0.5.1": {"sub/sleutel-client-linux-amd64.tar.gz": archive},
		"0.5.2": {"sleutel-client-linux-amd64.tar.gz": archive, "..": archive},
		"0.5.3": {"sleutel-client-linux-amd64.tar.gz": archive, `a\b`: archive},
		"0.5.4": {"sleutel-client-linux-arm64.tar.gz": archive},
	} {
		g.release(v, v, files, nil)
		in, exe := linuxClient(t)
		if _, err := install(in, v); err == nil || err.Error() != NotListedText {
			t.Errorf("%s %v: %v", v, files, err)
		}
		nothingInstalled(t, exe)
	}
	// A newer release's signed manifest under this version's tag: signed and newer, but not the version asked for.
	g.release("0.5.9", "0.7.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": archive}, nil)
	{
		in, exe := linuxClient(t)
		if _, err := install(in, "0.5.9"); err == nil || err.Error() != NotListedText {
			t.Errorf("a manifest of another version under the tag: %v", err)
		}
		nothingInstalled(t, exe)
	}
	// In the archive, only the program's own entry is taken, and one whose name leaves its folder is refused.
	g.release("0.6.0", "0.6.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": tarGz(t, map[string][]byte{"../sleutel-client": []byte(newProgram)})}, nil)
	in, exe := linuxClient(t)
	if _, err := install(in, "0.6.0"); err == nil || err.Error() != NotListedText {
		t.Errorf("an archive without the program in its folder: %v", err)
	}
	nothingInstalled(t, exe)
}

func TestARedirectToAnotherHostOrOverHTTPIsNoDownload(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": linuxArchive(t, newProgram)}, nil)
	for _, to := range []string{"https://elsewhere.example/assets", "http://release-assets.githubusercontent.com/assets", "https://release-assets.githubusercontent.com:8443/assets", "https://user@objects.githubusercontent.com/assets"} {
		g.mu.Lock()
		g.redirect = func(p string) string { return to + p }
		g.mu.Unlock()
		in, exe := linuxClient(t)
		if _, err := install(in, "0.5.0"); err == nil || err.Error() != NoDownloadText {
			t.Errorf("a redirect to %s: %v", to, err)
		}
		nothingInstalled(t, exe)
	}
	g.mu.Lock()
	g.redirect = func(p string) string { return "https://objects.githubusercontent.com/assets" + p }
	g.mu.Unlock()
	in, exe := linuxClient(t)
	if _, err := install(in, "0.5.0"); err != nil {
		t.Errorf("objects.githubusercontent.com is one of GitHub's: %v", err)
	}
	if b, _ := os.ReadFile(exe); string(b) != newProgram {
		t.Error("installed from objects.githubusercontent.com")
	}
}

func TestABodyOverItsCapIsNoDownload(t *testing.T) {
	g := newFakeGitHub(t)
	big := linuxArchive(t, newProgram+strings.Repeat("#", 4096))
	wasFile := maxFile
	maxFile = int64(len(big)) - 1
	t.Cleanup(func() { maxFile = wasFile })
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": big}, nil)
	in, exe := linuxClient(t)
	if _, err := install(in, "0.5.0"); err == nil || err.Error() != NoDownloadText {
		t.Errorf("a file over its cap: %v", err)
	}
	nothingInstalled(t, exe)

	m := g.release("0.5.1", "0.5.1", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": linuxArchive(t, newProgram)}, nil)
	g.put("0.5.1", "manifest.json", append(m, bytes.Repeat([]byte(" "), 64<<10)...))
	if _, err := install(in, "0.5.1"); err == nil || err.Error() != NoDownloadText {
		t.Errorf("a manifest over 64 KB: %v", err)
	}
	g.release("0.5.2", "0.5.2", map[string][]byte{"sleutel-client-linux-amd64.tar.gz": linuxArchive(t, newProgram)}, nil)
	g.put("0.5.2", "manifest.json.sig", bytes.Repeat([]byte("A"), 1025))
	if _, err := install(in, "0.5.2"); err == nil || err.Error() != NoDownloadText {
		t.Errorf("a signature over 1 KB: %v", err)
	}
	nothingInstalled(t, exe)
}

// The server's word alone: a version with no release on GitHub shows a notice without Update, and Update of it
// installs nothing. Nor can it hide a real release: GitHub's newer signed release is the notice, with its Update, also
// when the server names a higher version GitHub has no release of.
func TestTheServersWordAloneInstallsNothing(t *testing.T) {
	newFakeGitHub(t)
	in, exe := linuxClient(t)
	if _, err := install(in, "9.9.9"); err == nil || err.Error() != NoDownloadText {
		t.Errorf("a version GitHub has no release of: %v", err)
	}
	nothingInstalled(t, exe)
	list := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/client/version" {
			io.WriteString(w, `{"version":"9.9.9","now":1766650000000}`)
			return
		}
		io.WriteString(w, list)
	}))
	defer srv.Close()
	c := &Checker{Current: "0.4.0", ServerBase: srv.URL, ReleasesURL: srv.URL + "/releases", OS: "linux", Arch: "amd64", Target: &in.Target}
	list = `[{"tag_name":"client-v0.4.0","assets":[{"name":"sleutel-client-linux-amd64.tar.gz"},{"name":"manifest.json"},{"name":"manifest.json.sig"}]}]`
	if n := c.Check(context.Background()); n == nil || n.Version != "9.9.9" || n.Update {
		t.Errorf("the server's word, with nothing newer on GitHub, is a notice without Update: %+v", n)
	}
	list = `[{"tag_name":"client-v0.5.0","assets":[{"name":"sleutel-client-linux-amd64.tar.gz"},{"name":"manifest.json"},{"name":"manifest.json.sig"}]}]`
	n := c.Check(context.Background())
	if n == nil || n.Version != "0.5.0" || !n.Update {
		t.Fatalf("GitHub's newer signed release is the notice, with Update, whatever the server names: %+v", n)
	}
	c.NotNow("0.5.0")
	if n := c.Check(context.Background()); n != nil {
		t.Errorf("after Not now of GitHub's release, the server's word brings no notice back: %+v", n)
	}
}

func TestUpdateIsOfferedOnlyWithAReleaseKeyASignedFileForThisComputerAndAFolderItCanWrite(t *testing.T) {
	g := newFakeGitHub(t)
	in, exe := linuxClient(t)
	list := func(assets ...string) string {
		var as []string
		for _, a := range assets {
			as = append(as, `{"name":"`+a+`"}`)
		}
		return `[{"tag_name":"client-v0.5.0","draft":false,"prerelease":false,"assets":[` + strings.Join(as, ",") + `]}]`
	}
	body := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, body) }))
	defer srv.Close()
	check := func() *Notice {
		c := &Checker{Current: "0.4.0", ReleasesURL: srv.URL, OS: "linux", Arch: "amd64", Target: &in.Target}
		return c.Check(context.Background())
	}
	body = list("sleutel-client-linux-amd64.tar.gz", "manifest.json", "manifest.json.sig")
	if n := check(); n == nil || !n.Update || n.Why != "" {
		t.Errorf("a signed release with this computer's file: %+v", n)
	}
	for _, b := range []string{list("sleutel-client-linux-arm64.tar.gz", "manifest.json", "manifest.json.sig"), list("sleutel-client-linux-amd64.tar.gz", "manifest.json")} {
		body = b
		if n := check(); n == nil || n.Update {
			t.Errorf("no file for this computer, or no signature: %+v", n)
		}
	}
	body = list("sleutel-client-linux-amd64.tar.gz", "manifest.json", "manifest.json.sig")
	testRelease = &testSetup{Transport: testRelease.Transport}
	if n := check(); n == nil || n.Update || n.Why != "" {
		t.Errorf("a client without a release key offers no Update and says nothing more: %+v", n)
	}
	testRelease = &testSetup{Key: g.pub, Transport: testRelease.Transport}
	// A folder the client cannot write: one made read-only, and, for a test that runs as root (who writes any folder),
	// one under a file.
	plain := filepath.Join(t.TempDir(), "a file")
	os.WriteFile(plain, nil, 0o644)
	unwritable := []string{filepath.Join(plain, "bin")}
	if os.Getuid() != 0 && runtime.GOOS != "windows" { // Windows has no read-only folders of this kind
		os.Chmod(filepath.Dir(exe), 0o555)
		t.Cleanup(func() { os.Chmod(filepath.Dir(exe), 0o755) })
		unwritable = append(unwritable, filepath.Dir(exe))
	}
	for _, dir := range unwritable {
		in.Target, _ = TargetOf("linux", filepath.Join(dir, "sleutel-client"))
		if n := check(); n == nil || n.Update || n.Why != PackagedText {
			t.Errorf("%s, a folder the client cannot write: %+v", dir, n)
		}
		if _, err := install(in, "0.5.0"); err == nil || err.Error() != PackagedText {
			t.Errorf("%s: Update in a folder it cannot write: %v", dir, err)
		}
	}
}

// Nothing is installed while the person is asked about a job or a job runs: Update waits, and says so once.
func TestUpdateWaitsWhileAJobIsAskedAboutOrRuns(t *testing.T) {
	var said []string
	busy := 3
	err := WaitIdle(context.Background(), func() bool { busy--; return busy > 0 }, func(s string) { said = append(said, s) }, time.Millisecond)
	if err != nil || len(said) != 1 || said[0] != WaitText {
		t.Errorf("waited and said so once: %v %q", err, said)
	}
	said = nil
	if err := WaitIdle(context.Background(), func() bool { return false }, func(s string) { said = append(said, s) }, time.Millisecond); err != nil || len(said) != 0 {
		t.Errorf("nothing to wait for: %v %q", err, said)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := WaitIdle(ctx, func() bool { return true }, func(string) {}, time.Millisecond); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("a wait that ends: %v", err)
	}
}
