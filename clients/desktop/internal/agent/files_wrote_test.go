//go:build linux

// Tests of what the client keeps of Files' writes without a question: a file Files wrote while it could write without
// asking is still there once Files asks again, so a grant of some commands set before that write asks until the person
// gives it again in the client's own window (PROTOCOL.md, Deciding, job.filesWrote).
package agent

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// wroteNote is the question's note when a grant of some commands asks because Files wrote without a question after it.
func wroteNote(word string) string {
	return "Sleutel asks although you allowed commands that start with “" + word + "”, because Files wrote in your folders without asking after you allowed them, and a file there can change what “" + word + "” does. Give that grant a new end time in Terms to let it hold again."
}

// makefileWorld is a world with Documents chosen for Files, Files set to files, and a standing grant of the commands that
// start with prefix; folders false leaves Documents unchosen. The folders are kept with the terms, as the Terms page keeps
// them, so that a narrowing through ChangeTerms keeps them too.
func makefileWorld(t *testing.T, files terms.Grant, prefix string, folders bool) (*world, string) {
	var docs string
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Files = files
		f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 3600e3, Prefixes: []string{prefix}}
	})
	docs = filepath.Join(w.home, "Documents")
	if err := os.MkdirAll(docs, 0o755); err != nil {
		t.Fatal(err)
	}
	if folders {
		w.a.mu.Lock()
		w.a.st.Terms.Settings.Folders = []terms.Folder{{Name: "Documents", Path: docs}}
		w.a.mu.Unlock()
	}
	return w, docs
}

func questions(w *world) []ui.Question {
	w.who.mu.Lock()
	defer w.who.mu.Unlock()
	return append([]ui.Question(nil), w.who.asked...)
}

// narrowFilesToAsk narrows Files to Ask every time as the Terms page does: a narrowing takes effect at once.
func narrowFilesToAsk(t *testing.T, w *world) {
	next := w.a.State().Terms
	next.Terms.Files = terms.Grant{Scope: terms.Ask}
	if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
		t.Fatal(err)
	}
}

// A Makefile that Files wrote without a question, under a chat grant of Files or Files allowed without asking, is still
// there once the chat grant ended or Files was narrowed to Ask: a grant of "make build" set before that write then asks,
// whether make is named by its folder or found through the PATH, and the question says why and what lets it hold again.
// Before, the grant held again at once, and "make build -C Documents" ran the Makefile with no question at all.
func TestAGrantOfSomeCommandsSetBeforeFilesWroteWithoutAQuestionAsksOnceFilesAsksAgain(t *testing.T) {
	const make = "/usr/bin/make"
	if _, err := os.Stat(make); err != nil {
		t.Skip("no " + make + " on this computer")
	}
	standingFiles := terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*86400e3}
	for _, c := range []struct {
		name, prefix, program, decision string
		files                           terms.Grant
		chatGrant                       bool
		after                           func(*testing.T, *world)
	}{
		{"a chat grant of Files that ended", make + " build", make, "chat", terms.Grant{Scope: terms.Ask}, true, func(_ *testing.T, w *world) { w.a.Grants.EndAll() }},
		{"Files allowed without asking, then narrowed to Ask", make + " build", make, "standing", standingFiles, false, narrowFilesToAsk},
		{"the same with make found through the PATH", "make build", "make", "standing", standingFiles, false, narrowFilesToAsk},
	} {
		t.Run(c.name, func(t *testing.T) {
			marker := filepath.Join(t.TempDir(), "ran")
			w, docs := makefileWorld(t, c.files, c.prefix, true)
			if c.chatGrant {
				w.a.Grants.Add("c1", terms.Files, now(), 15*time.Minute)
			}
			w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.No }
			w.a.Jobs([]proto.Job{filesJob("j-wwwwwwwwwwww", `{"do":"files","op":"write","folder":"Documents","path":"Makefile","text":"build:\n\ttouch `+marker+`\n"}`)})
			if r := w.srv.result(t, "j-wwwwwwwwwwww"); r.Status != "done" || r.Decision == nil || *r.Decision != c.decision {
				t.Fatalf("the Makefile written without a question: %+v", r)
			}
			if st, _, err := w.st.Load(); err != nil || st.FilesWrote == 0 {
				t.Errorf("the client keeps, with its terms, when Files last wrote without a question: %+v %v", st.FilesWrote, err)
			}
			c.after(t, w)
			w.a.Jobs([]proto.Job{job("j-xxxxxxxxxxxx", c.program+" build -C "+docs)})
			if r := w.srv.result(t, "j-xxxxxxxxxxxx"); r.Status != "denied" {
				t.Errorf("the granted make while the Makefile Files wrote without a question is there: %+v", r)
			}
			time.Sleep(100 * time.Millisecond)
			if _, err := os.Stat(marker); err == nil {
				t.Error("the Makefile Files wrote ran")
			}
			if qs := questions(w); len(qs) != 1 || !slices.Contains(qs[0].Notes, wroteNote(c.program)) {
				t.Errorf("the question says why it asks: %+v", qs)
			}
			// The person gives the grant again in the client's own window (a new end time on the Terms page, confirmed
			// there), after the write: it holds again. The window widens only 30 seconds after Sleutel worked here.
			later := time.Now().Add(31 * time.Second)
			w.a.Now = func() time.Time { return later }
			w.who.mu.Lock()
			w.who.confirm = true
			w.who.mu.Unlock()
			next := w.a.State().Terms
			next.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: later.UnixMilli(), Until: later.UnixMilli() + 7200e3, Prefixes: []string{c.prefix}}
			if err := w.a.ChangeTerms(context.Background(), next, terms.TermsPage); err != nil {
				t.Fatal(err)
			}
			w.a.Jobs([]proto.Job{job("j-yyyyyyyyyyyy", c.program+" build -C "+docs)})
			if r := w.srv.result(t, "j-yyyyyyyyyyyy"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
				t.Errorf("the grant given again after the write: %+v", r)
			}
			if qs := questions(w); len(qs) != 1 {
				t.Errorf("no question once the grant was given again: %d", len(qs))
			}
		})
	}
}

// A grant of some commands stands where Files cannot have written anything without a question: Files Off and never
// allowed without asking, Files allowed without asking but no folder chosen (it can write nothing, so the question would
// say what is not so), and a write the person allowed at its question, which showed what was written.
func TestAGrantOfSomeCommandsStandsWhereFilesWroteNothingWithoutAQuestion(t *testing.T) {
	standingFiles := terms.Grant{Scope: terms.Allow, Set: now(), Until: now() + 20*86400e3}
	t.Run("Files Off, never written", func(t *testing.T) {
		w, _ := makefileWorld(t, terms.Grant{Scope: terms.Off}, "ls", false)
		w.a.Jobs([]proto.Job{job("j-pppppppppppp", "ls")})
		if r := w.srv.result(t, "j-pppppppppppp"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
			t.Errorf("%+v", r)
		}
	})
	t.Run("Files allowed without asking, no folder chosen", func(t *testing.T) {
		w, _ := makefileWorld(t, standingFiles, "ls", false)
		w.a.Jobs([]proto.Job{filesJob("j-wwwwwwwwwwww", `{"do":"files","op":"write","folder":"Documents","path":"Makefile","text":"build:\n\ttrue\n"}`)})
		if r := w.srv.result(t, "j-wwwwwwwwwwww"); r.Status != "refused" {
			t.Fatalf("a write with no folder chosen: %+v", r)
		}
		w.a.Jobs([]proto.Job{job("j-pppppppppppp", "ls")})
		if r := w.srv.result(t, "j-pppppppppppp"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
			t.Errorf("a granted ls while Files has no folder to write in: %+v %+v", r, questions(w))
		}
		if st, _, _ := w.st.Load(); st.FilesWrote != 0 {
			t.Errorf("a refused write is no write: %d", st.FilesWrote)
		}
	})
	t.Run("a write allowed at its question", func(t *testing.T) {
		w, _ := makefileWorld(t, terms.Grant{Scope: terms.Ask}, "ls", true)
		w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
		w.a.Jobs([]proto.Job{filesJob("j-wwwwwwwwwwww", `{"do":"files","op":"write","folder":"Documents","path":"notes.md","text":"x\n"}`)})
		if r := w.srv.result(t, "j-wwwwwwwwwwww"); r.Status != "done" || r.Decision == nil || *r.Decision != "once" {
			t.Fatalf("%+v", r)
		}
		w.a.Jobs([]proto.Job{job("j-pppppppppppp", "ls")})
		if r := w.srv.result(t, "j-pppppppppppp"); r.Status != "done" || r.Decision == nil || *r.Decision != "standing" {
			t.Errorf("a granted ls after a write the person allowed at its question: %+v", r)
		}
	})
}
