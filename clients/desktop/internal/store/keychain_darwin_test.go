//go:build darwin && mactest

// The Keychain of a real Mac (tested only on macos-latest, clients/ci/macos-tests.yml): the client's terms are a
// generic password of its service, sealed with their MAC, and no terms file is written; the keys are items too; a
// change of the item that the client did not make turns everything off; Remove takes every item. The items are made
// under a service of the test's own, so a run on a person's Mac never touches their client's.
package store

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/terms"
)

func TestTheKeychainItemOfTheTerms(t *testing.T) {
	keychainService = "Sleutel client test " + strconv.Itoa(os.Getpid())
	defer func() { keychainService = KeychainService }()
	k, err := MacKeychain()
	if err != nil {
		t.Skipf("this Mac gives the client no Keychain (%v): the client keeps its keys in files, and the Terms page says so", err)
	}
	p := MacPathsFor(t.TempDir(), os.TempDir())
	s := Open(p, k)
	defer s.Remove()
	if s.Doc == nil {
		t.Fatal("with the Keychain the terms are a Keychain item")
	}
	st, why, err := s.Load()
	if err != nil || why != "" {
		t.Fatalf("a first start: %v %q", err, why)
	}
	st.Terms.Terms.Commands = terms.Grant{Scope: terms.Ask}
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(p.Config, "terms.json")); !os.IsNotExist(err) {
		t.Errorf("a terms file was written: %v", err)
	}
	out, err := exec.Command("/usr/bin/security", "find-generic-password", "-s", keychainService, "-a", TermsItem).CombinedOutput()
	if err != nil || !strings.Contains(string(out), `"svce"<blob>="`+keychainService+`"`) {
		t.Errorf("security find-generic-password does not list the item: %v\n%s", err, out)
	}
	got, why, err := s.Load()
	if err != nil || why != "" || got.Terms.Terms.Of(terms.Commands).Scope != terms.Ask {
		t.Fatalf("read back: %v %q %+v", err, why, got.Terms.Terms)
	}
	// Another program changes the item (here the security tool; macOS may ask the person first, which no one answers on
	// a runner, so it gets 20 seconds): the MAC does not hold, so everything is off and the client pauses.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(ctx, "/usr/bin/security", "add-generic-password", "-U", "-s", keychainService, "-a", TermsItem, "-w", `{"state":{},"mac":"00"}`).CombinedOutput(); err != nil {
		t.Logf("the security tool could not change the item (%v: %s): the change is not tried", err, out)
	} else if _, why, _ := s.Load(); why != ChangedText {
		t.Errorf("a changed item: %q", why)
	}
	if left := s.Remove(); len(left) != 0 {
		t.Errorf("left: %v", left)
	}
	if _, err := exec.Command("/usr/bin/security", "find-generic-password", "-s", keychainService, "-a", TermsItem).CombinedOutput(); err == nil {
		t.Error("the item is still there after Remove")
	}
}
