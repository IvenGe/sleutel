// Package update tells the person when a newer client exists (DESIGN device-control §6.6): once a day it asks the
// server which client version its checkout carries and GitHub's list of releases, and a newer version than this one
// shows "Sleutel client 0.5.0 is available. [Open the release page] [Not now]". It never downloads or installs
// anything: Update, with the signed manifest, comes in a later version. So a server that names any version can at
// most show a notice, with a link to that version's page on GitHub.
package update

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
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

// A Notice of a newer version.
type Notice struct {
	Version string
	Text    string
	Link    string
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

// newestRelease reads GitHub's list: the highest client-vX.Y.Z that is neither a draft nor a pre-release.
func (c *Checker) newestRelease(ctx context.Context) string {
	url := c.ReleasesURL
	if url == "" {
		url = app.ReleasesAPI()
	}
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return ""
	}
	req.Header.Set("accept", "application/vnd.github+json")
	req.Header.Set("user-agent", proto.UserAgent())
	res, err := c.client().Do(req)
	if err != nil {
		return ""
	}
	defer res.Body.Close()
	var list []struct {
		Tag        string `json:"tag_name"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode != 200 || json.Unmarshal(b, &list) != nil {
		return ""
	}
	best := ""
	for _, r := range list {
		v, ok := strings.CutPrefix(r.Tag, "client-v")
		if ok && !r.Draft && !r.Prerelease && semver.MatchString(v) && (best == "" || Newer(v, best)) {
			best = v
		}
	}
	return best
}

// Check asks the server and GitHub, and gives a notice when either names a newer version than this one, unless the
// person chose Not now for it.
func (c *Checker) Check(ctx context.Context) *Notice {
	newest := ""
	if c.ServerBase != "" {
		if v, err := proto.ServerVersion(ctx, c.client(), c.ServerBase); err == nil && semver.MatchString(v.Version) {
			newest = v.Version
		}
	}
	if v := c.newestRelease(ctx); v != "" && (newest == "" || Newer(v, newest)) {
		newest = v
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !Newer(newest, c.Current) || newest == c.dismissed {
		return nil
	}
	return &Notice{Version: newest, Text: "Sleutel client " + newest + " is available.", Link: app.ReleasePage(newest)}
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
