//go:build linux || darwin

package shell

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// Program is the file a command's first word runs, as the shell finds it, and whether commands can change that file. A
// word that holds a / is the file it names (from the working folder when it is not absolute); any other is looked up in
// the PATH commands run with, folder by folder, as the shell does (an empty or relative folder of the PATH is read from
// the working folder), and is the first file of that name that the person may run (runnable): the shells pass over one
// they may not run, as a program of root's that only root may run. "" when there is none: the shell then runs a
// builtin of its own, or nothing. A folder of the PATH that starts with ~ is read in two ways, as the shells differ: bash
// writes the ~ out before it looks there (bashFolder: ~/.local/bin is the home folder's), sh, dash, zsh and bash in its
// POSIX mode take it as written, a folder under the working folder. Both readings count, bash's first: the file is the
// first that commands can change, else the first found. Commands can change the file when it is in the home folder or
// the working folder, or when the person can write it, the folder it is in or a folder above it (as its owner, by a group
// of theirs, or because anyone can), also where its links lead. A program put in ~/.local/bin by a command is such a file;
// /usr/bin/ls is not. A folder bash writes out in a way the client cannot follow counts as one commands can change.
func (r *Runner) Program(word string) (path string, changeable bool) {
	if strings.Contains(word, "/") {
		path = filepath.Join(r.Dir(), word)
		if filepath.IsAbs(word) {
			path = filepath.Clean(word)
		}
		return path, r.changeable(path)
	}
	for _, bash := range []bool{true, false} {
		p, unknown := r.lookPath(word, bash)
		if unknown || (p != "" && r.changeable(p)) {
			return p, true
		}
		if path == "" {
			path = p
		}
	}
	return path, false
}

// lookPath is the first file of a name in the PATH commands run with that the person may run, its folders read as bash
// reads them or as they are written. unknown: bash writes a folder out in a way the client cannot follow, and the walk stops there; the
// file is then that folder as written, with the name.
func (r *Runner) lookPath(word string, bash bool) (path string, unknown bool) {
	dir := r.Dir()
	folders := filepath.SplitList(commandPath())
	if len(folders) == 0 {
		folders = []string{""} // an empty PATH: the shell looks in the working folder
	}
	for _, f := range folders {
		if bash && strings.HasPrefix(f, "~") {
			out, ok := r.bashFolder(f)
			if !ok {
				return f + "/" + word, true
			}
			f = out
		}
		if !filepath.IsAbs(f) {
			f = filepath.Join(dir, f)
		}
		if p := filepath.Join(f, word); r.runnable(p) {
			return p, false
		}
	}
	return "", false
}

// runnable says whether the person may run a file, as the shells find out before they run one (bash asks the system,
// eaccess; dash tries it and goes on to the next folder when the system refuses): a file whose mode lets them run it (the
// owner's bits for its owner, else the group's for a group of theirs, else the others'), and, as this process runs as
// the person, one the system lets it run, which also reads the file's ACL.
func (r *Runner) runnable(p string) bool {
	var st syscall.Stat_t
	if syscall.Stat(p, &st) != nil || st.Mode&syscall.S_IFMT != syscall.S_IFREG {
		return false
	}
	uid, gids := r.ids()
	bit := uint32(0o001)
	switch {
	case uid == 0:
		bit = 0o111
	case int(st.Uid) == uid:
		bit = 0o100
	case slices.Contains(gids, int(st.Gid)):
		bit = 0o010
	}
	return uint32(st.Mode)&bit != 0 && (r.IDs != nil || unix.Access(p, unix.X_OK) == nil)
}

var (
	userName   = regexp.MustCompile(`^[A-Za-z0-9._][A-Za-z0-9._@-]*\$?$`)
	stackIndex = regexp.MustCompile(`^[+-]?[0-9]+$`)
)

// bashFolder is a folder of the PATH that starts with ~ as bash reads it when it looks a command up (findcmd.c: a tilde
// expansion of the folder, which bash leaves out in its POSIX mode). ~ and ~/x are the home folder, $HOME (else that of the person's
// passwd entry), ~name/x the home folder of that user; ~+, ~0, ~+0 and ~-0 the working folder; ~- the folder in $OLDPWD
// when that is a folder. ~1 and the like, which name no folder of a new bash, and ~- without $OLDPWD, bash leaves as they
// are written. ok is false for a name the client does not find in the passwd file (bash may find it elsewhere, LDAP), and
// for a ~ part that is no user name.
func (r *Runner) bashFolder(f string) (folder string, ok bool) {
	name, rest, slash := strings.Cut(f[1:], "/")
	var base string
	switch {
	case name == "":
		h, set := os.LookupEnv("HOME")
		if !set {
			if h, set = homeOf(r.passwd(), "", os.Getuid()); !set {
				return f, false
			}
		}
		base = h
	case name == "+" || (stackIndex.MatchString(name) && strings.Trim(name, "+-0") == ""):
		base = r.Dir()
	case name == "-":
		old, set := os.LookupEnv("OLDPWD")
		if set && !filepath.IsAbs(old) {
			return f, false // bash reads it from the folder it starts in
		}
		if fi, err := os.Stat(old); !set || err != nil || !fi.IsDir() {
			return f, true
		}
		base = old
	case stackIndex.MatchString(name):
		return f, true
	case userName.MatchString(name):
		h, found := homeOf(r.passwd(), name, -1)
		if !found {
			return f, false
		}
		base = h
	default:
		return f, false
	}
	if !slash {
		return base, true
	}
	return base + "/" + rest, true
}

func (r *Runner) passwd() string { return or(r.Passwd, "/etc/passwd") }

// homeOf reads the home folder of a user from a passwd file, by name, or by uid when the name is "".
func homeOf(passwd, name string, uid int) (string, bool) {
	b, _ := os.ReadFile(passwd)
	for _, line := range strings.Split(string(b), "\n") {
		if f := strings.Split(line, ":"); len(f) >= 7 && ((name != "" && f[0] == name) || (name == "" && f[2] == strconv.Itoa(uid))) {
			return f[5], true
		}
	}
	return "", false
}

func (r *Runner) ids() (int, []int) {
	if r.IDs != nil {
		return r.IDs()
	}
	gids, _ := os.Getgroups()
	return os.Getuid(), append(gids, os.Getgid())
}

func (r *Runner) changeable(path string) bool {
	uid, gids := r.ids()
	var places []string
	for _, p := range []string{r.home(), r.Dir()} {
		if p == "" {
			continue
		}
		places = append(places, filepath.Clean(p))
		if real, err := filepath.EvalSymlinks(p); err == nil {
			places = append(places, real)
		}
	}
	paths := []string{filepath.Clean(path)}
	if real, err := filepath.EvalSymlinks(path); err == nil {
		paths = append(paths, real)
	}
	for _, p := range paths {
		if slices.ContainsFunc(places, func(pl string) bool { return p == pl || strings.HasPrefix(p, strings.TrimSuffix(pl, "/")+"/") }) {
			return true
		}
		for q := p; ; q = filepath.Dir(q) {
			if writable(q, uid, gids) {
				return true
			}
			if q == "/" || q == "." {
				break
			}
		}
	}
	return false
}

// writable says whether the person can change a file or a folder, or what is in it: it is theirs, anyone may write it,
// or a group of theirs may. In a folder with the sticky bit (/tmp) only the owner of what is in it can replace that, so
// such a folder makes nothing in it changeable; what the person puts there is theirs.
func writable(path string, uid int, gids []int) bool {
	var st syscall.Stat_t
	if syscall.Stat(path, &st) != nil {
		return false
	}
	if int(st.Uid) == uid {
		return true
	}
	if st.Mode&syscall.S_ISVTX != 0 {
		return false
	}
	return st.Mode&0o002 != 0 || (st.Mode&0o020 != 0 && slices.Contains(gids, int(st.Gid)))
}
