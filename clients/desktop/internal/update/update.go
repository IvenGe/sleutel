// Package update tells the person when a newer client exists (DESIGN device-control §6.6): once a day it asks
// GitHub's list of releases and the server which client version its checkout carries, and a newer version than this one
// shows "Sleutel client 0.5.0 is available. [Update] [Open the release page] [Not now]". Update (install.go) is
// offered only when the client holds the release key, the release on GitHub names a signed file for this computer and
// the client's folder can be written; it installs nothing the release key did not sign, and never an older version.
// So a server that names any version can at most show a notice, with a link to that version's page on GitHub.
package update

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"sleutel/client/internal/app"
	"sleutel/client/internal/proto"
)

const (
	OpenText   = "Open the release page"
	NotNowText = "Not now"
)

// A Notice of a newer version. Update says whether the notice offers Update; Why, when it does not although the
// release could be installed, says why (a client its package manager installed).
type Notice struct {
	Version string
	Text    string
	Link    string
	Update  bool
	Why     string
}

var semver = regexp.MustCompile(`^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$`)

// Newer says whether version a is newer than b; only x.y.z versions count.
func Newer(a, b string) bool {
	ma, mb := semver.FindStringSubmatch(a), semver.FindStringSubmatch(b)
	if ma == nil || mb == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(ma[i])
		y, _ := strconv.Atoi(mb[i])
		if x != y {
			return x > y
		}
	}
	return false
}

// A Checker asks for the newest version.
type Checker struct {
	Current     string // this client's version
	ServerBase  string // the server the client is paired with
	ReleasesURL string // GitHub's list; empty: the project's
	HTTP        *http.Client
	OS, Arch    string  // this computer's; empty: the running program's
	Target      *Target // what Update replaces; nil: no Update

	mu        sync.Mutex
	dismissed string
	last      time.Time
}

func (c *Checker) client() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 30 * time.Second}
}

// newestRelease reads GitHub's list: the highest client-vX.Y.Z that is neither a draft nor a pre-release, and the names
// of its files.
func (c *Checker) newestRelease(ctx context.Context) (string, []string) {
	url := c.ReleasesURL
	if url == "" {
		url = app.ReleasesAPI()
	}
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return "", nil
	}
	req.Header.Set("accept", "application/vnd.github+json")
	req.Header.Set("user-agent", proto.UserAgent())
	res, err := c.client().Do(req)
	if err != nil {
		return "", nil
	}
	defer res.Body.Close()
	var list []struct {
		Tag        string `json:"tag_name"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
		Assets     []struct {
			Name string `json:"name"`
		} `json:"assets"`
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode != 200 || json.Unmarshal(b, &list) != nil {
		return "", nil
	}
	best, files := "", []string(nil)
	for _, r := range list {
		v, ok := strings.CutPrefix(r.Tag, "client-v")
		if ok && !r.Draft && !r.Prerelease && semver.MatchString(v) && (best == "" || Newer(v, best)) {
			best, files = v, nil
			for _, a := range r.Assets {
				files = append(files, a.Name)
			}
		}
	}
	return best, files
}

// Check asks GitHub and the server, and gives a notice when either names a newer version than this one, unless the
// person chose Not now for it. GitHub's newest release counts when it is newer than this client; the server's word
// counts only when GitHub's list cannot be read or has nothing newer. So a server that names a version GitHub has no
// release of cannot hide a real, signed release (and its Update) behind a notice of its own.
func (c *Checker) Check(ctx context.Context) *Notice {
	newest, files := c.newestRelease(ctx)
	if !Newer(newest, c.Current) && c.ServerBase != "" {
		newest, files = "", nil
		if v, err := proto.ServerVersion(ctx, c.client(), c.ServerBase); err == nil && semver.MatchString(v.Version) {
			newest = v.Version
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !Newer(newest, c.Current) || newest == c.dismissed {
		return nil
	}
	n := &Notice{Version: newest, Text: "Sleutel client " + newest + " is available.", Link: app.ReleasePage(newest)}
	c.offer(n, files)
	return n
}

// offer adds Update to a notice when the client holds the release key, GitHub's release of that version names this
// computer's file with its signed manifest, and the client may write its folder, which no one else may change. A version only the server names
// has no files on GitHub's list, so its notice has no Update.
func (c *Checker) offer(n *Notice, files []string) {
	goos, goarch := c.OS, c.Arch
	if goos == "" {
		goos, goarch = runtime.GOOS, runtime.GOARCH
	}
	asset := AssetFor(goos, goarch)
	if releaseKey() == "" || c.Target == nil || asset == "" || !slices.Contains(files, asset) || !slices.Contains(files, "manifest.json") || !slices.Contains(files, "manifest.json.sig") {
		return
	}
	if err := FolderWhy(filepath.Dir(c.Target.Replace)); err != nil {
		n.Why = err.Error()
		return
	}
	n.Update = true
}

// NotNow hides the notice of this version.
func (c *Checker) NotNow(version string) {
	c.mu.Lock()
	c.dismissed = version
	c.mu.Unlock()
}

// Due says whether a day has gone by since the last check.
func (c *Checker) Due(now time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.last.IsZero() || now.Sub(c.last) >= 24*time.Hour
}

// Checked notes when the client last checked.
func (c *Checker) Checked(now time.Time) {
	c.mu.Lock()
	c.last = now
	c.mu.Unlock()
}
