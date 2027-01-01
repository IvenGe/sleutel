//go:build linux || darwin

// Files on this computer's disk beyond the shared trees: the client's own files, a chosen folder that became a link, what
// a read brings (hidden keys, a download, a file that is no text), a long listing, and a dot folder chosen as a whole.
package files

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sleutel/client/internal/terms"
)

func item(op, folder, path string) Item { return Item{Op: op, Folder: folder, Path: path} }

// With the home folder chosen (after the warning), the client's own terms and keys in it are never read, listed or
// written, though the home folder holds them.
func TestTheClientsOwnFilesAreNeverReadListedOrWrittenEvenInAChosenHomeFolder(t *testing.T) {
	home := realTemp(t)
	own := filepath.Join(home, ".config", "sleutel-client")
	os.MkdirAll(own, 0o700)
	os.WriteFile(filepath.Join(own, "terms.json"), []byte(`{"terms":{}}`), 0o600)
	os.WriteFile(filepath.Join(home, "notes.md"), []byte("hi\n"), 0o644)
	os.Symlink(filepath.Join(own, "terms.json"), filepath.Join(home, "terms-link.json"))
	d := Disk{GOOS: GOOS(), Home: home, Own: []string{own}}
	folders := []terms.Folder{{Name: "Home", Path: home}}
	if r := d.Do(folders, item("read", "Home", ".config/sleutel-client/terms.json")); r.Reason != NotInFolders {
		t.Errorf("the terms were read: %+v", r)
	}
	if r := d.Do(folders, item("read", "Home", "terms-link.json")); r.Reason != NotInFolders {
		t.Errorf("the terms were read through a link: %+v", r)
	}
	if r := d.Do(folders, item("list", "Home", ".config/sleutel-client")); r.Reason != NotInFolders {
		t.Errorf("the client's folder was listed: %+v", r)
	}
	r := d.Do(folders, item("list", "Home", ".config"))
	if r.Status != "done" || len(*r.Entries) != 0 || *r.Skipped != 1 {
		t.Errorf("the client's folder is left out of a listing: %+v", r)
	}
	w := item("write", "Home", ".config/sleutel-client/terms.json")
	w.Bytes = []byte("{}")
	if r := d.Do(folders, w); r.Status != "refused" {
		t.Errorf("the terms were written: %+v", r)
	}
	if b, _ := os.ReadFile(filepath.Join(own, "terms.json")); string(b) != `{"terms":{}}` {
		t.Errorf("the terms changed: %s", b)
	}
	if r := d.Do(folders, item("read", "Home", "notes.md")); r.Status != "done" || *r.Text != "hi\n" {
		t.Errorf("a note in the home folder: %+v", r)
	}
}

// A chosen folder that another program replaced by a link after it was chosen leads nowhere: the client does not go
// where the link now points.
func TestAChosenFolderThatBecameALinkIsNoLongerUsed(t *testing.T) {
	root := realTemp(t)
	docs, secret := filepath.Join(root, "Docs"), filepath.Join(root, "Secret")
	os.MkdirAll(docs, 0o755)
	os.MkdirAll(secret, 0o755)
	os.WriteFile(filepath.Join(secret, "a.txt"), []byte("secret\n"), 0o644)
	folders := []terms.Folder{{Name: "Docs", Path: docs}}
	os.Rename(docs, docs+"-old")
	os.Symlink(secret, docs)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody")}
	for _, it := range []Item{item("read", "Docs", "a.txt"), item("list", "Docs", "")} {
		if r := d.Do(folders, it); r.Status == "done" || (r.Reason != NotInFolders && r.Reason != NotFound) {
			t.Errorf("%s: %+v", it.Op, r)
		}
	}
	w := item("write", "Docs", "b.txt")
	w.Bytes = []byte("x")
	if r := d.Do(folders, w); r.Status == "done" {
		t.Errorf("written through the link: %+v", r)
	}
	if _, err := os.Stat(filepath.Join(secret, "b.txt")); err == nil {
		t.Error("a file was made where the link leads")
	}
}

func TestWhatAReadBrings(t *testing.T) {
	root := realTemp(t)
	key := "-----BEGIN OPENSSH " + "PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU=\n-----END OPENSSH " + "PRIVATE KEY-----\n"
	os.WriteFile(filepath.Join(root, "key.txt"), []byte("before\n"+key+"after\n"), 0o644)
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
	os.WriteFile(filepath.Join(root, "p.png"), png, 0o644)
	os.WriteFile(filepath.Join(root, "big.bin"), make([]byte, ReadBytes+1), 0o644)
	folders := []terms.Folder{{Name: "Docs", Path: root}}
	hide := func(s string) (string, int) {
		if i := strings.Index(s, "-----BEGIN"); i >= 0 {
			j := strings.LastIndex(s, "-----\n") + 6
			return s[:i] + "[hidden]\n" + s[j:], 1
		}
		return s, 0
	}
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody"), Hide: hide}
	r := d.Do(folders, item("read", "Docs", "key.txt"))
	if r.Text == nil || *r.Text != "before\n[hidden]\nafter\n" || r.Hidden != 1 || *r.Left != 0 {
		t.Errorf("a key is hidden in text read: %+v", r)
	}
	// A download brings a file of Sleutel out as it is, for the person (a text file elsewhere is never downloaded: checks_
	// unix_test.go, TestADownloadBringsOnlyWhatIsInSleutelOutOrIsNoText).
	os.MkdirAll(filepath.Join(root, Out), 0o755)
	os.WriteFile(filepath.Join(root, Out, "key.txt"), []byte("before\n"+key+"after\n"), 0o644)
	dl := item("read", "Docs", Out+"/key.txt")
	dl.For = "download"
	r = d.Do(folders, dl)
	if b, _ := base64.StdEncoding.DecodeString(*r.Data); r.Text != nil || string(b) != "before\n"+key+"after\n" || r.Hidden != 0 {
		t.Errorf("a download brings the file as it is: %+v", r)
	}
	r = d.Do(folders, item("read", "Docs", "p.png"))
	if b, _ := base64.StdEncoding.DecodeString(*r.Data); !r.Binary || r.Text != nil || string(b) != string(png) || *r.Size != int64(len(png)) {
		t.Errorf("a picture comes as bytes, never as text: %+v", r)
	}
	r = d.Do(folders, item("read", "Docs", "big.bin"))
	if !r.Binary || r.Data != nil || *r.Left != ReadBytes+1 {
		t.Errorf("a file that is no text past 2 MB brings nothing: binary %v, data %v, left %d", r.Binary, r.Data != nil, *r.Left)
	}
}

func TestALongListingIsCutAt500AndCounted(t *testing.T) {
	root := realTemp(t)
	for i := range 503 {
		os.WriteFile(filepath.Join(root, fmt.Sprintf("f%03d.txt", i)), nil, 0o644)
	}
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody")}
	r := d.Do([]terms.Folder{{Name: "Docs", Path: root}}, item("list", "Docs", ""))
	if len(*r.Entries) != ListEntries || *r.More != 3 || (*r.Entries)[499].Name != "f499.txt" {
		t.Fatalf("%d entries, %d more", len(*r.Entries), *r.More)
	}
}

// A folder chosen inside a dot folder is read and listed, and never written in: every file there is in a dot folder.
func TestAChosenDotFolderIsNeverWrittenIn(t *testing.T) {
	root := realTemp(t)
	hidden := filepath.Join(root, ".notes")
	os.MkdirAll(hidden, 0o755)
	os.WriteFile(filepath.Join(hidden, "a.md"), []byte("a\n"), 0o644)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody")}
	folders := []terms.Folder{{Name: ".notes", Path: hidden}}
	if r := d.Do(folders, item("read", ".notes", "a.md")); r.Status != "done" {
		t.Errorf("%+v", r)
	}
	w := item("write", ".notes", "b.md")
	w.Bytes = []byte("b")
	if r := d.Do(folders, w); r.Reason != NeverWritten || !strings.Contains(r.Words, "start with a dot") {
		t.Errorf("%+v", r)
	}
}

// What the question names is looked at without changing anything, and a write names the size of the file it replaces.
func TestTheCheckBeforeTheQuestionChangesNothing(t *testing.T) {
	root := realTemp(t)
	os.WriteFile(filepath.Join(root, "a.txt"), []byte("three"), 0o644)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody")}
	folders := []terms.Folder{{Name: "Docs", Path: root}}
	w := item("write", "Docs", "Sleutel out/new.md")
	w.Bytes = []byte("12345678")
	look, _, ok := d.Check(folders, w)
	if !ok || look.Replaces != -1 || look.Size != 8 {
		t.Errorf("%+v %v", look, ok)
	}
	if _, err := os.Stat(filepath.Join(root, "Sleutel out")); err == nil {
		t.Error("the check made a folder")
	}
	w.Path = "a.txt"
	if look, _, ok := d.Check(folders, w); !ok || look.Replaces != 5 {
		t.Errorf("%+v %v", look, ok)
	}
}
