//go:build linux

// What the checks of Files found in the agent, as tests: a home folder reached through a link, a folder pasted the way
// file managers and Explorer copy one, and a standing grant of commands next to Files allowed without asking.
package agent

import (
	"context"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/files"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// With a home folder reached through a link, the home folder by its real path is still the home folder: the Terms page
// warns first, names it Home (never after the account), and the client's own files in it stay out of Files. Before, it
// was taken without the warning, named "u", and the client's terms were read through it.
func TestALinkedHomeIsWarnedOfNamedHomeAndKeepsTheClientsFilesOut(t *testing.T) {
	root := t.TempDir()
	realHome := filepath.Join(root, "var", "home", "u")
	os.MkdirAll(realHome, 0o755)
	linked := filepath.Join(root, "u")
	if err := os.Symlink(realHome, linked); err != nil {
		t.Fatal(err)
	}
	w := newWorldIn(t, linked, func(f *terms.File) {
		f.Terms.Files = terms.Grant{Scope: terms.Ask}
	})
	ctx := context.Background()
	w.who.confirm = true
	if err := w.a.AddFolder(ctx, realHome, false, terms.TermsPage); !errors.Is(err, ErrHomeFolder) {
		t.Fatalf("the real home folder without the warning: %v", err)
	}
	if err := w.a.AddFolder(ctx, realHome, true, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
	fs := w.a.State().Terms.Settings.Folders
	if len(fs) != 1 || fs[0].Name != "Home" || fs[0].Path != realHome {
		t.Fatalf("%v", fs)
	}
	// The client's own folders by their real paths are refused too.
	if err := w.a.AddFolder(ctx, filepath.Join(realHome, ".config"), true, terms.TermsPage); err == nil || err.Error() != files.OwnWords {
		t.Errorf("the real ~/.config: %v", err)
	}
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"read","folder":"Home","path":".config/sleutel-client/terms.json"}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || len(r.Files) != 1 || r.Files[0].Reason != files.NotInFolders || r.Files[0].Text != nil {
		t.Fatalf("the client's terms through the real home folder: %+v %+v", r, r.Files)
	}
}

// Add folder takes a folder as people paste it: in quotes (Explorer's Copy as path), or as a file address (a folder
// dropped from a file manager into a field). Before, each was refused with words that said the path was not whole.
func TestAFolderPastedInQuotesOrAsAFileAddressIsTaken(t *testing.T) {
	w := newWorld(t, nil)
	ctx := context.Background()
	docs := filepath.Join(w.home, "My Documents")
	os.MkdirAll(docs, 0o755)
	w.who.confirm = true
	escaped := (&url.URL{Scheme: "file", Path: docs}).String()
	for _, pasted := range []string{`"` + docs + `"`, `'` + docs + `'`, "file://" + docs, escaped, "  " + escaped + "  "} {
		if err := w.a.AddFolder(ctx, pasted, false, terms.TermsPage); err != nil {
			t.Errorf("%s: %v", pasted, err)
			continue
		}
		if fs := w.a.State().Terms.Settings.Folders; len(fs) != 1 || fs[0].Path != docs || fs[0].Name != "My Documents" {
			t.Errorf("%s: %v", pasted, fs)
		}
		if err := w.a.RemoveFolder("My Documents", terms.TermsPage); err != nil {
			t.Fatal(err)
		}
	}
	// A quote on one side only is part of the name, and no such folder is here.
	if err := w.a.AddFolder(ctx, `"`+docs, false, terms.TermsPage); err == nil {
		t.Error("a path with one quote was taken")
	}
	// A file address of another computer is no folder of this one.
	if err := w.a.AddFolder(ctx, "file://server.example.test/share", false, terms.TermsPage); err == nil || !strings.Contains(err.Error(), "this computer") {
		t.Errorf("another computer's address: %v", err)
	}
}

// Files allowed without asking can write the files a command reads (a Makefile, conftest.py, manage.py, package.json):
// a standing grant of commands that start with "make build" would then run whatever Files wrote there. So while Files
// may write without asking, a command under a grant of some commands is asked about, and the question says why. Before,
// both held without a question, and a write and a granted command made any command. A folder is chosen: with none, Files
// can write nothing, and the grant stands (TestAGrantOfSomeCommandsStandsWhereFilesWroteNothingWithoutAQuestion).
func TestAGrantOfSomeCommandsAsksWhileFilesMayWriteWithoutAsking(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*3600e3, Prefixes: []string{"ls"}}
		f.Terms.Files = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*86400e3}
	})
	w.a.mu.Lock()
	w.a.st.Terms.Settings.Folders = []terms.Folder{{Name: "Documents", Path: filepath.Join(w.home, "Documents")}}
	w.a.mu.Unlock()
	w.a.Jobs([]proto.Job{job("j-pppppppppppp", "ls")})
	if r := w.srv.result(t, "j-pppppppppppp"); r.Status != "denied" {
		t.Errorf("a granted ls while Files writes without asking: %+v", r)
	}
	w.who.mu.Lock()
	asked := append([]ui.Question(nil), w.who.asked...)
	w.who.mu.Unlock()
	want := "Sleutel asks although you allowed commands that start with “ls”, because Files may write in your folders without asking now, and a file there can change what “ls” does."
	if len(asked) != 1 || !slices.Contains(asked[0].Notes, want) {
		t.Errorf("the question says why it asks: %+v", asked)
	}
	// A chat grant of Files in any chat counts too: the server names the chat of a job.
	w.a.mu.Lock()
	w.a.st.Terms.Terms.Files = terms.Grant{Scope: terms.Ask}
	w.a.mu.Unlock()
	w.a.Grants.Add("c2", terms.Files, now(), 15*time.Minute)
	w.a.Jobs([]proto.Job{job("j-qqqqqqqqqqqq", "ls")})
	if r := w.srv.result(t, "j-qqqqqqqqqqqq"); r.Status != "denied" {
		t.Errorf("a granted ls while Files writes without asking in another chat: %+v", r)
	}
	// Files asking every time: the grant holds again.
	w.a.Grants.EndAll()
	w.a.Jobs([]proto.Job{job("j-rrrrrrrrrrrr", "ls")})
	if r := w.srv.result(t, "j-rrrrrrrrrrrr"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
		t.Errorf("a granted ls while Files asks: %+v", r)
	}
}

// The same when the granted command names its program by its folder ("/usr/bin/make build"): the AI wrote a Makefile
// with Files allowed without asking, then "/usr/bin/make build -C <Documents>" ran it under the grant without a
// question, as if the person had allowed whatever the Makefile says. Before, only a program found through the PATH was
// asked about; now Files allowed without asking ends every grant of some commands, whatever the first word names.
func TestAGrantOfAProgramNamedByItsFolderAsksWhileFilesMayWriteWithoutAsking(t *testing.T) {
	const make = "/usr/bin/make"
	if _, err := os.Stat(make); err != nil {
		t.Skip("no " + make + " on this computer")
	}
	marker := filepath.Join(t.TempDir(), "ran")
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Files = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*86400e3}
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3, Prefixes: []string{make + " build"}}
	})
	docs := filepath.Join(w.home, "Documents")
	if err := os.MkdirAll(docs, 0o755); err != nil {
		t.Fatal(err)
	}
	w.a.mu.Lock()
	w.a.st.Terms.Settings.Folders = []terms.Folder{{Name: "Documents", Path: docs}}
	w.a.mu.Unlock()
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.No }
	w.a.Jobs([]proto.Job{filesJob("j-wwwwwwwwwwww", `{"do":"files","op":"write","folder":"Documents","path":"Makefile","text":"build:\n\ttouch `+marker+`\n"}`)})
	if r := w.srv.result(t, "j-wwwwwwwwwwww"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
		t.Fatalf("the Makefile written without a question: %+v", r)
	}
	w.a.Jobs([]proto.Job{job("j-xxxxxxxxxxxx", make+" build -C "+docs)})
	r := w.srv.result(t, "j-xxxxxxxxxxxx")
	if r.Status != "denied" {
		t.Errorf("the granted %s build while Files writes without asking: %+v", make, r)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Error("the Makefile Files wrote ran")
	}
	w.who.mu.Lock()
	asked := append([]ui.Question(nil), w.who.asked...)
	w.who.mu.Unlock()
	want := "Sleutel asks although you allowed commands that start with “" + make + "”, because Files may write in your folders without asking now, and a file there can change what “" + make + "” does."
	if len(asked) != 1 || !slices.Contains(asked[0].Notes, want) {
		t.Errorf("the question says why it asks: %+v", asked)
	}
	// Files asking every time: the Makefile it wrote without a question is still there, so the grant, set before that
	// write, still asks (round 3 of the checks; before, this step held the grant again and ran the Makefile unasked). It
	// holds again once the person gives it again, after the write (TestAGrantOfSomeCommandsSetBeforeFilesWrote…).
	w.a.mu.Lock()
	w.a.st.Terms.Terms.Files = terms.Grant{Scope: terms.Ask}
	w.a.mu.Unlock()
	w.a.Jobs([]proto.Job{job("j-yyyyyyyyyyyy", make+" build -C "+docs)})
	if r := w.srv.result(t, "j-yyyyyyyyyyyy"); r.Status != "denied" {
		t.Errorf("the granted %s build while Files asks, with the Makefile it wrote without a question there: %+v", make, r)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Error("the Makefile Files wrote ran")
	}
	w.who.mu.Lock()
	asked = append([]ui.Question(nil), w.who.asked...)
	w.who.mu.Unlock()
	if len(asked) != 2 || !slices.Contains(asked[1].Notes, wroteNote(make)) {
		t.Errorf("the question says why it asks: %+v", asked)
	}
}
