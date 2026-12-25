package logbook

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var day0 = time.Date(2026, 12, 25, 14, 2, 0, 0, time.UTC)

func book(t *testing.T) (*Book, *time.Time) {
	now := day0
	b := &Book{Path: filepath.Join(t.TempDir(), "state", "log.jsonl"), Days: 30, Now: func() time.Time { return now }, Zone: time.UTC}
	return b, &now
}

func TestLinesOfTheLog(t *testing.T) {
	b, now := book(t)
	must(t, b.Add(Entry{Chat: "c1", Title: "Plan the trip", From: "model", Kind: "commands", Act: "run", What: "git status", Decision: "Asked: allowed once", Result: "exit 0, 0.4 s"}))
	*now = now.Add(time.Minute)
	must(t, b.Add(Entry{Event: "Stopped and paused; ended 1 program", From: "stop key"}))
	*now = now.Add(time.Minute)
	must(t, b.Add(Entry{Chat: "c9", Title: "Secret plans", Private: true, From: "model", Kind: "commands", Act: "run", What: "git status", Decision: "Standing grant"}))
	es, err := b.Read()
	if err != nil || len(es) != 3 {
		t.Fatalf("%v %v", es, err)
	}
	if es[2].Chat != "" || es[2].Title != "A private chat" {
		t.Errorf("a private chat leaves its id and title out: %+v", es[2])
	}
	raw, _ := os.ReadFile(b.Path)
	if strings.Contains(string(raw), "c9") || strings.Contains(string(raw), "Secret plans") {
		t.Error("not in the file either")
	}
	if fi, _ := os.Stat(b.Path); fi.Mode().Perm() != 0o600 {
		t.Errorf("the log is the person's own: %v", fi.Mode())
	}
	got := []string{}
	for _, e := range es {
		got = append(got, Line(e, *now, time.UTC))
	}
	want := []string{
		"Today 14:02   Plan the trip   Run commands   git status   Asked: allowed once   exit 0, 0.4 s",
		"Today 14:03   (stop key)   Stopped and paused; ended 1 program",
		"Today 14:04   A private chat   Run commands   git status   Standing grant",
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("line %d:\n got %q\nwant %q", i, got[i], want[i])
		}
	}
	if l := Line(es[0], now.Add(24*time.Hour), time.UTC); !strings.HasPrefix(l, "Yesterday 14:02") {
		t.Error(l)
	}
	if l := Line(es[0], now.Add(72*time.Hour), time.UTC); !strings.HasPrefix(l, "Fri 25 Dec 14:02") {
		t.Error(l)
	}
}

func TestTypedTextIsLeftOutWhenChosen(t *testing.T) {
	b, _ := book(t)
	must(t, b.Add(Entry{Title: "Plan the trip", Kind: "input", Act: "type", Typed: "hello world"}))
	b.LeaveTypedOut = true
	must(t, b.Add(Entry{Title: "Plan the trip", Kind: "input", Act: "type", Typed: "my password"}))
	es, _ := b.Read()
	if es[0].Typed != "hello world" || es[1].Typed != "" || es[1].TypedLen != 11 {
		t.Errorf("%+v", es)
	}
	raw, _ := os.ReadFile(b.Path)
	if strings.Contains(string(raw), "my password") {
		t.Error("the text is not in the file")
	}
	if l := Line(es[1], day0, time.UTC); !strings.Contains(l, "typed 11 characters") {
		t.Error(l)
	}
}

func TestTheLogIsKept30DaysAndCanBeCleared(t *testing.T) {
	b, now := book(t)
	must(t, b.Add(Entry{Event: "old"}))
	*now = now.Add(29 * 24 * time.Hour)
	must(t, b.Add(Entry{Event: "a month later"}))
	*now = now.Add(2 * 24 * time.Hour)
	must(t, b.Trim())
	es, _ := b.Read()
	if len(es) != 1 || es[0].Event != "a month later" {
		t.Fatalf("%+v", es)
	}
	b.Days = 1
	*now = now.Add(29 * 24 * time.Hour)
	must(t, b.Trim())
	if es, _ := b.Read(); len(es) != 0 {
		t.Error("kept as many days as chosen")
	}
	must(t, b.Add(Entry{Event: "x"}))
	must(t, b.Clear())
	if es, _ := b.Read(); len(es) != 0 {
		t.Error("cleared")
	}
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// An uninstall closes the log before it removes the state folder: a command that ends later, or the server's answer
// to bye, writes nothing, and the folder does not come back.
func TestAClosedLogWritesNothingAndMakesNoFolder(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "state")
	b := &Book{Path: filepath.Join(dir, "log.jsonl"), Days: 30}
	if err := b.Add(Entry{Event: "before"}); err != nil {
		t.Fatal(err)
	}
	b.Close()
	os.RemoveAll(dir)
	b.Add(Entry{From: "server", Event: "This computer was unpaired from Sleutel. Pair it again to use it."})
	b.Trim()
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Errorf("the state folder came back: %v", err)
	}
}
