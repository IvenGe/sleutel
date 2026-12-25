//go:build linux

package shell

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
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

// A folder of the PATH written with a leading ~ (export PATH="~/.local/bin:$PATH" in ~/.profile, a common slip that bash
// hides) is one that bash writes out before it looks a command up there: ~ and ~/x are the home folder ($HOME, else the
// passwd entry's), ~name/x that user's home folder, ~+ the working folder, ~- $OLDPWD. sh, dash and bash in its POSIX
// mode read the same folder as it is written, under the working folder. Both readings count. Before, the client read
// only the second, so with such a PATH a grant of ls held for a planted ~/.local/bin/ls, which bash ran.
func TestAFolderOfThePathWrittenWithATildeIsReadAsBashReadsIt(t *testing.T) {
	r, home := runner(t)
	r.IDs = func() (int, []int) { return 65534, []int{4242} }
	os.MkdirAll(r.Workdir, 0o700)
	system := ""
	for _, d := range []string{"/usr/bin", "/bin"} {
		if _, err := os.Stat(filepath.Join(d, "ls")); err == nil {
			system = filepath.Join(d, "ls")
			break
		}
	}
	if system == "" {
		t.Skip("no ls here")
	}
	write := func(p string) string {
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	outside := t.TempDir()
	os.Chmod(outside, 0o755)
	alice, old := filepath.Join(outside, "alice"), filepath.Join(outside, "old")
	os.MkdirAll(alice, 0o755)
	os.MkdirAll(old, 0o755)
	r.Passwd = filepath.Join(outside, "passwd")
	os.WriteFile(r.Passwd, []byte("root:x:0:0:root:/root:/bin/bash\nzzalice:x:4321:4321::"+alice+":/bin/bash\n"), 0o644)
	t.Setenv("HOME", home)
	t.Setenv("OLDPWD", old)
	check := func(name, path, want string, changeable bool) {
		t.Helper()
		t.Setenv("PATH", path)
		if got, ch := r.Program("ls"); got != want || ch != changeable {
			t.Errorf("%s: ls in %q: %q %v, want %q %v", name, path, got, ch, want, changeable)
		}
	}
	tilde := "~/.local/bin:/usr/bin:/bin"
	check("nothing planted: the system's ls", tilde, system, false)
	planted := write(filepath.Join(home, ".local", "bin", "ls"))
	check("~/.local/bin is the home folder's", tilde, planted, true)
	os.Remove(planted)
	check("~/bin too", "~/bin:/usr/bin:/bin", write(filepath.Join(home, "bin", "ls")), true)
	check("and ~ alone", "~:/usr/bin:/bin", write(filepath.Join(home, "ls")), true)
	t.Setenv("HOME", "")
	os.Unsetenv("HOME")
	check("without $HOME, ~ is the home folder of the passwd entry, as bash reads it", "~/.local/bin:/usr/bin:/bin", system, false)
	os.WriteFile(r.Passwd, []byte("zz:x:"+strconv.Itoa(os.Getuid())+":0::"+home+":/bin/bash\nzzalice:x:4321:4321::"+alice+":/bin/bash\n"), 0o644)
	check("without $HOME, the passwd entry's home folder", "~/bin:/usr/bin:/bin", filepath.Join(home, "bin", "ls"), true)
	t.Setenv("HOME", home)
	// ~name: that user's home folder, judged as any other folder: not the person's, then theirs.
	check("~zzalice/bin, a folder that is not the person's", "~zzalice/bin:/usr/bin:/bin", write(filepath.Join(alice, "bin", "ls")), false)
	os.Chown(filepath.Join(alice, "bin"), 65534, 65534)
	check("~zzalice/bin, a folder that is the person's", "~zzalice/bin:/usr/bin:/bin", filepath.Join(alice, "bin", "ls"), true)
	// A name bash may find where the client cannot (an account of the network, LDAP): the client cannot tell what runs.
	if _, ch := func() (string, bool) { t.Setenv("PATH", "~nosuchuser/bin:/usr/bin:/bin"); return r.Program("ls") }(); !ch {
		t.Error("~nosuchuser/bin: a folder the client cannot read as bash does counts as one commands can change")
	}
	if _, ch := func() (string, bool) { t.Setenv("PATH", `~"zzalice"/bin:/usr/bin:/bin`); return r.Program("ls") }(); !ch {
		t.Error(`~"zzalice"/bin: a ~ part with characters no user name has counts as one commands can change`)
	}
	// ~+, ~0, ~+0 and ~-0 are the working folder; ~- is $OLDPWD; ~1 is no folder of a new bash, so it stays as written.
	work := write(filepath.Join(r.Workdir, "ls"))
	for _, f := range []string{"~+", "~0", "~+0", "~-0"} {
		check(f+" is the working folder", f+":/usr/bin:/bin", work, true)
	}
	os.Remove(work)
	check("~- is $OLDPWD, a folder that is not the person's", "~-:/usr/bin:/bin", write(filepath.Join(old, "ls")), false)
	os.Chown(old, 65534, 65534)
	check("~- is $OLDPWD, a folder of theirs", "~-:/usr/bin:/bin", filepath.Join(old, "ls"), true)
	os.Unsetenv("OLDPWD")
	check("~- without $OLDPWD stays as written", "~-:/usr/bin:/bin", system, false)
	check("~1 stays as written", "~1:/usr/bin:/bin", system, false)
	// The reading as written counts too: sh and dash run ~/.local/bin/ls of the working folder.
	written := write(filepath.Join(r.Workdir, "~", ".local", "bin", "ls"))
	check("~/.local/bin as written, which sh reads under the working folder", tilde, written, true)
	os.Remove(written)
	// A ~ inside a folder is no tilde to bash: /x/~/bin is that very folder.
	check("a ~ that does not start the folder", "/nonexistent/~/bin:/usr/bin:/bin", system, false)
}

// What Program says of a word, against what bash and dash run with the same PATH, home folder and working folder: it
// says that commands can change the file whenever one of them runs a program that a command could have put there, and
// it names a file that one of them runs.
func TestProgramSaysWhatBashAndDashRun(t *testing.T) {
	shells := map[string][]string{}
	for name, args := range map[string][]string{"bash": {"/bin/bash", "--noprofile", "--norc", "-c"}, "bash --posix": {"/bin/bash", "--posix", "--noprofile", "--norc", "-c"}, "dash": {"/bin/dash", "-c"}} {
		if _, err := os.Stat(args[0]); err == nil {
			shells[name] = args
		}
	}
	if len(shells) < 2 {
		t.Skip("no bash and dash here")
	}
	system := ""
	for _, d := range []string{"/usr/bin", "/bin"} {
		if _, err := os.Stat(filepath.Join(d, "ls")); err == nil {
			system = filepath.Join(d, "ls")
			break
		}
	}
	if system == "" {
		t.Skip("no ls here")
	}
	for _, c := range []struct {
		name, path string
		plant      []string // under the test's folder: home/…, work/…, old/…, alice/…
	}{
		{"nothing planted", "~/.local/bin:/usr/bin:/bin", nil},
		{"the home folder's ~/.local/bin", "~/.local/bin:/usr/bin:/bin", []string{"home/.local/bin/ls"}},
		{"~/.local/bin as written, under the working folder", "~/.local/bin:/usr/bin:/bin", []string{"work/~/.local/bin/ls"}},
		{"both", "~/.local/bin:/usr/bin:/bin", []string{"home/.local/bin/ls", "work/~/.local/bin/ls"}},
		{"~/bin", "~/bin:/usr/bin:/bin", []string{"home/bin/ls"}},
		{"~ alone", "/nonexistent:~:/usr/bin:/bin", []string{"home/ls"}},
		{"~+", "~+:/usr/bin:/bin", []string{"work/ls"}},
		{"~-", "~-:/usr/bin:/bin", []string{"old/ls"}},
		// The shells read the system's passwd file: root's home folder, and from there the test's folder.
		{"~root/…", "~root/ROOT-TO-BASE/alice/bin:/usr/bin:/bin", []string{"alice/bin/ls"}},
		{"~1, as written", "~1:/usr/bin:/bin", []string{"work/~1/ls"}},
		{"the expanded folder too", "/nonexistent/~/bin:~/.local/bin:/usr/bin", []string{"home/.local/bin/ls"}},
		{"no ~", "/usr/bin:/bin", []string{"home/.local/bin/ls"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			base := t.TempDir()
			os.Chmod(base, 0o755)
			r := &Runner{Shell: "/bin/bash", Workdir: filepath.Join(base, "work"), Home: filepath.Join(base, "home"), IDs: func() (int, []int) { return 65534, nil }}
			for _, d := range []string{"home", "work", "old", "alice"} {
				os.MkdirAll(filepath.Join(base, d), 0o755)
				os.Chown(filepath.Join(base, d), 65534, 65534) // the person's, as their home folder is
			}
			if strings.Contains(c.path, "ROOT-TO-BASE") {
				root := ""
				b, _ := os.ReadFile("/etc/passwd")
				for _, line := range strings.Split(string(b), "\n") {
					if f := strings.Split(line, ":"); len(f) >= 7 && f[0] == "root" {
						root = f[5]
					}
				}
				if fi, err := os.Lstat(root); root == "" || err != nil || !fi.IsDir() {
					t.Skip("no home folder of root here")
				}
				rel, _ := filepath.Rel(root, base)
				c.path = strings.ReplaceAll(c.path, "ROOT-TO-BASE", rel)
			}
			for _, p := range c.plant {
				p = filepath.Join(base, p)
				os.MkdirAll(filepath.Dir(p), 0o755)
				os.WriteFile(p, []byte("#!/bin/sh\necho 'PLANTED "+p+"'\n"), 0o755)
			}
			env := []string{"HOME=" + r.Home, "OLDPWD=" + filepath.Join(base, "old"), "PATH=" + c.path}
			ran := map[string]string{}
			planted := false
			for name, args := range shells {
				cmd := exec.Command(args[0], append(args[1:], "ls -d /")...)
				cmd.Dir, cmd.Env = r.Workdir, env
				out, _ := cmd.CombinedOutput()
				if p, ok := strings.CutPrefix(strings.TrimSpace(string(out)), "PLANTED "); ok {
					ran[name], planted = p, true
				} else {
					ran[name] = system
				}
			}
			t.Setenv("HOME", r.Home)
			t.Setenv("OLDPWD", filepath.Join(base, "old"))
			t.Setenv("PATH", c.path)
			got, ch := r.Program("ls")
			if ch != planted {
				t.Errorf("PATH %q: Program says %q changeable %v; the shells ran %v", c.path, got, ch, ran)
			}
			named := false
			for _, p := range ran {
				named = named || p == got
			}
			if !named {
				t.Errorf("PATH %q: Program names %q, which no shell ran: %v", c.path, got, ran)
			}
		})
	}
}

// The shells pass over a file of the name that the person may not run and run the next one in the PATH: bash asks the
// system whether the person may run it (eaccess), dash tries it and goes on when the system refuses. The mode bits that
// count are the owner's for the owner, else the group's for a group of theirs, else the others'. Before, the client took
// any file with an x bit: a program of root's that only root may run, in a folder of the PATH before ~/.local/bin, hid a
// planted ~/.local/bin/ls from it, and a grant of ls held while bash and dash ran the planted one.
func TestAFileThePersonMayNotRunIsPassedOverAsTheShellsDo(t *testing.T) {
	r, home := runner(t)
	r.IDs = func() (int, []int) { return 65534, []int{4242} }
	os.MkdirAll(r.Workdir, 0o700)
	outside := t.TempDir()
	os.Chmod(outside, 0o755)
	sbin, bin := filepath.Join(outside, "sbin"), filepath.Join(home, ".local", "bin")
	for _, d := range []string{sbin, bin} {
		os.MkdirAll(d, 0o755)
	}
	only, planted := filepath.Join(sbin, "ls"), filepath.Join(bin, "ls")
	for _, p := range []string{only, planted} {
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", sbin+":"+bin+":/usr/bin:/bin")
	for _, c := range []struct {
		name       string
		uid, gid   int
		mode       os.FileMode
		want       string
		changeable bool
	}{
		{"root's, that anyone may run", 0, 0, 0o755, only, false},
		{"root's, that only root may run", 0, 0, 0o744, planted, true},
		{"root's, that a group of theirs may run", 0, 4242, 0o750, only, false},
		{"root's, that another group may run", 0, 4343, 0o750, planted, true},
		{"another user's, that only its owner may run", 4321, 4343, 0o700, planted, true},
	} {
		os.Chown(only, c.uid, c.gid)
		os.Chmod(only, c.mode)
		if got, ch := r.Program("ls"); got != c.want || ch != c.changeable {
			t.Errorf("%s (%o): %q %v, want %q %v", c.name, c.mode, got, ch, c.want, c.changeable)
		}
	}
}
