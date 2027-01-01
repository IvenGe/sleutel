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
// both held without a question, and a write and a granted command made any command.
func TestAGrantOfSomeCommandsAsksWhileFilesMayWriteWithoutAsking(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*3600e3, Prefixes: []string{"ls"}}
		f.Terms.Files = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*86400e3}
	})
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
