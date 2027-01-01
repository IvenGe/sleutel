package store

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/terms"
)

func paths(t *testing.T) Paths {
	home := t.TempDir()
	return PathsFor(home, map[string]string{})
}

func withCommands(scope string) State {
	s := State{Terms: terms.Defaults(), Pairing: &Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}}
	s.Terms.Terms.Commands = terms.Grant{Scope: scope}
	return s
}

func TestThePathsOfLinux(t *testing.T) {
	p := PathsFor("/home/you", map[string]string{})
	if p.Config != "/home/you/.config/sleutel-client" || p.State != "/home/you/.local/state/sleutel-client" || p.Log() != "/home/you/.local/state/sleutel-client/log.jsonl" ||
		p.Autostart != "/home/you/.config/autostart/sleutel-client.desktop" || p.DesktopFile != "/home/you/.local/share/applications/io.github.ivenge.sleutel.desktop" {
		t.Errorf("%+v", p)
	}
	q := PathsFor("/home/you", map[string]string{"XDG_CONFIG_HOME": "/c", "XDG_STATE_HOME": "/s", "XDG_DATA_HOME": "/d"})
	if q.Config != "/c/sleutel-client" || q.State != "/s/sleutel-client" || q.DesktopFile != "/d/applications/io.github.ivenge.sleutel.desktop" {
		t.Errorf("%+v", q)
	}
}

func TestTheTermsAreKeptWithTheirMAC(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	got, why, err := st.Load()
	if err != nil || why != "" || got.Pairing != nil || got.Terms.Terms.Commands.Scope != terms.Off {
		t.Fatalf("a first start: everything off, not paired: %+v %q %v", got, why, err)
	}
	want := withCommands(terms.Ask)
	if err := st.Save(want); err != nil {
		t.Fatal(err)
	}
	got, why, err = st.Load()
	if err != nil || why != "" || got.Terms.Terms.Commands.Scope != terms.Ask || got.Pairing.Device != want.Pairing.Device {
		t.Fatalf("%+v %q %v", got, why, err)
	}
	if fi, _ := os.Stat(filepath.Join(p.Config, "terms.json")); fi.Mode().Perm() != 0o600 {
		t.Errorf("the terms file is the person's own: %v", fi.Mode())
	}
}

// When Files last wrote without a question is kept with the terms, under their MAC: a grant of some commands set before
// it asks (PROTOCOL.md, Deciding, job.filesWrote). A file another program changed keeps none, and turns everything off.
func TestWhenFilesLastWroteWithoutAQuestionIsKeptUnderTheMAC(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	want := withCommands(terms.Ask)
	want.FilesWrote = 1766648000000
	if err := st.Save(want); err != nil {
		t.Fatal(err)
	}
	if got, why, err := st.Load(); err != nil || why != "" || got.FilesWrote != want.FilesWrote {
		t.Fatalf("%+v %q %v", got.FilesWrote, why, err)
	}
	f := filepath.Join(p.Config, "terms.json")
	b, _ := os.ReadFile(f)
	os.WriteFile(f, bytes.Replace(b, []byte(`1766648000000`), []byte(`1766640000000`), 1), 0o600)
	got, why, _ := st.Load()
	if why != changedText || got.FilesWrote != 0 {
		t.Errorf("an earlier time written by another program: %d %q", got.FilesWrote, why)
	}
	offAndPaused(t, got)
}

const changedText = "The Sleutel client's terms were changed by another program, so everything is off and Sleutel is paused. Set the terms again if that was you."

func offAndPaused(t *testing.T, s State) {
	t.Helper()
	for _, k := range terms.Kinds {
		if s.Terms.Terms.Of(k).Scope != terms.Off {
			t.Errorf("%s is %s", k, s.Terms.Terms.Of(k).Scope)
		}
	}
	if !s.Terms.Terms.Paused {
		t.Error("paused")
	}
}

func TestATermsFileChangedByAnotherProgramTurnsEverythingOffAndPausesAndAMACThatDoesNotMatchToo(t *testing.T) {
	edits := map[string]func(b []byte) []byte{
		"another scope": func(b []byte) []byte { return bytes.Replace(b, []byte(`"scope":"ask"`), []byte(`"scope":"allow"`), 1) },
		"another MAC": func(b []byte) []byte {
			var x map[string]any
			json.Unmarshal(b, &x)
			x["mac"] = strings.Repeat("0", 64)
			out, _ := json.Marshal(x)
			return out
		},
		"no MAC":   func(b []byte) []byte { return bytes.Replace(b, []byte(`"mac":`), []byte(`"nomac":`), 1) },
		"not JSON": func(b []byte) []byte { return []byte("{") },
	}
	for name, edit := range edits {
		p := paths(t)
		st := Open(p, FileKeyring(p.Config))
		if err := st.Save(withCommands(terms.Ask)); err != nil {
			t.Fatal(err)
		}
		f := filepath.Join(p.Config, "terms.json")
		b, _ := os.ReadFile(f)
		os.WriteFile(f, edit(b), 0o600)
		got, why, err := st.Load()
		if err != nil || why != changedText {
			t.Errorf("%s: %q %v", name, why, err)
		}
		offAndPaused(t, got)
		if name == "not JSON" {
			if got.Pairing != nil {
				t.Error("nothing can be read of a file that is not JSON")
			}
		} else if got.Pairing == nil || got.Pairing.Device != "pd-k3m9q2x7v1c8a4tz" {
			t.Errorf("%s: the pairing stays where it can be read, so that the device can still be unpaired: %+v", name, got.Pairing)
		}
	}
	// A terms file that is gone, after the client kept one.
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	st.Save(withCommands(terms.Ask))
	os.Remove(filepath.Join(p.Config, "terms.json"))
	got, why, _ := st.Load()
	if why != changedText {
		t.Errorf("a missing file: %q", why)
	}
	offAndPaused(t, got)
}

// The watch sees every write the client did not make, also one whose MAC holds (a program that read the MAC key).
func TestTheWatchSeesAWriteWhileRunning(t *testing.T) {
	p := paths(t)
	kr := FileKeyring(p.Config)
	st := Open(p, kr)
	if err := st.Save(withCommands(terms.Ask)); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	seen := make(chan string, 10)
	if err := st.Watch(ctx, func(why string) { seen <- why }); err != nil {
		t.Fatal(err)
	}
	// The client's own writes are its own.
	for i := 0; i < 3; i++ {
		if err := st.Save(withCommands(terms.Off)); err != nil {
			t.Fatal(err)
		}
	}
	select {
	case why := <-seen:
		t.Fatalf("the client's own write: %q", why)
	case <-time.After(300 * time.Millisecond):
	}
	// Another program writes terms whose MAC holds.
	key, err := kr.Get("terms-mac")
	if err != nil {
		t.Fatal(err)
	}
	s := withCommands(terms.Allow)
	body, _ := json.Marshal(s)
	m := hmac.New(sha256.New, key)
	m.Write(body)
	forged, _ := json.Marshal(map[string]any{"state": json.RawMessage(body), "mac": hex.EncodeToString(m.Sum(nil))})
	os.WriteFile(filepath.Join(p.Config, "terms.json"), forged, 0o600)
	select {
	case why := <-seen:
		if why != changedText {
			t.Errorf("%q", why)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the watch did not see the write")
	}
	if _, why, _ := st.Load(); why != "" {
		t.Errorf("the forged file has a MAC that holds; only the watch could tell: %q", why)
	}
	os.Remove(filepath.Join(p.Config, "terms.json"))
	select {
	case <-seen:
	case <-time.After(3 * time.Second):
		t.Fatal("the watch did not see the file go")
	}
}

func TestWithoutAKeyringTheKeyIsAFileOnlyThisUserCanRead(t *testing.T) {
	p := paths(t)
	kr := FileKeyring(p.Config)
	if _, err := kr.Get("device-key"); !errors.Is(err, ErrNoSecret) {
		t.Errorf("none yet: %v", err)
	}
	if err := kr.Set("device-key", []byte("secret bytes")); err != nil {
		t.Fatal(err)
	}
	if b, err := kr.Get("device-key"); err != nil || string(b) != "secret bytes" {
		t.Errorf("%q %v", b, err)
	}
	fi, err := os.Stat(filepath.Join(p.Config, "key.pem"))
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Errorf("key.pem of mode 0600: %v %v", fi, err)
	}
	if di, _ := os.Stat(p.Config); di.Mode().Perm() != 0o700 {
		t.Errorf("the folder is the person's own: %v", di.Mode())
	}
	if kr.Kind() != "file" || KeyringText(kr) != "Your desktop has no keyring, so the key is a file. A backup of your home folder holds it." {
		t.Error(KeyringText(kr))
	}
	if err := kr.Delete("device-key"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(p.Config, "key.pem")); !os.IsNotExist(err) {
		t.Error("deleted")
	}
}

func TestTheRunningMark(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	if _, ok := st.Marked(); ok {
		t.Error("no mark")
	}
	st.Mark("j-aaaaaaaaaaaa")
	if j, ok := st.Marked(); !ok || j != "j-aaaaaaaaaaaa" {
		t.Errorf("%q %v", j, ok)
	}
	st.Unmark()
	if _, ok := st.Marked(); ok {
		t.Error("gone")
	}
}

func TestOneClientPerUser(t *testing.T) {
	p := paths(t)
	first, err := Lock(p)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Lock(p); !errors.Is(err, ErrRunning) {
		t.Errorf("a second one: %v", err)
	}
	first.Close()
	again, err := Lock(p)
	if err != nil {
		t.Errorf("after the first ended: %v", err)
	}
	again.Close()
}

func TestTheDesktopFilesAndUninstall(t *testing.T) {
	p := paths(t)
	if err := WriteDesktopFiles(p, "/opt/sleutel client/sleutel-client", true); err != nil {
		t.Fatal(err)
	}
	d, _ := os.ReadFile(p.DesktopFile)
	a, _ := os.ReadFile(p.Autostart)
	if !strings.Contains(string(d), "Exec=\"/opt/sleutel client/sleutel-client\"\n") || !strings.Contains(string(d), "Name=Sleutel client\n") || !strings.Contains(string(a), "X-GNOME-Autostart-enabled=true") {
		t.Errorf("%s\n%s", d, a)
	}
	if err := WriteDesktopFiles(p, "/opt/sleutel-client", false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(p.Autostart); !os.IsNotExist(err) {
		t.Error("Start the client when I sign in turned off removes the autostart file")
	}
	kr := FileKeyring(p.Config)
	st := Open(p, kr)
	st.Save(withCommands(terms.Ask))
	kr.Set("device-key", []byte("k"))
	os.MkdirAll(p.State, 0o700)
	os.WriteFile(p.Log(), []byte("{}\n"), 0o600)
	WriteDesktopFiles(p, "/opt/sleutel-client", true)
	left := st.Remove()
	for _, f := range []string{p.Config, p.State, p.DesktopFile, p.Autostart} {
		if _, err := os.Stat(f); !os.IsNotExist(err) {
			t.Errorf("%s is still there", f)
		}
	}
	if len(left) != 0 {
		t.Errorf("nothing left: %v", left)
	}
}

// Uninstall removes the client's folders while it still runs: its own watch must not read that as another program's
// change and write its terms again, and nothing it saves afterwards may bring the folders back.
func TestRemoveLeavesNothingBehindWhileTheClientRuns(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	if err := st.Save(withCommands(terms.Ask)); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	seen := make(chan string, 10)
	if err := st.Watch(ctx, func(why string) { seen <- why; st.Save(State{Terms: terms.Defaults().Off()}) }); err != nil {
		t.Fatal(err)
	}
	if left := st.Remove(); len(left) != 0 {
		t.Fatalf("left %v", left)
	}
	select {
	case why := <-seen:
		t.Errorf("the watch took the removal for another program's change: %s", why)
	case <-time.After(300 * time.Millisecond):
	}
	st.Save(withCommands(terms.Off))
	st.Mark("j-aaaaaaaaaaaa")
	for _, d := range []string{p.Config, p.State} {
		if _, err := os.Stat(d); !os.IsNotExist(err) {
			t.Errorf("%s is back after the removal", d)
		}
	}
}
