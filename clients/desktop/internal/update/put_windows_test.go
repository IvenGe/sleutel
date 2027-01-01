//go:build windows && wintest

// On a real Windows (windows-latest, the tag wintest; clients/ci/client-release.yml runs it): Update renames the exe of
// a program that is running, puts the new one in its place, and the next start deletes the old file once the program
// that ran from it has ended. The running program is a copy of this test binary, started to wait, so Windows holds its
// file as it holds a running client's: it refuses to write over it or delete it, and lets it be renamed.
package update

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestHelperWaits is the running program of the test below; it only waits, and does nothing on a plain test run.
func TestHelperWaits(t *testing.T) {
	if os.Getenv("SLEUTEL_UPDATE_TEST_WAIT") == "" {
		t.Skip("the running program of TestOnARealWindowsTheRunningExeIsRenamedReplacedAndDeletedOnceItEnded")
	}
	time.Sleep(60 * time.Second)
}

func TestOnARealWindowsTheRunningExeIsRenamedReplacedAndDeletedOnceItEnded(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(self)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	exe := filepath.Join(dir, "sleutel-client.exe")
	if err := os.WriteFile(exe, b, 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestHelperWaits$")
	cmd.Env = append(os.Environ(), "SLEUTEL_UPDATE_TEST_WAIT=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	ended := false
	end := func() {
		if !ended {
			cmd.Process.Kill()
			cmd.Wait()
			ended = true
		}
	}
	t.Cleanup(end)
	time.Sleep(time.Second)
	if err := os.WriteFile(exe, []byte("over it"), 0o755); err == nil {
		t.Fatal("Windows let the file of a running program be written over, so this test shows nothing")
	}

	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-windows-amd64.zip": zipOf(t, map[string][]byte{"sleutel-client.exe": []byte("MZ the new program")})}, nil)
	tg, _ := TargetOf("windows", exe)
	in := &Installer{Current: "0.4.0", OS: "windows", Arch: "amd64", Target: tg}
	next, err := install(in, "0.5.0")
	if err != nil {
		t.Fatalf("Update of a running exe: %v", err)
	}
	if next != exe {
		t.Errorf("the program started after the update: %q", next)
	}
	if got, _ := os.ReadFile(exe); string(got) != "MZ the new program" {
		t.Errorf("the new exe has the client's name: %q", got)
	}
	old := filepath.Join(dir, OldExe)
	if got, _ := os.ReadFile(old); len(got) != len(b) {
		t.Errorf("the running exe was renamed to %s, whole", OldExe)
	}

	// While the old program still runs, the next start cannot delete its file: it tries again, and leaves it.
	RemoveLeftover(tg, 10*time.Millisecond)
	if _, err := os.Stat(old); err != nil {
		t.Errorf("the old exe of a program that still runs: %v", err)
	}
	// Once it has ended, the next start deletes it.
	end()
	RemoveLeftover(tg, 500*time.Millisecond)
	if got := namesIn(dir); strings.Join(got, " ") != "sleutel-client.exe" {
		t.Errorf("after the next start the folder holds %v", got)
	}
}
