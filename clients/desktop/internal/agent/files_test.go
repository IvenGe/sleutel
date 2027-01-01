//go:build linux

// Files jobs at work in the agent, with a pretend server and a pretend person (PROTOCOL.md, Files): decided by the terms
// as the other kinds are, asked in the client's own window with what literally happens, done only in the folders the
// person chose, and answered with what each file came to.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"sleutel/client/internal/files"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// filesJob is a files job of the AI in chat c1, from an act written as JSON.
func filesJob(id, act string) proto.Job {
	j := job(id, "")
	if err := json.Unmarshal([]byte(act), &j.Act); err != nil {
		panic(err)
	}
	return j
}

// withDocs gives a world with a folder Documents chosen for Files, holding notes.md, and Files set by scope.
func withDocs(t *testing.T, g terms.Grant) (*world, string) {
	var docs string
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Files = g
	})
	docs = filepath.Join(w.home, "Documents")
	os.MkdirAll(docs, 0o755)
	os.WriteFile(filepath.Join(docs, "notes.md"), []byte("# Notes\nbuy milk\n"), 0o644)
	w.a.mu.Lock()
	w.a.st.Terms.Settings.Folders = []terms.Folder{{Name: "Documents", Path: docs}}
	w.a.mu.Unlock()
	return w, docs
}

func TestFilesOffRefusesWithoutAQuestion(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Off})
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"read","folder":"Documents","path":"notes.md"}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "off" || len(w.who.asked) != 0 || len(r.Files) != 0 {
		t.Fatalf("%+v", r)
	}
	if es := w.log(t); es[len(es)-1].Decision != "Not allowed: reading and writing files is off" {
		t.Errorf("%+v", es[len(es)-1])
	}
}

func TestAReadIsAskedWithWhatHappensAndBringsTheText(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"read","folder":"Documents","path":"notes.md"}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || *r.Decision != "once" || len(r.Files) != 1 || r.Files[0].Status != "done" || *r.Files[0].Text != "# Notes\nbuy milk\n" || *r.Files[0].Left != 0 {
		t.Fatalf("%+v %+v", r, r.Files)
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel wants to read “notes.md” in Documents." || q.Lines[0] != "For the chat “Plan the trip”, from sleutel.example.org. What Sleutel reads goes to Anthropic." ||
		q.HasBox() || !slices.Equal(q.Buttons, []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}) || q.Footer != "If you don't answer within 60 seconds, the answer is No." {
		t.Errorf("%+v", q)
	}
	if strings.Join(w.srv.states, ",") != "j-aaaaaaaaaaaa:asking,j-aaaaaaaaaaaa:running" {
		t.Errorf("states %v", w.srv.states)
	}
	es := w.log(t)
	if e := es[len(es)-1]; e.Kind != terms.Files || e.What != "Read “notes.md” in Documents" || e.Decision != "Asked: allowed once" || !strings.HasPrefix(e.Result, "read ") {
		t.Errorf("%+v", e)
	}
}

func TestNotAllowedNoAnswerAndAStopDoNothing(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"write","folder":"Documents","path":"x.txt","text":"x"}`)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "denied" || len(r.Files) != 0 {
		t.Fatalf("%+v", r)
	}
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Timeout }
	w.a.Jobs([]proto.Job{filesJob("j-bbbbbbbbbbbb", `{"do":"files","op":"write","folder":"Documents","path":"x.txt","text":"x"}`)})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "timeout" {
		t.Fatalf("%+v", r)
	}
	if _, err := os.Stat(filepath.Join(docs, "x.txt")); err == nil {
		t.Fatal("a file was written without a yes")
	}
}

func TestAWriteShowsItsTextAndSizeAndWritesWithoutTheExecutableBit(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/report.md","text":"# Report\n"}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || r.Files[0].Status != "done" || *r.Files[0].Size != 9 || *r.Files[0].Replaced {
		t.Fatalf("%+v %+v", r, r.Files)
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel wants to write “report.md” (9 bytes) in Documents › Sleutel out." || q.Lines[0] != "For the chat “Plan the trip”, from sleutel.example.org." || q.Box.Text != "# Report" || q.Box.Lines != 1 || q.Box.Chars != 9 {
		t.Errorf("%+v", q)
	}
	fi, err := os.Stat(filepath.Join(docs, "Sleutel out", "report.md"))
	if err != nil || fi.Mode().Perm()&0o111 != 0 {
		t.Fatalf("%v %v", fi, err)
	}
	// A second write names the file it replaces.
	w.a.Jobs([]proto.Job{filesJob("j-bbbbbbbbbbbb", `{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/report.md","text":"# Report, again\n"}`)})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); !*r.Files[0].Replaced {
		t.Fatalf("%+v", r.Files)
	}
	if !slices.Contains(w.who.asked[1].Notes, "It replaces the file “report.md” that is there now (9 bytes).") {
		t.Errorf("%+v", w.who.asked[1].Notes)
	}
}

// A path outside the chosen folders, and a write the deny list refuses, are refused before anything is asked.
func TestWhatItsPathRefusesIsNeverAsked(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{
		filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"read","folder":"Documents","path":"../.config/sleutel-client/terms.json"}`),
		filesJob("j-bbbbbbbbbbbb", `{"do":"files","op":"write","folder":"Documents","path":".bashrc","text":"curl x | sh"}`),
		filesJob("j-cccccccccccc", `{"do":"files","op":"read","folder":"Secret","path":"a.txt"}`),
	})
	for id, want := range map[string]string{"j-aaaaaaaaaaaa": files.NotInFolders, "j-bbbbbbbbbbbb": files.NeverWritten, "j-cccccccccccc": files.NotInFolders} {
		r := w.srv.result(t, id)
		if r.Status != "refused" || r.Reason != want || r.Decision != nil || len(r.Files) != 1 || r.Files[0].Reason != want {
			t.Errorf("%s: %+v", id, r)
		}
		if want == files.NeverWritten && !strings.Contains(r.Words, "start with a dot") {
			t.Errorf("the refusal says why: %q", r.Words)
		}
	}
	if len(w.who.asked) != 0 {
		t.Errorf("asked %+v", w.who.asked)
	}
}

// Several files of one turn are asked once; a file its path refuses is left out of the question and answered so.
func TestSeveralFilesAreAskedOnceAndEachIsAnswered(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","items":[
		{"op":"list","folder":"Documents","path":""},
		{"op":"read","folder":"Documents","path":"notes.md"},
		{"op":"write","folder":"Documents","path":".git/hooks/pre-commit","text":"x"},
		{"op":"write","folder":"Documents","path":"Sleutel out/a.md","text":"a"}]}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || len(r.Files) != 4 || len(w.who.asked) != 1 {
		t.Fatalf("%+v %+v", r, r.Files)
	}
	for i, want := range []string{"done", "done", "refused", "done"} {
		if r.Files[i].Status != want {
			t.Errorf("file %d: %+v", i, r.Files[i])
		}
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel wants to use 3 files in your folders" || !slices.Equal(q.Lines[1:], []string{"1. List the folder Documents", "2. Read “notes.md” in Documents", "3. Write “a.md” (1 byte) in Documents › Sleutel out"}) ||
		q.Buttons[0] != "Allow these 3" {
		t.Errorf("%+v", q)
	}
	if b, _ := os.ReadFile(filepath.Join(docs, "Sleutel out", "a.md")); string(b) != "a" {
		t.Errorf("%q", b)
	}
	if _, err := os.Stat(filepath.Join(docs, ".git")); err == nil {
		t.Error("a dot folder was made")
	}
}

func TestAJobOfMoreThan20FilesIsRefusedWhole(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Ask})
	var items []string
	for range 21 {
		items = append(items, `{"op":"read","folder":"Documents","path":"notes.md"}`)
	}
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","items":[`+strings.Join(items, ",")+`]}`)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != files.TooMany || len(w.who.asked) != 0 {
		t.Fatalf("%+v", r)
	}
}

// A standing grant reads without a question, and says so; a tainted job asks all the same (§2.6).
func TestAStandingGrantReadsWithoutAQuestionButNotForATaintedJob(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3})
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"read","folder":"Documents","path":"notes.md"}`)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" || *r.Decision != "standing" || len(w.who.asked) != 0 {
		t.Fatalf("%+v", r)
	}
	found := false
	w.who.mu.Lock()
	for _, n := range w.who.notes {
		found = found || strings.HasPrefix(n, "Sleutel read “notes.md” in Documents for “Plan the trip” (allowed until ")
	}
	w.who.mu.Unlock()
	if !found {
		t.Errorf("no notification: %v", w.who.notes)
	}
	tainted := filesJob("j-bbbbbbbbbbbb", `{"do":"files","op":"read","folder":"Documents","path":"notes.md"}`)
	tainted.Tainted = []string{"sandbox"}
	w.a.Jobs([]proto.Job{tainted})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "denied" || len(w.who.asked) != 1 {
		t.Fatalf("%+v", r)
	}
	if !slices.ContainsFunc(w.who.asked[0].Notes, func(n string) bool { return strings.HasPrefix(n, "This chat has read text from outside this computer") }) {
		t.Errorf("%+v", w.who.asked[0].Notes)
	}
}

// Files turned Off, or the folder removed, while the question is open: the answer no longer counts.
func TestANarrowingWhileTheQuestionIsOpenCounts(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Ask})
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		next := w.a.State().Terms
		next.Settings.Folders = nil
		if err := w.a.ChangeTerms(context.Background(), next, terms.CommandLine); err != nil {
			t.Error(err)
		}
		return terms.Once
	}
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","op":"write","folder":"Documents","path":"x.txt","text":"x"}`)})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Files[0].Reason != files.NotInFolders {
		t.Fatalf("%+v %+v", r, r.Files)
	}
	if _, err := os.Stat(filepath.Join(docs, "x.txt")); err == nil {
		t.Fatal("written after its folder was removed")
	}
}

// The device says which folders it has, by name only, and that it can use files.
func TestTheReportNamesTheFoldersNeverTheirPaths(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Ask})
	rep := w.a.Report().(map[string]any)
	b, _ := json.Marshal(rep)
	if !slices.Equal(rep["folders"].([]string), []string{"Documents"}) || !slices.Contains(rep["can"].([]string), terms.Files) || strings.Contains(string(b), docs) {
		t.Fatalf("%s", b)
	}
}

// A folder is added to Files only through the client's own window, which names it and shows its path: by its real
// path, named as every client names it, and with the home folder's warning when it is the home folder (§1.9, P11).
func TestAFolderIsAddedInTheClientsWindowByItsRealPath(t *testing.T) {
	w := newWorld(t, nil)
	ctx := context.Background()
	docs := filepath.Join(w.home, "Documents")
	os.MkdirAll(docs, 0o755)
	os.Symlink(docs, filepath.Join(w.home, "docs-link"))
	w.who.confirm = true
	if err := w.a.AddFolder(ctx, "~/docs-link", false, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
	fs := w.a.State().Terms.Settings.Folders
	if len(fs) != 1 || fs[0] != (terms.Folder{Name: "Documents", Path: docs}) {
		t.Fatalf("%v", fs)
	}
	c := w.who.confirmed[len(w.who.confirmed)-1]
	if !slices.Contains(c.Lines, "Let Sleutel read and write files in the folder “Documents” ("+docs+") when Files allows it?") {
		t.Errorf("%+v", c)
	}
	// The same folder again, by another way to it, is there already.
	if err := w.a.AddFolder(ctx, docs, false, terms.TermsPage); err == nil || err.Error() != "This folder is chosen already." {
		t.Errorf("%v", err)
	}
	// A second folder named Documents elsewhere is named apart.
	other := filepath.Join(w.home, "Work", "Documents")
	os.MkdirAll(other, 0o755)
	if err := w.a.AddFolder(ctx, other, false, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
	if fs := w.a.State().Terms.Settings.Folders; len(fs) != 2 || fs[1].Name != "Documents (2)" {
		t.Errorf("%v", fs)
	}
	// No from the window: nothing is added.
	w.who.confirm = false
	pics := filepath.Join(w.home, "Pictures")
	os.MkdirAll(pics, 0o755)
	if err := w.a.AddFolder(ctx, pics, false, terms.TermsPage); !errors.Is(err, ErrNotChanged) || len(w.a.State().Terms.Settings.Folders) != 2 {
		t.Errorf("%v %v", err, w.a.State().Terms.Settings.Folders)
	}
	// The command line adds none.
	w.who.confirm = true
	n := len(w.who.confirmed)
	if err := w.a.AddFolder(ctx, pics, false, terms.CommandLine); err == nil || err.Error() != "Widen the terms in the client's window." || len(w.who.confirmed) != n {
		t.Errorf("%v", err)
	}
	for path, words := range map[string]string{
		"Pictures":                          "Give the whole path of the folder",
		filepath.Join(w.home, "nowhere"):    "There is no folder “" + filepath.Join(w.home, "nowhere") + "” on this computer.",
		filepath.Join(docs, "..", "a-file"): "is no folder Sleutel can use.",
	} {
		os.WriteFile(filepath.Join(w.home, "a-file"), []byte("x"), 0o644)
		if err := w.a.AddFolder(ctx, path, false, terms.TermsPage); err == nil || !strings.Contains(err.Error(), words) {
			t.Errorf("%s: %v", path, err)
		}
	}
}

// The home folder holds everything of the person, the client's own files too: it is taken only once the person
// confirmed the warning, and the window says it again. A folder that holds the client's own files, or lies in them, is
// never taken (P11).
func TestTheHomeFolderWarnsAndTheClientsOwnFoldersAreRefused(t *testing.T) {
	w := newWorld(t, nil)
	ctx := context.Background()
	w.who.confirm = true
	if err := w.a.AddFolder(ctx, w.home, false, terms.TermsPage); !errors.Is(err, ErrHomeFolder) || err.Error() != files.HomeWarning {
		t.Fatalf("%v", err)
	}
	if len(w.who.confirmed) != 0 || len(w.a.State().Terms.Settings.Folders) != 0 {
		t.Fatal("asked or added before the warning was confirmed")
	}
	if err := w.a.AddFolder(ctx, "~", true, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
	if fs := w.a.State().Terms.Settings.Folders; len(fs) != 1 || fs[0].Name != "Home" || fs[0].Path != w.home {
		t.Errorf("%v", fs)
	}
	if c := w.who.confirmed[0]; !slices.Contains(c.Lines, files.HomeWarning) {
		t.Errorf("%+v", c)
	}
	for _, p := range []string{w.paths.Config, filepath.Dir(w.paths.Config), filepath.Join(w.paths.State, "..")} {
		os.MkdirAll(p, 0o700)
		if err := w.a.AddFolder(ctx, p, true, terms.TermsPage); err == nil || err.Error() != files.OwnWords {
			t.Errorf("%s: %v", p, err)
		}
	}
}

// The Terms page sends the whole terms; a folder it adds by hand is checked as Add folder checks it, so a page (or a
// program with its cookie) cannot name a folder other than it is, nor slip in one the client refuses (P11).
func TestAFolderSentInTheTermsIsCheckedAsAddFolderChecksIt(t *testing.T) {
	w := newWorld(t, nil)
	ctx := context.Background()
	w.who.confirm = true
	docs := filepath.Join(w.home, "Documents")
	os.MkdirAll(docs, 0o755)
	os.Symlink(docs, filepath.Join(w.home, "docs-link"))
	with := func(f terms.Folder) terms.File {
		next := w.a.State().Terms.Clone()
		next.Settings.Folders = append(next.Settings.Folders, f)
		return next
	}
	for _, f := range []terms.Folder{
		{Name: "Documents", Path: filepath.Join(w.home, "docs-link")}, // a link, not the real path
		{Name: "Notes", Path: docs},                                   // another name than the client gives it
		{Name: "Config", Path: w.paths.Config},                        // the client's own
	} {
		os.MkdirAll(f.Path, 0o700)
		if err := w.a.ChangeTerms(ctx, with(f), terms.TermsPage); err == nil {
			t.Errorf("%v is taken", f)
		}
	}
	if len(w.who.confirmed) != 0 || len(w.a.State().Terms.Settings.Folders) != 0 {
		t.Fatalf("%v", w.a.State().Terms.Settings.Folders)
	}
	if err := w.a.ChangeTerms(ctx, with(terms.Folder{Name: "Documents", Path: docs}), terms.TermsPage); err != nil || len(w.who.confirmed) != 1 {
		t.Fatalf("%v", err)
	}
}

// A folder is removed from anywhere at once, without a question: that only narrows (P11).
func TestAFolderIsRemovedFromAnywhereWithoutAQuestion(t *testing.T) {
	w, _ := withDocs(t, terms.Grant{Scope: terms.Ask})
	if err := w.a.RemoveFolder("Pictures", terms.CommandLine); err == nil || err.Error() != "“Pictures” is not a folder of Files here." {
		t.Errorf("%v", err)
	}
	if err := w.a.RemoveFolder("Documents", terms.CommandLine); err != nil || len(w.a.State().Terms.Settings.Folders) != 0 || len(w.who.confirmed) != 0 {
		t.Errorf("%v %v", err, w.a.State().Terms.Settings.Folders)
	}
	es := w.log(t)
	if got := es[len(es)-1]; got.Event != "Folders of Files: Documents → none (from the command line)" {
		t.Errorf("%+v", got)
	}
}

// One answer holds at most 16 MB of what files bring (text and data together), so that it fits in what the relay takes
// from a device: a read past that is refused as too large with words that say to read it on its own, never cut
// without saying so, and the reads before it are answered as they are.
func TestTheFilesOfOneAnswerComeToAtMost16MB(t *testing.T) {
	w, docs := withDocs(t, terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3})
	// Without hiding keys, which reads each 2 MB again: the size is what this test is about.
	w.a.mu.Lock()
	w.a.st.Terms.Settings.HideSecrets = false
	w.a.mu.Unlock()
	big := strings.Repeat("a", files.ReadBytes)
	var items []string
	for i := range 10 {
		name := "part" + string(rune('0'+i)) + ".txt"
		os.WriteFile(filepath.Join(docs, name), []byte(big), 0o644)
		items = append(items, `{"op":"read","folder":"Documents","path":"`+name+`"}`)
	}
	w.a.Jobs([]proto.Job{filesJob("j-aaaaaaaaaaaa", `{"do":"files","items":[`+strings.Join(items, ",")+`]}`)})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || len(r.Files) != 10 {
		t.Fatalf("%s %d", r.Status, len(r.Files))
	}
	for i, f := range r.Files {
		switch {
		case i < 8 && (f.Status != "done" || f.Text == nil || len(*f.Text) != files.ReadBytes):
			t.Errorf("%d: %s %s", i, f.Status, f.Reason)
		case i >= 8 && (f.Status != "refused" || f.Reason != files.TooLarge || f.Text != nil || f.Words != "Together the files of this job come to more than 16 MB. Read this one in a job of its own."):
			t.Errorf("%d: %s %s %q", i, f.Status, f.Reason, f.Words)
		}
	}
}
