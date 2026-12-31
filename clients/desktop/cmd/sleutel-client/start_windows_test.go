//go:build windows && wintest

// Tested only on windows-latest (tag wintest), whose jobs run elevated: a release build refuses to start there with
// the design's text, and only a build with the test hook, started for a test, may (DESIGN device-control §2.7, §6.6).
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/winsec"
)

func build(t *testing.T, tags ...string) string {
	t.Helper()
	exe := filepath.Join(t.TempDir(), "sleutel-client.exe")
	args := []string{"build", "-o", exe}
	if len(tags) > 0 {
		args = append(args, "-tags", strings.Join(tags, ","))
	}
	out, err := exec.Command("go", append(args, ".")...).CombinedOutput()
	if err != nil {
		t.Fatalf("go build: %v\n%s", err, out)
	}
	return exe
}

func TestAReleaseBuildRefusesToStartElevated(t *testing.T) {
	if winsec.MayStart(winsec.ReadToken()) {
		t.Skip("this runner does not run elevated, so the refusal cannot be seen here")
	}
	exe := build(t)
	for _, args := range [][]string{{"version"}, {}} {
		cmd := exec.Command(exe, args...)
		cmd.Env = append(os.Environ(), "SLEUTEL_CLIENT_TESTHOOK="+t.TempDir())
		out, err := cmd.CombinedOutput()
		if err == nil || !strings.Contains(string(out), agent.RootText) {
			t.Errorf("%v: err %v, output %q: a release build started elevated", args, err, out)
		}
	}
	hooked := build(t, "sleutel_testhooks")
	cmd := exec.Command(hooked, "version")
	cmd.Env = append(os.Environ(), "SLEUTEL_CLIENT_TESTHOOK="+t.TempDir())
	if out, err := cmd.CombinedOutput(); err != nil || !strings.Contains(string(out), "sleutel-client ") {
		t.Errorf("the test hook's build, started for a test: err %v, output %q", err, out)
	}
	cmd = exec.Command(hooked, "version")
	if out, err := cmd.CombinedOutput(); err == nil {
		t.Errorf("the test hook's build started elevated without a test: %q", out)
	}
}

func TestASecondRunEndsAtOnce(t *testing.T) {
	if !winsec.MayStart(winsec.ReadToken()) {
		t.Skip("elevated here: the client refuses to start, so its mutex is tested in internal/store")
	}
	exe := build(t)
	out, err := exec.Command(exe).CombinedOutput()
	if err != nil || !strings.Contains(string(out), NotYetText) {
		t.Errorf("err %v, output %q", err, out)
	}
}
