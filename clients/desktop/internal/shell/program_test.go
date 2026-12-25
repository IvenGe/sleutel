//go:build linux

package shell

import (
	"os"
	"path/filepath"
	"testing"
)

// The program a command's first word runs is found as the shell finds it, in the PATH commands run with, and is one
// that commands can change when it is in the home folder or the working folder, or the person can write it or a folder
// it is in (as its owner, by a group of theirs, or because anyone can), also where a link leads. A standing grant of a
// listed command does not hold for such a file (terms.Job.Changeable): another command may have put it there.
func TestTheProgramOfACommandIsFoundAsTheShellFindsIt(t *testing.T) {
	r, home := runner(t)
	r.IDs = func() (int, []int) { return 65534, []int{4242} }
	os.MkdirAll(r.Workdir, 0o700)
	bin := filepath.Join(home, ".local", "bin")
	os.MkdirAll(bin, 0o755)
	write := func(p string, mode os.FileMode) string {
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"), mode); err != nil {
			t.Fatal(err)
		}
		return p
	}
	lsOf := func(path string) string {
		for _, d := range filepath.SplitList("/usr/bin:/bin") {
			if _, err := os.Stat(filepath.Join(d, "ls")); err == nil {
				return filepath.Join(d, "ls")
			}
		}
		t.Skip("no ls here")
		return ""
	}
	system := lsOf("")
	check := func(name, path, word, want string, changeable bool) {
		t.Helper()
		t.Setenv("PATH", path)
		if got, ch := r.Program(word); got != want || ch != changeable {
			t.Errorf("%s: %q in %q: %q %v, want %q %v", name, word, path, got, ch, want, changeable)
		}
	}
	planted := write(filepath.Join(bin, "ls"), 0o755)
	check("a program put in ~/.local/bin", bin+":/usr/bin:/bin", "ls", planted, true)
	check("the system's ls, which no command of the person can change", "/usr/bin:/bin", "ls", system, false)
	os.Chmod(planted, 0o644)
	check("a file that cannot run is passed over, as the shell does", bin+":/usr/bin:/bin", "ls", system, false)
	os.Remove(planted)
	os.Symlink(system, planted)
	check("a link in the home folder to the system's ls", bin+":/usr/bin:/bin", "ls", planted, true)
	check("no such program: the shell runs a builtin or nothing", bin+":/usr/bin:/bin", "no-such-program-here", "", false)
	work := write(filepath.Join(r.Workdir, "ls"), 0o755)
	check("an empty folder of the PATH is the working folder", ":/usr/bin:/bin", "ls", work, true)
	check("so is a relative one", ".:/usr/bin:/bin", "ls", work, true)
	check("a word with a folder is that file", "/usr/bin:/bin", "./ls", work, true)
	check("an absolute one too", "/usr/bin:/bin", system, system, false)
	// Outside the home folder: a folder anyone may write, one that is the person's, one a group of theirs may write.
	outside := t.TempDir()
	os.Chmod(outside, 0o755)
	for _, c := range []struct {
		name     string
		set      func(dir string)
		writable bool
	}{
		{"a folder anyone may write", func(d string) { os.Chmod(d, 0o777) }, true},
		{"a folder that is the person's", func(d string) { os.Chown(d, 65534, 0) }, true},
		{"a folder a group of theirs may write", func(d string) { os.Chown(d, 0, 4242); os.Chmod(d, 0o775) }, true},
		{"a folder of another group", func(d string) { os.Chown(d, 0, 4343); os.Chmod(d, 0o775) }, false},
	} {
		dir := filepath.Join(outside, filepath.Base(t.TempDir()))
		os.MkdirAll(dir, 0o755)
		p := write(filepath.Join(dir, "tool"), 0o755)
		c.set(dir)
		if _, ch := r.Program(p); ch != c.writable {
			t.Errorf("%s: changeable %v", c.name, ch)
		}
	}
	// A folder with the sticky bit (as /tmp) that anyone may write: what another user put there stays theirs.
	sticky := filepath.Join(outside, "sticky")
	os.MkdirAll(sticky, 0o755)
	os.Chmod(sticky, os.ModeSticky|0o777)
	if _, ch := r.Program(write(filepath.Join(sticky, "tool"), 0o755)); ch {
		t.Error("a program of another user in a folder with the sticky bit")
	}
	// The file itself the person's, in a folder that is not.
	dir := filepath.Join(outside, "theirs")
	os.MkdirAll(dir, 0o755)
	p := write(filepath.Join(dir, "tool"), 0o755)
	os.Chown(p, 65534, 65534)
	if _, ch := r.Program(p); !ch {
		t.Error("a file that is the person's")
	}
}

// A shell runs a command without its start-up files, with the words each shell takes for that.
func TestEachShellRunsACommandWithoutItsStartUpFiles(t *testing.T) {
	for sh, want := range map[string][]string{
		"/bin/bash": {"/bin/bash", "--noprofile", "--norc", "-c", "x"}, "/usr/bin/bash-static": {"/usr/bin/bash-static", "--noprofile", "--norc", "-c", "x"},
		"/usr/bin/zsh": {"/usr/bin/zsh", "-f", "-c", "x"}, "/usr/bin/fish": {"/usr/bin/fish", "--no-config", "-c", "x"},
		"/bin/tcsh": {"/bin/tcsh", "-f", "-c", "x"}, "/bin/sh": {"/bin/sh", "-c", "x"}, "/bin/dash": {"/bin/dash", "-c", "x"}, "/bin/ksh": {"/bin/ksh", "-c", "x"},
	} {
		if got := shellArgs(sh, "x"); len(got) != len(want) || got[0] != want[0] || got[len(got)-2] != "-c" || got[1] != want[1] {
			t.Errorf("%s: %q, want %q", sh, got, want)
		}
	}
}
