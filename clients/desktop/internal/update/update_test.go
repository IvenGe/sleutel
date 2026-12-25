package update

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type fakes struct {
	mu       sync.Mutex
	requests []string
	server   string
	releases string
}

func start(t *testing.T, server, releases string) (*fakes, *Checker) {
	f := &fakes{server: server, releases: releases}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.requests = append(f.requests, r.Method+" "+r.URL.Path)
		f.mu.Unlock()
		switch r.URL.Path {
		case "/api/client/version":
			io.WriteString(w, `{"version":"`+f.server+`","now":1766650000000}`)
		case "/repos/ivenge/sleutel/releases":
			io.WriteString(w, f.releases)
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	return f, &Checker{Current: "0.4.0", ServerBase: srv.URL, ReleasesURL: srv.URL + "/repos/ivenge/sleutel/releases?per_page=30"}
}

const list = `[{"tag_name":"client-v0.6.0","draft":true,"prerelease":false},{"tag_name":"client-v0.5.1","prerelease":true},
 {"tag_name":"client-v0.5.0","draft":false,"prerelease":false,"html_url":"https://elsewhere.example/x","assets":[{"browser_download_url":"/download/sleutel-client-linux-amd64.tar.gz"}]},
 {"tag_name":"v9.9.9"},{"tag_name":"client-v0.4.0"}]`

func TestANewerVersionShowsTheNotice(t *testing.T) {
	_, c := start(t, "0.4.0", list)
	n := c.Check(context.Background())
	if n == nil || n.Version != "0.5.0" || n.Text != "Sleutel client 0.5.0 is available." || n.Link != "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0" {
		t.Fatalf("the newest published release, not a draft or a pre-release, linked to its page: %+v", n)
	}
	if OpenText != "Open the release page" || NotNowText != "Not now" {
		t.Error("the buttons")
	}
	c.NotNow(n.Version)
	if c.Check(context.Background()) != nil {
		t.Error("Not now hides that version")
	}
}

func TestAnEqualOrOlderVersionShowsNone(t *testing.T) {
	for _, v := range []string{"0.4.0", "0.3.9", "none", "", "x.y"} {
		_, c := start(t, v, `[{"tag_name":"client-v0.4.0"},{"tag_name":"client-v0.3.0"}]`)
		if n := c.Check(context.Background()); n != nil {
			t.Errorf("%q: %+v", v, n)
		}
	}
	if !Newer("0.10.0", "0.9.9") || Newer("0.4.0", "0.4.0") || Newer("1.0", "0.1.0") || Newer("0.5.0", "x") {
		t.Error("versions are compared as numbers, and only x.y.z counts")
	}
}

// What the server says is only a notice: the client downloads nothing, whatever the server or the list names.
func TestTheServersWordAloneDownloadsNothing(t *testing.T) {
	f, c := start(t, "9.9.9", "not json")
	n := c.Check(context.Background())
	if n == nil || n.Version != "9.9.9" || n.Link != "https://github.com/ivenge/sleutel/releases/tag/client-v9.9.9" {
		t.Fatalf("the server's word shows a notice with the release page of that version, on GitHub: %+v", n)
	}
	f.releases = list
	c.Check(context.Background())
	for _, r := range f.requests {
		if r != "GET /api/client/version" && r != "GET /repos/ivenge/sleutel/releases" {
			t.Errorf("a request that is no question: %s", r)
		}
	}
}

func TestOnceADay(t *testing.T) {
	c := &Checker{}
	t0 := time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC)
	if !c.Due(t0) {
		t.Error("the first time")
	}
	c.Checked(t0)
	if c.Due(t0.Add(23*time.Hour)) || !c.Due(t0.Add(24*time.Hour)) {
		t.Error("once a day")
	}
}
