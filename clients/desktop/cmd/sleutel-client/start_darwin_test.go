//go:build darwin && mactest

// The start check of the Mac client on a real Mac (tested only on macos-latest, clients/ci/macos-tests.yml): a release
// build refuses to start as root, with the design's text, and starts as the person.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"sleutel/client/internal/agent"
)

func TestAReleaseBuildRefusesToStartAsRoot(t *testing.T) {
	exe := filepath.Join(t.TempDir(), "sleutel-client")
	build := exec.Command("go", "build", "-trimpath", "-o", exe, ".")
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	if out, err := exec.Command(exe, "version").CombinedOutput(); err != nil || !strings.Contains(string(out), "darwin") {
		t.Fatalf("as the person: %v\n%s", err, out)
	}
	if exec.Command("sudo", "-n", "true").Run() != nil {
		t.Skip("sudo asks for a password here: the root start is on the owner's checklist")
	}
	out, err := exec.Command("sudo", "-n", exe, "version").CombinedOutput()
	if err == nil || !strings.Contains(string(out), agent.RootText) {
		t.Errorf("as root: %v\n%s", err, out)
	}
	// sudo -u keeps root as the real group of some setups; a setuid copy has root as its effective user only: both
	// are refused by the same check (app.MacMayStart), which the pure tests read.
}
