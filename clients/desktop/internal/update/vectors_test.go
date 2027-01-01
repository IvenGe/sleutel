// The notice's rules against clients/protocol/vectors/update.json, the cases the Android app's tests read as well:
// which version is newer, when a check is due, what the notice names, and which file of a release a system installs.
package update

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type updateVectors struct {
	Newer []struct {
		A, B  string
		Newer bool
	}
	Due []struct {
		Name string
		Last *int64
		Now  int64
		Due  bool
	}
	Notice []struct {
		Name      string
		Current   string
		Server    *string
		Dismissed *string
		Releases  *[]struct {
			Tag        string `json:"tag"`
			Draft      bool   `json:"draft"`
			Prerelease bool   `json:"prerelease"`
		}
		Notice *string
	}
	Assets []struct {
		OS, Arch string
		File     *string
	}
	Words map[string]string
}

func readUpdateVectors(t *testing.T) updateVectors {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "update.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v updateVectors
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Newer) == 0 || len(v.Due) == 0 || len(v.Notice) == 0 || len(v.Assets) == 0 || len(v.Words) == 0 {
		t.Fatal("update.json lacks a part")
	}
	return v
}

func TestEveryNewerCaseOfTheVectors(t *testing.T) {
	for _, c := range readUpdateVectors(t).Newer {
		if got := Newer(c.A, c.B); got != c.Newer {
			t.Errorf("Newer(%q, %q) = %v, want %v", c.A, c.B, got, c.Newer)
		}
	}
}

func TestEveryDueCaseOfTheVectors(t *testing.T) {
	for _, c := range readUpdateVectors(t).Due {
		ch := &Checker{}
		if c.Last != nil {
			ch.Checked(time.UnixMilli(*c.Last))
		}
		if got := ch.Due(time.UnixMilli(c.Now)); got != c.Due {
			t.Errorf("%s: due %v, want %v", c.Name, got, c.Due)
		}
	}
}

// Each notice case against a server and a GitHub list of the test's own: a nil server answers 500, nil releases a
// list that is not JSON.
func TestEveryNoticeCaseOfTheVectors(t *testing.T) {
	for _, c := range readUpdateVectors(t).Notice {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/client/version":
				if c.Server == nil {
					w.WriteHeader(500)
					return
				}
				b, _ := json.Marshal(map[string]any{"version": *c.Server, "now": 1766650000000})
				w.Write(b)
			case "/releases":
				if c.Releases == nil {
					io.WriteString(w, "not json")
					return
				}
				var list []map[string]any
				for _, r := range *c.Releases {
					list = append(list, map[string]any{"tag_name": r.Tag, "draft": r.Draft, "prerelease": r.Prerelease})
				}
				b, _ := json.Marshal(list)
				w.Write(b)
			default:
				w.WriteHeader(404)
			}
		}))
		ch := &Checker{Current: c.Current, ServerBase: srv.URL, ReleasesURL: srv.URL + "/releases"}
		if c.Dismissed != nil {
			ch.NotNow(*c.Dismissed)
		}
		n := ch.Check(context.Background())
		srv.Close()
		switch {
		case c.Notice == nil && n != nil:
			t.Errorf("%s: a notice of %q, want none", c.Name, n.Version)
		case c.Notice != nil && (n == nil || n.Version != *c.Notice):
			t.Errorf("%s: %+v, want %q", c.Name, n, *c.Notice)
		case n != nil && n.Text != strings.ReplaceAll(readUpdateVectors(t).Words["notice"], "{version}", n.Version):
			t.Errorf("%s: the text %q", c.Name, n.Text)
		}
	}
}

func TestEveryAssetCaseOfTheVectors(t *testing.T) {
	for _, c := range readUpdateVectors(t).Assets {
		want := ""
		if c.File != nil {
			want = *c.File
		}
		if c.OS == "android" {
			continue // the Android app's own: it never installs a file itself (decision 3)
		}
		if got := AssetFor(c.OS, c.Arch); got != want {
			t.Errorf("AssetFor(%s, %s) = %q, want %q", c.OS, c.Arch, got, want)
		}
	}
}

func TestTheWordsAreTheVectors(t *testing.T) {
	w := readUpdateVectors(t).Words
	for k, got := range map[string]string{"open": OpenText, "notNow": NotNowText, "update": UpdateText, "notSigned": NotSignedText,
		"notNewer": NotNewerText, "notListed": NotListedText, "otherSigner": OtherSignerText, "noDownload": NoDownloadText, "packaged": PackagedText, "shared": SharedText} {
		if w[k] != got {
			t.Errorf("%s: %q, the vectors say %q", k, got, w[k])
		}
	}
}
