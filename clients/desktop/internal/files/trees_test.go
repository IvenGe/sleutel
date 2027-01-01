// The trees of clients/protocol/vectors/files.json on this computer's own disk: a small made-up tree built in a folder of
// the test, a chosen folder in it, one item, and what it comes to, also on the disk after it (PROTOCOL.md, Files: On the
// disk). The Kotlin client builds the same trees.
package files

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"sleutel/client/internal/protocol"
	"sleutel/client/internal/terms"
)

type treeEntry struct {
	Path     string `json:"path"`
	File     *string
	Dir      bool   `json:"dir"`
	Link     string `json:"link"`
	Fifo     bool   `json:"fifo"`
	Junction string `json:"junction"`
	Mode     string `json:"mode"`
	None     bool   `json:"none"`
}

func (e *treeEntry) UnmarshalJSON(b []byte) error {
	type plain treeEntry
	var p struct {
		plain
		File *string `json:"file"`
	}
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	*e = treeEntry(p.plain)
	e.File = p.File
	return nil
}

type treeCase struct {
	Name    string          `json:"name"`
	OS      []string        `json:"os"`
	Tree    []treeEntry     `json:"tree"`
	Folders []terms.Folder  `json:"folders"`
	Home    string          `json:"home"`
	Own     []string        `json:"own"`
	Item    json.RawMessage `json:"item"`
	Out     struct {
		Status   string      `json:"status"`
		Reason   string      `json:"reason"`
		Words    string      `json:"words"`
		Rule     string      `json:"rule"`
		Text     *string     `json:"text"`
		Entries  [][2]string `json:"entries"`
		More     *int        `json:"more"`
		Skipped  *int        `json:"skipped"`
		Replaced *bool       `json:"replaced"`
		Size     *int64      `json:"size"`
		After    []treeEntry `json:"after"`
	} `json:"out"`
}

func treeCases(t *testing.T) []treeCase {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "files.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Trees []treeCase `json:"trees"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v.Trees
}

// realTemp is a folder of the test by its real path (macOS: /var is /private/var), as the client keeps a chosen folder.
func realTemp(t *testing.T) string {
	d, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestTheTreesOfTheVectors(t *testing.T) {
	goos := GOOS()
	n := 0
	for _, c := range treeCases(t) {
		if !slices.Contains(c.OS, goos) {
			continue
		}
		n++
		t.Run(c.Name, func(t *testing.T) {
			root := realTemp(t)
			for _, e := range c.Tree {
				makeEntry(t, root, e)
			}
			var folders []terms.Folder
			for _, f := range c.Folders {
				folders = append(folders, terms.Folder{Name: f.Name, Path: filepath.Join(root, filepath.FromSlash(f.Path))})
			}
			items, reason := ItemsOf(c.Item)
			if reason != "" {
				t.Fatalf("the item does not read: %s", reason)
			}
			// The home folder and the client's own folders are taken by their real paths too, as the agent takes them.
			d := Disk{GOOS: goos, Home: filepath.Join(root, "home-of-nobody"), Own: []string{filepath.Join(root, "own")}}
			if c.Home != "" {
				d.Home = filepath.Join(root, filepath.FromSlash(c.Home))
			}
			if c.Own != nil {
				d.Own = nil
				for _, o := range c.Own {
					d.Own = append(d.Own, filepath.Join(root, filepath.FromSlash(o)))
				}
			}
			d = d.Resolved()
			_, checked, ok := d.Check(folders, items[0])
			r := d.Do(folders, items[0])
			if r.Status != c.Out.Status || r.Reason != c.Out.Reason {
				t.Fatalf("got %s %s (%s), want %s %s", r.Status, r.Reason, r.Words, c.Out.Status, c.Out.Reason)
			}
			// What the question is asked about says no less than what the item then does.
			if c.Out.Status == "refused" && (ok || checked.Reason != c.Out.Reason) {
				t.Errorf("the check before the question gave %v %q", ok, checked.Reason)
			}
			if i := slices.IndexFunc(rules, func(x protocol.DenyRule) bool { return x.ID == c.Out.Rule }); c.Out.Rule != "" && (i < 0 || r.Words != rules[i].Why) {
				t.Errorf("words %q, want the why of %s", r.Words, c.Out.Rule)
			}
			if c.Out.Words != "" && r.Words != c.Out.Words {
				t.Errorf("words %q, want %q", r.Words, c.Out.Words)
			}
			if c.Out.Text != nil && (r.Text == nil || *r.Text != *c.Out.Text) {
				t.Errorf("text %v", r.Text)
			}
			if c.Out.Entries != nil {
				var got [][2]string
				for _, e := range *r.Entries {
					got = append(got, [2]string{e.Name, e.Kind})
				}
				if !slices.Equal(got, c.Out.Entries) || *r.More != *c.Out.More || *r.Skipped != *c.Out.Skipped {
					t.Errorf("entries %v, more %d, skipped %d", got, *r.More, *r.Skipped)
				}
			}
			if c.Out.Replaced != nil && (r.Replaced == nil || *r.Replaced != *c.Out.Replaced || *r.Size != *c.Out.Size) {
				t.Errorf("replaced %v size %v", r.Replaced, r.Size)
			}
			for _, a := range c.Out.After {
				checkAfter(t, root, a)
			}
			leftovers(t, root)
		})
	}
	if n == 0 {
		t.Fatal("no tree for " + goos)
	}
}

func makeEntry(t *testing.T, root string, e treeEntry) {
	p := filepath.Join(root, filepath.FromSlash(e.Path))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	var err error
	switch {
	case e.File != nil:
		mode := os.FileMode(0o644)
		if e.Mode != "" {
			m, _ := strconv.ParseUint(e.Mode, 8, 32)
			mode = os.FileMode(m)
		}
		if err = os.WriteFile(p, []byte(*e.File), mode); err == nil {
			err = os.Chmod(p, mode)
		}
	case e.Dir:
		err = os.MkdirAll(p, 0o755)
	case e.Link != "":
		err = os.Symlink(strings.ReplaceAll(e.Link, "{root}", root), p)
	case e.Fifo:
		err = mkfifo(p)
	case e.Junction != "":
		err = junction(p, filepath.Join(root, filepath.FromSlash(e.Junction)))
	}
	if err != nil {
		t.Fatalf("%s: %v", e.Path, err)
	}
}

func checkAfter(t *testing.T, root string, a treeEntry) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(a.Path))
	fi, err := os.Lstat(p)
	if a.None {
		if err == nil {
			t.Errorf("%s is there", a.Path)
		}
		return
	}
	if err != nil {
		t.Fatalf("%s: %v", a.Path, err)
	}
	b, _ := os.ReadFile(p)
	if a.File != nil && string(b) != *a.File {
		t.Errorf("%s holds %q", a.Path, b)
	}
	if a.Mode != "" && GOOS() != "windows" {
		m, _ := strconv.ParseUint(a.Mode, 8, 32)
		if fi.Mode().Perm() != os.FileMode(m) {
			t.Errorf("%s has mode %o, want %s", a.Path, fi.Mode().Perm(), a.Mode)
		}
	}
}

// leftovers: a write leaves no file of its own under a new name behind, whatever came of it.
func leftovers(t *testing.T, root string) {
	filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err == nil && strings.HasPrefix(fi.Name(), ".sleutel-write-") {
			t.Errorf("left behind: %s", p)
		}
		return nil
	})
}
