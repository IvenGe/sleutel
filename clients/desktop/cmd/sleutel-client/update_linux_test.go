// The update notice in the client (P12): the tray menu shows it with Update, Open the release page and Not now;
// Update asks the client's own window first, downloads and checks the release, waits while Sleutel asks or works
// here, then puts the new version in place and ends this run so that it starts again; a refusal is said, and the
// client runs on as it was.
package main

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/update"
)

type updateWindow struct {
	mu        sync.Mutex
	yes       bool
	confirmed []ui.Confirmation
	notes     []string
}

func (w *updateWindow) Ask(context.Context, ui.Question) terms.Answer { return terms.No }
func (w *updateWindow) Confirm(_ context.Context, c ui.Confirmation) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.confirmed = append(w.confirmed, c)
	return w.yes
}
func (w *updateWindow) Notify(s string) { w.mu.Lock(); w.notes = append(w.notes, s); w.mu.Unlock() }
func (w *updateWindow) Status(string)   {}
func (w *updateWindow) said() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return strings.Join(w.notes, "\n")
}

type readyUpdate struct {
	next string
	put  int
}

func (r *readyUpdate) Put() (string, error) { r.put++; return r.next, nil }

func updateCore(t *testing.T) (*core, *updateWindow, *[]string) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, k := range []string{"XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"} {
		t.Setenv(k, "")
	}
	w := &updateWindow{}
	var opened []string
	d := &desk{asker: w, notify: w, open: func(a string) error { opened = append(opened, a); return nil }, windows: "own", close: func() {}}
	return newCore(d), w, &opened
}

func noticeItem(items []ui.MenuItem) *ui.MenuItem {
	for i := range items {
		if strings.HasSuffix(items[i].Label, " is available.") {
			return &items[i]
		}
	}
	return nil
}

func labels(items []ui.MenuItem) []string {
	var out []string
	for _, it := range items {
		out = append(out, it.Label)
	}
	return out
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("no %s", what)
		}
	}
}

func TestTheTrayMenuShowsTheNoticeAndUpdateAsksTheClientsOwnWindowFirst(t *testing.T) {
	c, w, opened := updateCore(t)
	if noticeItem(c.menu()) != nil {
		t.Fatal("no notice before a newer version is known")
	}
	n := &update.Notice{Version: "0.5.0", Text: "Sleutel client 0.5.0 is available.", Link: "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0", Update: true}
	c.setNotice(n)
	it := noticeItem(c.menu())
	if it == nil || strings.Join(labels(it.Children), "|") != "Update|Open the release page|Not now" {
		t.Fatalf("the notice in the tray: %+v", it)
	}
	it.Children[1].On()
	if len(*opened) != 1 || (*opened)[0] != n.Link {
		t.Errorf("Open the release page opens it: %v", *opened)
	}
	// Update, answered No in the client's own window: nothing is downloaded.
	fetched := 0
	ready := &readyUpdate{next: "/home/someone/.local/bin/sleutel-client"}
	c.up.fetch = func(_ context.Context, v string) (installable, error) {
		fetched++
		if v != "0.5.0" {
			t.Errorf("asked for %q", v)
		}
		return ready, nil
	}
	busy := 0
	c.up.busy = func() bool { busy++; return busy < 3 }
	c.up.every = time.Millisecond
	it.Children[0].On()
	waitFor(t, "question", func() bool { w.mu.Lock(); defer w.mu.Unlock(); return len(w.confirmed) == 1 })
	waitFor(t, "end of the update", func() bool { return !c.updating() })
	if fetched != 0 || ready.put != 0 {
		t.Errorf("No downloads nothing: %d %d", fetched, ready.put)
	}
	if q := w.confirmed[0]; q.Title != "Update Sleutel client to 0.5.0?" || q.Yes != "Update" || q.No != "Not now" || !strings.Contains(strings.Join(q.Lines, " "), "only when Sleutel's release key signed it") {
		t.Errorf("the question: %+v", q)
	}
	// Yes: it downloads, waits while Sleutel works here and says so, puts the new version in place and ends this run.
	w.yes = true
	noticeItem(c.menu()).Children[0].On()
	select {
	case <-c.quit:
	case <-time.After(5 * time.Second):
		t.Fatal("the run did not end for the new version")
	}
	if fetched != 1 || ready.put != 1 || c.startAfter() != ready.next {
		t.Errorf("fetched %d, put %d, starts %q", fetched, ready.put, c.startAfter())
	}
	for _, want := range []string{"Downloading Sleutel client 0.5.0 from GitHub…", update.WaitText, "Sleutel client 0.5.0 is installed. It starts again now."} {
		if !strings.Contains(w.said(), want) {
			t.Errorf("the client did not say %q: %s", want, w.said())
		}
	}
}

func TestARefusedUpdateIsSaidAndTheClientRunsOnAsItWas(t *testing.T) {
	c, w, _ := updateCore(t)
	w.yes = true
	c.setNotice(&update.Notice{Version: "0.5.0", Text: "Sleutel client 0.5.0 is available.", Link: "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0", Update: true})
	c.up.fetch = func(context.Context, string) (installable, error) { return nil, update.ErrNotSigned }
	c.up.busy = func() bool { return false }
	noticeItem(c.menu()).Children[0].On()
	waitFor(t, "refusal", func() bool { return strings.Contains(w.said(), update.NotSignedText) })
	waitFor(t, "end of the update", func() bool { return !c.updating() })
	select {
	case <-c.quit:
		t.Fatal("a refused update ends nothing")
	default:
	}
	if c.startAfter() != "" {
		t.Error("nothing starts after this run")
	}
	if it := noticeItem(c.menu()); it == nil || !strings.Contains(strings.Join(labels(it.Children), "|"), update.NotSignedText) {
		t.Errorf("the tray says why: %+v", it)
	}
	c.up.fetch = func(context.Context, string) (installable, error) { return nil, errors.New("disk full") }
	if _, err := c.updateNow(context.Background()); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "second end", func() bool { return !c.updating() })
}

func TestAClientItsPackageManagerInstalledSaysSoAndNotNowHidesTheNotice(t *testing.T) {
	c, _, _ := updateCore(t)
	c.setNotice(&update.Notice{Version: "0.5.0", Text: "Sleutel client 0.5.0 is available.", Link: "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0", Why: update.PackagedText})
	it := noticeItem(c.menu())
	if it == nil || strings.Join(labels(it.Children), "|") != update.PackagedText+"|Open the release page|Not now" || it.Children[0].On != nil {
		t.Fatalf("a client it cannot replace says why, without Update: %+v", it)
	}
	if _, err := c.updateNow(context.Background()); err == nil {
		t.Error("Update is refused where the notice offers none")
	}
	it.Children[2].On()
	if noticeItem(c.menu()) != nil {
		t.Error("Not now hides the notice")
	}
	if c.updateView() != nil {
		t.Error("and the Terms page's")
	}
}
