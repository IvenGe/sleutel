//go:build linux

package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// The tests that run commands in this process need this program to serve as a command's sentinel, as the client does.
func TestMain(m *testing.M) {
	shell.Init()
	os.Exit(m.Run())
}

// An asker that notes whether Sleutel ran something here whenever the client's window would ask.
type busyAsker struct {
	mu   sync.Mutex
	busy []bool
	now  func() bool
}

func (a *busyAsker) Ask(context.Context, ui.Question) terms.Answer { return terms.No }
func (a *busyAsker) Confirm(_ context.Context, c ui.Confirmation) bool {
	a.mu.Lock()
	a.busy = append(a.busy, a.now())
	a.mu.Unlock()
	return false
}

// A new pairing is a widening (§2.8.3): its window does not open while Sleutel runs a command here.
func TestThePairingWindowDoesNotOpenWhileSleutelRunsACommandHere(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, k := range []string{"XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"} {
		t.Setenv(k, "")
	}
	who := &busyAsker{}
	d := &desk{asker: who, notify: ui.None{}, open: printAddress, windows: "own", close: func() {}}
	c := newCore(d)
	who.now = c.runner.Running
	c.runner.Shell, c.runner.Scope = "/bin/sh", func() bool { return false }
	f := terms.Defaults()
	n := time.Now().UnixMilli()
	f.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: n, Until: n + 3600e3}
	c.st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := c.a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer func() {
		c.runner.StopAll()
		// The agent writes the job's end to the log once its command stopped: the home goes only after that.
		for end := time.Now().Add(5 * time.Second); strings.Contains(c.a.Status(), "running a command") && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		}
	}()
	c.a.Jobs([]proto.Job{{ID: "j-pairaaaaaa01", Chat: proto.Chat{ID: "c1", Title: "t"}, Created: n, Expires: n + 120e3, Act: proto.Act{Do: "run", Command: "sleep 3", Timeout: 10}}})
	for end := time.Now().Add(5 * time.Second); !c.runner.Running() && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
	}
	_, err := c.pair(ctx, []string{"https://other.example.org/#pair=ABCD-EFGH"}, func(string) {})
	if !errors.Is(err, terms.ErrBusy) {
		t.Errorf("pairing while a command runs: %v", err)
	}
	who.mu.Lock()
	defer who.mu.Unlock()
	if len(who.busy) > 0 {
		t.Errorf("the pairing window opened while Sleutel ran a command here: %v", who.busy)
	}
}

// The Terms page's one-use address never stands in a program's arguments, which every user of the computer can read
// in /proc: the browser is given a file of this person's own that leads to it.
func TestTheTermsPageAddressIsNotInTheBrowsersArguments(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "args")
	os.WriteFile(filepath.Join(dir, "xdg-open"), []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > "+log+"\ncat \"${1#file://}\" > "+log+".file\nstat -c %a \"${1#file://}\" > "+log+".mode\n"), 0o755)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	address := "http://127.0.0.1:41234/?t=0123456789abcdef0123456789abcdef"
	if err := browser(address); err != nil {
		t.Fatal(err)
	}
	var args []byte
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if b, err := os.ReadFile(log + ".mode"); err == nil && len(b) > 0 {
			args, _ = os.ReadFile(log)
			break
		}
	}
	if strings.Contains(string(args), "0123456789abcdef") || len(args) == 0 {
		t.Errorf("the browser was given %q", args)
	}
	page, _ := os.ReadFile(log + ".file")
	mode, _ := os.ReadFile(log + ".mode")
	if !strings.Contains(string(page), address) || strings.TrimSpace(string(mode)) != "600" {
		t.Errorf("the file it opens: mode %s, %q", mode, page)
	}
}
