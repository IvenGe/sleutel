//go:build windows && wintest

// Tested only on windows-latest (tag wintest), whose jobs run elevated: a release build refuses to start there with
// the design's text, and only a build with the test hook, started for a test, may (DESIGN device-control §2.7, §6.6);
// a second run ends at once; the socket of the command line answers a process of this same user.
package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/store"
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
	// This test holds the one run of this user: the program finds it, asks it to show its window, and ends.
	lock, err := store.Lock(store.Default())
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	out, err := exec.Command(exe).CombinedOutput()
	if err == nil || !strings.Contains(string(out), "Sleutel client is already running") {
		t.Errorf("err %v, output %q", err, out)
	}
}

func TestTheSocketAnswersAProcessOfThisUser(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.sock")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	end, err := listen(ctx, path, func(_ context.Context, r request, line func(string)) (string, error) {
		line("a line")
		return "done: " + r.Do, nil
	})
	if err != nil {
		t.Fatalf("a Unix socket on this Windows: %v", err)
	}
	defer end()
	var lines []string
	text, err := call(path, request{Do: "terms-show"}, func(s string) { lines = append(lines, s) })
	if err != nil || text != "done: terms-show" || len(lines) != 1 {
		t.Errorf("text %q, lines %q, err %v: the other end is this user's own process, read by its token", text, lines, err)
	}
}
