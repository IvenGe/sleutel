//go:build linux

package main

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/terms"
)

const nobody = 65534

// build makes the client in a folder every user can read, as the tests run it as an unprivileged user.
func build(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "slt-bin-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	os.Chmod(dir, 0o755)
	bin := filepath.Join(dir, "sleutel-client")
	cmd := exec.Command("go", "build", "-o", bin, ".")
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOTOOLCHAIN=local")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	return bin
}

// asNobody runs the client as an unprivileged user with a home folder of its own.
type person struct{ home, runtime string }

func newPerson(t *testing.T) person {
	t.Helper()
	if os.Geteuid() != 0 {
		t.Skip("these tests start the client as another user, which needs root")
	}
	if _, err := exec.LookPath("setpriv"); err != nil {
		t.Skip("no setpriv")
	}
	home, _ := os.MkdirTemp("", "slt-home-")
	rt, _ := os.MkdirTemp("", "slt-rt-")
	t.Cleanup(func() { os.RemoveAll(home); os.RemoveAll(rt) })
	for _, d := range []string{home, rt} {
		os.Chown(d, nobody, nobody)
		os.Chmod(d, 0o700)
	}
	return person{home, rt}
}

func (p person) command(bin string, args ...string) *exec.Cmd {
	cmd := exec.Command("setpriv", append([]string{"--reuid=65534", "--regid=65534", "--clear-groups", bin}, args...)...)
	cmd.Env = []string{"HOME=" + p.home, "XDG_RUNTIME_DIR=" + p.runtime, "PATH=/usr/bin:/bin", "LANG=C.UTF-8"}
	return cmd
}

func TestRefusesToStartAsRoot(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("run as root to see the client refuse")
	}
	bin := build(t)
	// A home folder of the test's own and a time limit: should the refusal ever be missing, the client that starts
	// writes nothing in root's home and does not keep the test waiting.
	home := t.TempDir()
	for _, args := range [][]string{nil, {"version"}, {"pair", "https://sleutel.example.org/#pair=K7Q4-M2XD"}} {
		var out bytes.Buffer
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, bin, args...)
		cmd.Env = []string{"HOME=" + home, "XDG_RUNTIME_DIR=" + home, "PATH=/usr/bin:/bin", "SLEUTEL_CLIENT_NO_UPDATE_CHECK=1"}
		cmd.Stdout, cmd.Stderr = &out, &out
		err := cmd.Run()
		if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 || strings.TrimSpace(out.String()) != agent.RootText {
			t.Errorf("%v: %v %q", args, err, out.String())
		}
	}
}

// Root's group, or a capability kept, gives every command the same rights: the client refuses those too.
func TestRefusesToStartWithRootsGroupOrACapability(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("run as root to start the client with root's group")
	}
	if _, err := exec.LookPath("setpriv"); err != nil {
		t.Skip("no setpriv")
	}
	bin := build(t)
	home := t.TempDir()
	os.Chmod(home, 0o777)
	for _, as := range [][]string{
		{"--reuid=65534", "--regid=0", "--clear-groups"},
		{"--reuid=65534", "--regid=65534", "--groups=0"},
		{"--reuid=65534", "--regid=65534", "--clear-groups", "--inh-caps=+dac_override", "--ambient-caps=+dac_override"},
	} {
		var out bytes.Buffer
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, "setpriv", append(as, "--", bin, "version")...)
		cmd.Env = []string{"HOME=" + home, "XDG_RUNTIME_DIR=" + home, "PATH=/usr/bin:/bin", "SLEUTEL_CLIENT_NO_UPDATE_CHECK=1"}
		cmd.Stdout, cmd.Stderr = &out, &out
		err := cmd.Run()
		if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 || strings.TrimSpace(out.String()) != agent.RootText {
			t.Errorf("setpriv %v: %v %q", as, err, out.String())
		}
	}
}

func TestASecondStartShowsTheFirstOnesWindowAndEnds(t *testing.T) {
	bin := build(t)
	p := newPerson(t)
	first := p.command(bin)
	var firstOut bytes.Buffer
	first.Stdout, first.Stderr = &firstOut, &firstOut
	if err := first.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { first.Process.Kill(); first.Wait() })
	sock := filepath.Join(p.runtime, "sleutel-client.sock")
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if _, err := os.Stat(sock); err == nil {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("the first start does not listen: %s", firstOut.String())
		}
	}
	if fi, _ := os.Stat(sock); fi.Mode().Perm()&0o077 != 0 {
		t.Errorf("only this user may talk to the client: %v", fi.Mode())
	}
	// Another user (root, here) gets no answer: the socket serves only the user whose client it is.
	if text, err := call(sock, request{Do: "show"}, nil); err == nil || text != "" {
		t.Errorf("another user was answered: %q %v", text, err)
	}
	time.Sleep(200 * time.Millisecond)
	if strings.Contains(firstOut.String(), "started again") {
		t.Fatal("another user's request was carried out")
	}
	second := p.command(bin)
	out, err := second.CombinedOutput()
	if err != nil || strings.TrimSpace(string(out)) != "Sleutel client is already running. Its window was brought to the front." {
		t.Fatalf("%v %q", err, out)
	}
	for end := time.Now().Add(5 * time.Second); !strings.Contains(firstOut.String(), "Sleutel client was started again; this is its window."); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("the first one shows its window: %q", firstOut.String())
		}
	}
	if !strings.Contains(firstOut.String(), agent.NotPairedText) {
		t.Errorf("a client that is not paired says how to pair: %q", firstOut.String())
	}
	first.Process.Signal(syscall.SIGTERM)
	if err := first.Wait(); err != nil {
		t.Errorf("it ends at SIGTERM: %v", err)
	}
}

func TestTheTermsCommandCanOnlyNarrow(t *testing.T) {
	bin := build(t)
	p := newPerson(t)
	run := func(args ...string) (string, int) {
		out, err := p.command(bin, args...).CombinedOutput()
		code := 0
		if ee, ok := err.(*exec.ExitError); ok {
			code = ee.ExitCode()
		}
		return strings.TrimSpace(string(out)), code
	}
	if out, code := run("terms", "commands", "ask"); code != 1 || out != "Widen the terms in the client's window." {
		t.Errorf("%d %q", code, out)
	}
	if out, code := run("terms"); code != 0 || !strings.Contains(out, "Run commands                 Off") {
		t.Errorf("%d %q", code, out)
	}
	if out, code := run("pause"); code != 0 || !strings.Contains(out, "paused") {
		t.Errorf("%d %q", code, out)
	}
	if out, code := run("resume"); code != 1 || out != "Widen the terms in the client's window." {
		t.Errorf("%d %q", code, out)
	}
	if out, code := run("log"); code != 0 || !strings.Contains(out, "Paused (from the command line)") {
		t.Errorf("the log has it: %d %q", code, out)
	}
	if out, code := run("version"); code != 0 || !strings.HasPrefix(out, "sleutel-client 0.1.0") {
		t.Errorf("%d %q", code, out)
	}
}

func TestTermsArgumentsReadAsNarrowings(t *testing.T) {
	now := time.Date(2026, 12, 25, 9, 0, 0, 0, time.Local).UnixMilli()
	cur := terms.Defaults()
	cur.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: now, Until: now + 20*3600e3, Prefixes: []string{"git status", "git log"}}
	for args, check := range map[string]func(terms.File) bool{
		"commands off":            func(f terms.File) bool { return f.Terms.Commands.Scope == terms.Off },
		"commands ask":            func(f terms.File) bool { return f.Terms.Commands.Scope == terms.Ask },
		"commands until 12:00":    func(f terms.File) bool { return f.Terms.Commands.Until == now+3*3600e3 },
		"commands remove git log": func(f terms.File) bool { return len(f.Terms.Commands.Prefixes) == 1 },
		"screen off":              func(f terms.File) bool { return f.Terms.Screen.Scope == terms.Off },
		"question 30":             func(f terms.File) bool { return f.Settings.QuestionSeconds == 30 },
		"chat 5":                  func(f terms.File) bool { return f.Settings.ChatMinutes == 5 },
	} {
		next, err := termsChange(cur, strings.Fields(args), now)
		if err != nil || !check(next) {
			t.Errorf("%s: %v", args, err)
		}
	}
	for _, args := range []string{"commands allow", "commands", "nothing off", "commands until tomorrow"} {
		if _, err := termsChange(cur, strings.Fields(args), now); err == nil {
			t.Errorf("%s reads as a change", args)
		}
	}
}

// A folder of Files is removed from the command line by the name the client gave it; one is never added there (P11).
func TestTermsFilesRemoveAFolderByItsName(t *testing.T) {
	now := time.Date(2026, 12, 25, 9, 0, 0, 0, time.Local).UnixMilli()
	cur := terms.Defaults()
	cur.Settings.Folders = []terms.Folder{{Name: "Documents", Path: "/home/ann/Documents"}, {Name: "Sleutel out", Path: "/home/ann/Sleutel out"}}
	next, err := termsChange(cur, []string{"files", "remove", "Sleutel", "out"}, now)
	if err != nil || len(next.Settings.Folders) != 1 || next.Settings.Folders[0].Name != "Documents" {
		t.Fatalf("%v %v", next.Settings.Folders, err)
	}
	if len(cur.Settings.Folders) != 2 {
		t.Errorf("the terms it read changed: %v", cur.Settings.Folders)
	}
	if _, err := termsChange(cur, []string{"files", "remove", "Pictures"}, now); err == nil || !strings.Contains(err.Error(), "“Pictures” is not a folder of Files here.") {
		t.Errorf("%v", err)
	}
	for _, args := range []string{"files add /home/ann/Pictures", "files remove"} {
		if _, err := termsChange(cur, strings.Fields(args), now); err == nil {
			t.Errorf("%s reads as a change", args)
		}
	}
	if !strings.Contains(termsUsage, "terms files remove <folder>") {
		t.Errorf("the usage does not say it: %s", termsUsage)
	}
}

// Start the client when I sign in keeps the autostart file as the setting says, once the client runs (§1.2, §6.2);
// the .desktop file, by which the desktop knows the client, stays either way.
func TestStartAtSignInWritesAndRemovesTheAutostartFile(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, k := range []string{"XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"} {
		t.Setenv(k, "")
	}
	c := newCore(noDesk())
	c.setUp = true
	s := terms.Defaults().Settings
	c.a.Apply(s)
	autostart := filepath.Join(home, ".config", "autostart", "sleutel-client.desktop")
	desktop := filepath.Join(home, ".local", "share", "applications", "io.github.ivenge.sleutel.desktop")
	for _, f := range []string{autostart, desktop} {
		if _, err := os.Stat(f); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
	s.StartAtSignIn = false
	c.a.Apply(s)
	if _, err := os.Stat(autostart); !os.IsNotExist(err) {
		t.Error("the autostart file stays after Start the client when I sign in was turned off")
	}
	if _, err := os.Stat(desktop); err != nil {
		t.Error("the .desktop file went too")
	}
}
