//go:build windows && wintest

// Tested only on windows-latest (tag wintest): the DPAPI-protected keys, the named mutex, the watch of the state
// folder and the Run key (DESIGN device-control §6.3).
package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sleutel/client/internal/terms"
)

func winTestPaths(t *testing.T) Paths {
	dir := t.TempDir()
	return Paths{Home: dir, Config: filepath.Join(dir, "Roaming", "Sleutel client"), State: filepath.Join(dir, "Local", "Sleutel client"),
		Install: filepath.Join(dir, "Local", "Programs", "Sleutel client"), Program: filepath.Join(dir, "Local", "Programs", "Sleutel client", "sleutel-client.exe")}
}

func TestDPAPIKeepsTheKeysForThisUserAlone(t *testing.T) {
	p := winTestPaths(t)
	k := OpenKeyring(p.Config)
	if err := k.Set(DeviceKey, []byte("key bytes")); err != nil {
		t.Fatal(err)
	}
	if got, err := k.Get(DeviceKey); err != nil || string(got) != "key bytes" {
		t.Fatalf("Get = %q, %v", got, err)
	}
	b, _ := os.ReadFile(filepath.Join(p.Config, "device-key.dpapi"))
	if len(b) == 0 || string(b) == "key bytes" {
		t.Errorf("the file holds %d bytes, not protected", len(b))
	}
}

func TestOneRunPerUser(t *testing.T) {
	p := winTestPaths(t)
	l, err := Lock(p)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Lock(p); !errors.Is(err, ErrRunning) {
		t.Errorf("a second Lock: %v, want ErrRunning", err)
	}
	l.Close()
	l2, err := Lock(p)
	if err != nil {
		t.Fatalf("Lock after the first ended: %v", err)
	}
	l2.Close()
}

func TestTheWatchSeesAWriteTheClientDidNotMake(t *testing.T) {
	p := winTestPaths(t)
	st := Open(p, OpenKeyring(p.Config))
	if err := st.Save(State{Terms: terms.Defaults()}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	seen := make(chan string, 4)
	if err := st.Watch(ctx, func(why string) { seen <- why }); err != nil {
		t.Fatal(err)
	}
	if err := st.Save(State{Terms: terms.Defaults()}); err != nil {
		t.Fatal(err)
	}
	select {
	case w := <-seen:
		t.Fatalf("the client's own write was taken for another program's: %s", w)
	case <-time.After(500 * time.Millisecond):
	}
	os.WriteFile(filepath.Join(p.Config, "terms.json"), []byte(`{"state":{},"mac":"00"}`), 0o600)
	select {
	case w := <-seen:
		if w != ChangedText {
			t.Errorf("said %q", w)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a write of another program was not seen")
	}
}

func TestTheRunKeyStartsTheInstalledProgramAndIsRemoved(t *testing.T) {
	before := StartsAtSignIn()
	p := winTestPaths(t)
	if err := SetStartAtSignIn(p, true); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if before != "" {
			t.Logf("the runner had a Run value already: %q", before)
		}
	}()
	if got := StartsAtSignIn(); got != RunValue(p.Program) {
		t.Errorf("Run value %q", got)
	}
	if err := SetStartAtSignIn(p, false); err != nil || StartsAtSignIn() != "" {
		t.Errorf("after removal: %v %q", err, StartsAtSignIn())
	}
	if err := SetStartAtSignIn(p, false); err != nil {
		t.Errorf("a second removal: %v", err)
	}
}
