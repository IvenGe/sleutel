//go:build linux

package shell

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A command runs in a shell that reads none of the person's start-up files, with the environment the client started
// with. Before, every command ran in a login shell ($SHELL -lc), which reads ~/.profile or ~/.bash_profile: a command
// allowed without asking that wrote one (unzip -o x.zip -d .. with a .profile in the archive, which the risk list cannot
// see) made every later command run what it wrote, without a question, and a .profile that puts ~/.local/bin first in
// the PATH let a program put there run in place of the one the person allowed.
func TestACommandDoesNotRunTheShellsStartUpFiles(t *testing.T) {
	for _, sh := range []string{"/bin/bash", "/bin/sh"} {
		r, home := runner(t)
		r.Shell = sh
		mark := filepath.Join(home, "ran")
		for _, f := range []string{".profile", ".bash_profile", ".bash_login", ".bashrc", ".zshenv", ".zprofile", ".kshrc", ".mkshrc", "env.sh"} {
			if err := os.WriteFile(filepath.Join(home, f), []byte("echo "+f+" >> "+mark+"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		t.Setenv("HOME", home)
		t.Setenv("BASH_ENV", filepath.Join(home, "env.sh"))
		t.Setenv("ENV", filepath.Join(home, "env.sh"))
		res := r.Run(context.Background(), Spec{Job: "j-aaaaaaaaaaaa", Command: "echo ok", Timeout: 10 * time.Second})
		if res.Text != "ok\n" || res.Exit != 0 {
			t.Errorf("%s: %+v", sh, res)
		}
		if b, err := os.ReadFile(mark); err == nil {
			t.Errorf("%s read the start-up files: %q", sh, b)
		}
	}
}
