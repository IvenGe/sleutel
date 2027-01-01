// Update, the button of the notice (DESIGN device-control §6.6, P12): it downloads the release's manifest.json, its
// signature and this computer's file from the project's GitHub Releases, and installs the file only when Sleutel's
// release key (compiled into the client) signed the manifest, the manifest names a newer version than this one, the
// file's sum is the one listed, and, where the running client is signed by the OS's means, the new one is signed by
// the same publisher. Nothing is written next to the client before every check has passed. A server can only name a
// version: the address, the key and every check are the client's own, so a server that lies installs nothing.
package update

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"sleutel/client/internal/app"
	"sleutel/client/internal/proto"
)

// The words of Update, the same in every client (clients/protocol/vectors/update.json).
const (
	UpdateText      = "Update"
	NotSignedText   = "This update is not signed by Sleutel's release key, so it was not installed."
	NotNewerText    = "This is not a newer version than the one you have, so it was not installed."
	NotListedText   = "This download does not match the signed list of files, so it was not installed."
	OtherSignerText = "This update is not signed by the same publisher as this client, so it was not installed."
	NoDownloadText  = "The update could not be downloaded. Try again later."
	PackagedText    = "This client was installed by your package manager. Get the new version from the release page."
	SharedText      = "Other people can change the folder this client is in, so it is not updated here. Get the new version from the release page."
	WaitText        = "The update waits until Sleutel is done here: it is asking you something or at work on this computer."
	OldInTheWayText = "Something named sleutel-client.old.exe in this client's folder is in the way and cannot be moved, so nothing was installed."
)

var (
	ErrNotSigned   = errors.New(NotSignedText)
	ErrNotNewer    = errors.New(NotNewerText)
	ErrNotListed   = errors.New(NotListedText)
	ErrOtherSigner = errors.New(OtherSignerText)
	ErrNoDownload  = errors.New(NoDownloadText)
	ErrPackaged    = errors.New(PackagedText)
	ErrShared      = errors.New(SharedText)
	ErrOldInTheWay = errors.New(OldInTheWayText)
)

// The caps of what Update downloads: a manifest, its signature and one file of a release are never larger.
var (
	maxManifest int64 = 64 << 10
	maxSig      int64 = 1 << 10
	maxFile     int64 = 200 << 20
)

// The hosts a download may be at: GitHub itself and the two it sends release files from.
var releaseHosts = map[string]bool{"github.com": true, "objects.githubusercontent.com": true, "release-assets.githubusercontent.com": true}

// rename and remove are the disk's, a variable for the tests that make them fail.
var (
	rename = os.Rename
	remove = os.Remove
)

// testSetup is what only a test, or a build with the tag sleutel_testhooks (testhook.go), sets in testRelease: a
// release key made for the test and the transport to its own release server. A release binary has no code that sets
// it (hook_test.go), and clients/check-release.sh refuses one that holds the test hook's mark.
type testSetup struct {
	Key       string
	Transport http.RoundTripper
}

var testRelease *testSetup

// releaseKey is the public half of the release key the client checks updates with.
func releaseKey() string {
	if t := testRelease; t != nil {
		return t.Key
	}
	return proto.ReleaseKey
}

// AssetFor names the file of a release that a system and architecture installs; "" where the release has none.
func AssetFor(goos, goarch string) string {
	switch {
	case goos == "linux" && (goarch == "amd64" || goarch == "arm64"):
		return "sleutel-client-linux-" + goarch + ".tar.gz"
	case goos == "windows" && (goarch == "amd64" || goarch == "arm64"):
		return "sleutel-client-windows-" + goarch + ".zip"
	case goos == "darwin" && (goarch == "amd64" || goarch == "arm64"):
		return "sleutel-client-macos.zip" // one universal program
	}
	return ""
}

// A Target is what Update replaces on this computer: the running program (Exe) and what is put anew as a whole
// (Replace): the program itself, or on macOS its bundle.
type Target struct {
	OS      string
	Exe     string
	Replace string
}

// TargetOf is the target of the program exe (its real path, links resolved); false on macOS for a program outside its
// bundle, which Update does not replace.
func TargetOf(goos, exe string) (Target, bool) {
	t := Target{OS: goos, Exe: exe, Replace: exe}
	if goos == "darwin" {
		macos := filepath.Dir(exe)
		contents := filepath.Dir(macos)
		bundle := filepath.Dir(contents)
		if filepath.Base(macos) != "MacOS" || filepath.Base(contents) != "Contents" || !strings.HasSuffix(bundle, ".app") {
			return t, false
		}
		t.Replace = bundle
	}
	return t, true
}

// updatePrefix starts the name of everything Update writes next to the client before it takes its place; the next
// start removes what an interrupted update left.
const updatePrefix = ".sleutel-client-update-"

// FolderWhy says why Update may not put a new version in dir, or nil when it may: a client a package manager
// installed (for example into /usr/bin) cannot write its folder (ErrPackaged), and a folder others can change is not
// updated (ErrShared). It writes nothing there that stays (writable_*.go, folder.go).
func FolderWhy(dir string) error { return folderWhy(dir) }

// An Installer updates the client that runs as Current on OS and Arch, at Target.
type Installer struct {
	Current  string
	OS, Arch string
	Target   Target
	// Signature reads the OS's signature of a program or bundle; nil: this system's own (none on Linux).
	Signature func(path string) (Signature, error)
}

// client is the HTTP client of Update: HTTPS to GitHub's hosts only, redirects too, no cookies and nothing of the
// client's own (no key, no terms, no device): only a user agent.
func (in *Installer) client() *http.Client {
	var rt http.RoundTripper = &http.Transport{Proxy: http.ProxyFromEnvironment, TLSHandshakeTimeout: 20 * time.Second, ResponseHeaderTimeout: time.Minute}
	if t := testRelease; t != nil && t.Transport != nil {
		rt = t.Transport
	}
	return &http.Client{Transport: rt, Timeout: 15 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || !allowedURL(req.URL) {
			return ErrNoDownload
		}
		return nil
	}}
}

func allowedURL(u *url.URL) bool {
	return u.Scheme == "https" && u.User == nil && u.Port() == "" && releaseHosts[u.Hostname()]
}

// get downloads one file of the release, at most max bytes.
func (in *Installer) get(ctx context.Context, u string, max int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil || !allowedURL(req.URL) {
		return nil, ErrNoDownload
	}
	req.Header.Set("user-agent", proto.UserAgent())
	req.Header.Set("accept", "application/octet-stream")
	res, err := in.client().Do(req)
	if err != nil {
		return nil, ErrNoDownload
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.ContentLength > max {
		return nil, ErrNoDownload
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err != nil || int64(len(b)) > max {
		return nil, ErrNoDownload
	}
	return b, nil
}

// A manifest of a release, as sleutel-sign writes it.
type manifest struct {
	Version  string            `json:"version"`
	Released string            `json:"released"`
	Files    map[string]string `json:"files"`
}

var (
	dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	sumRe  = regexp.MustCompile(`^[0-9a-f]{64}$`)
	nameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
)

// plainName says whether a name of the manifest is a file's name alone: no folder, no way out of one.
func plainName(n string) bool { return nameRe.MatchString(n) && !strings.Contains(n, "..") }

// verified checks the signature of the manifest's exact bytes with the release key.
func verified(key string, m, sig []byte) bool {
	pub, err := base64.StdEncoding.DecodeString(key)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return false
	}
	s, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(sig)))
	return err == nil && len(s) == ed25519.SignatureSize && ed25519.Verify(ed25519.PublicKey(pub), m, s)
}

// Ready is an update that passed every check, held in memory until Put writes it.
type Ready struct {
	in      *Installer
	Version string
	program []byte     // Linux and Windows
	bundle  []treeFile // macOS
}

// Fetch downloads version and checks it, in this order: the signature of manifest.json against the release key, that
// the manifest is in the very form sleutel-sign writes, that it names that version and that it is newer than this one, that this computer's file is listed by a plain
// name, that its sum is the one listed, and, where the running client is signed by the OS, that the new one is signed
// by the same publisher. It writes nothing next to the client.
func (in *Installer) Fetch(ctx context.Context, version string) (*Ready, error) {
	key, asset := releaseKey(), AssetFor(in.OS, in.Arch)
	if key == "" || asset == "" {
		return nil, ErrNoDownload
	}
	if !Newer(version, in.Current) {
		return nil, ErrNotNewer
	}
	if err := FolderWhy(filepath.Dir(in.Target.Replace)); err != nil {
		return nil, err
	}
	base := app.Repository() + "/releases/download/client-v" + version + "/"
	mb, err := in.get(ctx, base+"manifest.json", maxManifest)
	if err != nil {
		return nil, err
	}
	sig, err := in.get(ctx, base+"manifest.json.sig", maxSig)
	if err != nil {
		return nil, err
	}
	if !verified(key, mb, sig) {
		return nil, ErrNotSigned
	}
	var m manifest
	if json.Unmarshal(mb, &m) != nil || !semver.MatchString(m.Version) || !dateRe.MatchString(m.Released) || len(m.Files) == 0 {
		return nil, ErrNotListed
	}
	// Only the very bytes sleutel-sign manifest writes: Go's JSON reader takes the last of two keys of one name, a key
	// of another case and any white space, so another form could list a sum the owner never read where they signed.
	if canon, err := json.MarshalIndent(m, "", "  "); err != nil || !bytes.Equal(append(canon, '\n'), mb) {
		return nil, ErrNotListed
	}
	if !Newer(m.Version, in.Current) {
		return nil, ErrNotNewer
	}
	if m.Version != version {
		return nil, ErrNotListed
	}
	for n, s := range m.Files {
		if !plainName(n) || !sumRe.MatchString(s) {
			return nil, ErrNotListed
		}
	}
	want, ok := m.Files[asset]
	if !ok {
		return nil, ErrNotListed
	}
	b, err := in.get(ctx, base+asset, maxFile)
	if err != nil {
		return nil, err
	}
	if h := sha256.Sum256(b); hex.EncodeToString(h[:]) != want {
		return nil, ErrNotListed
	}
	r := &Ready{in: in, Version: version}
	switch in.OS {
	case "linux":
		r.program, err = programOfTarGz(b, "sleutel-client-linux-"+in.Arch+"/sleutel-client")
	case "windows":
		r.program, err = programOfZip(b, "sleutel-client.exe")
	case "darwin":
		r.bundle, err = bundleOfZip(b, bundleName)
	default:
		err = ErrNotListed
	}
	if err != nil {
		return nil, ErrNotListed
	}
	if err := r.checkPublisher(); err != nil {
		return nil, err
	}
	return r, nil
}

func (in *Installer) signature(p string) (Signature, error) {
	if in.Signature != nil {
		return in.Signature(p)
	}
	if osSignature != nil {
		return osSignature(p)
	}
	return Signature{}, nil
}

// checkPublisher: where the running client is signed by the OS's means, the new one must be signed by the same
// publisher. It is checked on a copy in a private folder of the system's temporary files, never next to the client.
func (r *Ready) checkPublisher() error {
	if r.in.OS != "windows" && r.in.OS != "darwin" {
		return nil
	}
	running, err := r.in.signature(r.in.Target.Replace)
	if err != nil && !running.Signed {
		running = Signature{Signed: true} // a signature that cannot be read is not taken as none
	}
	if !running.Signed {
		return nil
	}
	dir, err := os.MkdirTemp("", "sleutel-client-check-")
	if err != nil {
		return ErrOtherSigner
	}
	defer os.RemoveAll(dir)
	p := filepath.Join(dir, filepath.Base(r.in.Target.Replace))
	if r.bundle != nil {
		err = writeTree(p, r.bundle)
	} else {
		err = os.WriteFile(p, r.program, 0o755)
	}
	if err != nil {
		return ErrOtherSigner
	}
	next, err := r.in.signature(p)
	return SameSigner(running, next, err)
}

// Put writes the checked update next to the client under a temporary name and puts it in the client's place: on Linux
// with rename(2) over the running program; on Windows, whose running program cannot be written over, by renaming it to
// sleutel-client.old.exe first (the next start deletes that file); on macOS the new bundle takes the old one's place
// as a whole. It gives the program to start now.
func (r *Ready) Put() (string, error) {
	t := r.in.Target
	dir := filepath.Dir(t.Replace)
	switch r.in.OS {
	case "darwin":
		stage, err := os.MkdirTemp(dir, updatePrefix+"*")
		if err != nil {
			return "", err
		}
		defer os.RemoveAll(stage) // after the swap, the old bundle
		fresh := filepath.Join(stage, filepath.Base(t.Replace))
		if err := writeTree(fresh, r.bundle); err != nil {
			return "", err
		}
		if err := swapDirs(fresh, t.Replace); err != nil {
			return "", fmt.Errorf("the new version could not take the old one's place: %w", err)
		}
		return t.Exe, nil
	case "linux", "windows":
		tmp, err := writeTemp(dir, r.program)
		if err != nil {
			return "", err
		}
		if r.in.OS == "linux" {
			if err := rename(tmp, t.Exe); err != nil {
				remove(tmp)
				return "", err
			}
			return t.Exe, nil
		}
		old := filepath.Join(filepath.Dir(t.Exe), OldExe)
		if err := remove(old); err != nil && !errors.Is(err, os.ErrNotExist) {
			// Not an old program that is gone (a folder of that name, say, or an old program still ending): it is moved
			// aside under Update's own prefix, which the next start removes, so that it blocks no update.
			if rename(old, filepath.Join(dir, updatePrefix+"old-"+randomName())) != nil {
				remove(tmp)
				return "", ErrOldInTheWay
			}
		}
		if err := rename(t.Exe, old); err != nil {
			remove(tmp)
			return "", err
		}
		if err := rename(tmp, t.Exe); err != nil {
			rename(old, t.Exe)
			remove(tmp)
			return "", err
		}
		return t.Exe, nil
	}
	return "", errors.New("this system is not updated")
}

// OldExe is the name the running Windows program takes while its update takes its place.
const OldExe = "sleutel-client.old.exe"

// randomName is a name no other file beside the client has.
func randomName() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// writeTemp writes a program in dir under a temporary name, whole and executable.
func writeTemp(dir string, b []byte) (string, error) {
	f, err := os.CreateTemp(dir, updatePrefix+"*")
	if err != nil {
		return "", err
	}
	name := f.Name()
	_, err = f.Write(b)
	if err == nil {
		err = f.Chmod(0o755)
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(name)
		return "", err
	}
	return name, nil
}

// WaitIdle waits while busy says Sleutel asks the person about a job or a job runs, and says so once.
func WaitIdle(ctx context.Context, busy func() bool, say func(string), every time.Duration) error {
	if every <= 0 {
		every = time.Second
	}
	said := false
	for busy() {
		if !said {
			say(WaitText)
			said = true
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(every):
		}
	}
	return nil
}

// RemoveLeftover removes what an update left beside the client: on Windows the old program, which stays in use for
// a moment while it ends (it is tried again every given while, ten times), and anywhere what an update that was
// interrupted wrote under its temporary name.
func RemoveLeftover(t Target, every time.Duration) {
	dir := filepath.Dir(t.Replace)
	if es, err := os.ReadDir(dir); err == nil {
		for _, e := range es {
			if strings.HasPrefix(e.Name(), updatePrefix) {
				os.RemoveAll(filepath.Join(dir, e.Name()))
			}
		}
	}
	if t.OS != "windows" {
		return
	}
	old := filepath.Join(filepath.Dir(t.Exe), OldExe)
	for i := 0; i < 10; i++ {
		if err := remove(old); err == nil || errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(every)
	}
}
