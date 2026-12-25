//go:build linux

package shell

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

// Program is the file a command's first word runs, as the shell finds it, and whether commands can change that file. A
// word that holds a / is the file it names (from the working folder when it is not absolute); any other is looked up in
// the PATH commands run with, folder by folder, as the shell does (an empty or relative folder of the PATH is read from
// the working folder), and is the first executable file of that name. "" when there is none: the shell then runs a
// builtin of its own, or nothing. Commands can change the file when it is in the home folder or the working folder, or
// when the person can write it, the folder it is in or a folder above it (as its owner, by a group of theirs, or because
// anyone can), also where its links lead. A program put in ~/.local/bin by a command is such a file; /usr/bin/ls is not.
func (r *Runner) Program(word string) (path string, changeable bool) {
	if path = r.lookPath(word); path == "" {
		return "", false
	}
	return path, r.changeable(path)
}

func (r *Runner) lookPath(word string) string {
	dir := r.Dir()
	if strings.Contains(word, "/") {
		if filepath.IsAbs(word) {
			return filepath.Clean(word)
		}
		return filepath.Join(dir, word)
	}
	folders := filepath.SplitList(commandPath())
	if len(folders) == 0 {
		folders = []string{""} // an empty PATH: the shell looks in the working folder
	}
	for _, f := range folders {
		if !filepath.IsAbs(f) {
			f = filepath.Join(dir, f)
		}
		p := filepath.Join(f, word)
		if fi, err := os.Stat(p); err == nil && fi.Mode().IsRegular() && fi.Mode()&0o111 != 0 {
			return p
		}
	}
	return ""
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
