//go:build linux || darwin

// Files on Linux and macOS: a path is gone down one part at a time with lstat, never following a link by itself; a
// symlink is read and where it leads is gone down in its turn, and only the real path that comes of it counts, which must
// lie in the chosen folder again. What is then opened is opened again from the root of the disk by that real path, part
// by part with O_NOFOLLOW, so that a link put in its way meanwhile fails instead of leading elsewhere; the file itself is
// opened with O_NOFOLLOW and O_NONBLOCK after fstatat said it is a regular one (a pipe is never opened). A write makes
// its file under a new name in its folder (O_EXCL, mode 0644 less the umask: never the executable bit; in place of a
// file, that file's mode without its executable bits, so a private file stays private) and renames it in place of the
// old one; a file that is read-only here is never replaced. A macOS alias is a regular file, so it is never followed.
package files

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/sys/unix"

	"sleutel/client/internal/terms"
)

const maxHops = 40 // links followed in one path, as the kernel follows at most

// resolve goes down parts from a chosen folder's real path. It gives the real path (in parts from the root) of what the
// path names, following every symlink (the last part only when follow is set), and the parts that are not there, from
// the first one missing. A part that is no folder where the path goes on is not-a-folder; links that lead to each other
// are not-a-file.
func resolve(root string, parts []string, follow bool) (real, missing []string, fail *failure) {
	cur := SplitOS(root, "linux")
	todo := slices.Clone(parts)
	hops := 0
	for len(todo) > 0 {
		name := todo[0]
		todo = todo[1:]
		switch name {
		case "", ".":
			continue
		case "..": // only from a link's target: cur holds folders that are no links, so their parent is one part up
			if len(cur) > 0 {
				cur = cur[:len(cur)-1]
			}
			continue
		}
		p := "/" + strings.Join(append(slices.Clone(cur), name), "/")
		fi, err := os.Lstat(p)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return cur, append([]string{name}, todo...), nil
			}
			if errors.Is(err, unix.ENOTDIR) {
				return cur, nil, refused(NotAFolder)
			}
			return nil, nil, systemFailure(err)
		}
		if fi.Mode()&fs.ModeSymlink != 0 && (len(todo) > 0 || follow) {
			if hops++; hops > maxHops {
				return nil, nil, refused(NotAFile)
			}
			target, err := os.Readlink(p)
			if err != nil {
				return nil, nil, systemFailure(err)
			}
			if strings.HasPrefix(target, "/") {
				cur = nil
			}
			todo = append(strings.Split(target, "/"), todo...)
			continue
		}
		cur = append(cur, name)
		if len(todo) > 0 && !fi.IsDir() {
			return cur, nil, refused(NotAFolder)
		}
	}
	return cur, nil, nil
}

// inside checks that a real path lies in the chosen folder and in no folder of the client's own.
func (d Disk) inside(real []string, f terms.Folder) *failure {
	p := "/" + strings.Join(real, "/")
	if !Within(p, f.Path, d.GOOS) || d.own(p) {
		return refused(NotInFolders)
	}
	return nil
}

// open goes down a real path from the root of the disk, part by part, with O_NOFOLLOW: a folder on it that became a
// link since it was resolved fails here. It gives the folder's descriptor.
func open(real []string) (int, error) {
	fd, err := unix.Open("/", walkFlags, 0)
	if err != nil {
		return -1, err
	}
	for _, p := range real {
		next, err := unix.Openat(fd, p, walkFlags|unix.O_NOFOLLOW, 0)
		unix.Close(fd)
		if err != nil {
			if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.ENOTDIR) {
				return -1, &linkError{err}
			}
			return -1, err
		}
		fd = next
	}
	return fd, nil
}

// openFolder opens a folder for reading its entries.
func openFolder(real []string) (*os.File, error) {
	if len(real) == 0 {
		return os.Open("/")
	}
	dir, err := open(real[:len(real)-1])
	if err != nil {
		return nil, err
	}
	defer unix.Close(dir)
	fd, err := unix.Openat(dir, real[len(real)-1], unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		// A link there fails as ELOOP or, with O_DIRECTORY, as ENOTDIR, like a file: which it is decides the answer.
		var st unix.Stat_t
		if unix.Fstatat(dir, real[len(real)-1], &st, unix.AT_SYMLINK_NOFOLLOW) == nil && st.Mode&unix.S_IFMT == unix.S_IFLNK {
			return nil, &linkError{err}
		}
		return nil, err
	}
	return os.NewFile(uintptr(fd), real[len(real)-1]), nil
}

// found resolves an item's path and checks where it leads: it must be there and lie in the chosen folder.
func (d Disk) found(f terms.Folder, parts []string) ([]string, *failure) {
	real, missing, fail := resolve(f.Path, parts, true)
	if fail != nil {
		if fail.reason == NotAFolder && real != nil {
			if in := d.inside(real, f); in != nil {
				return nil, in
			}
		}
		return nil, fail
	}
	if in := d.inside(real, f); in != nil {
		return nil, in
	}
	if len(missing) > 0 {
		return nil, &failure{status: "failed", reason: NotFound}
	}
	return real, nil
}

func kindOf(st *unix.Stat_t) string {
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFREG:
		return "file"
	case unix.S_IFDIR:
		return "folder"
	}
	return ""
}

func ms(ts unix.Timespec) int64 { return ts.Sec*1000 + ts.Nsec/1e6 }

// stat gives what is at a real path, without following a link there.
func stat(real []string) (*unix.Stat_t, error) {
	dir, err := open(real[:len(real)-1])
	if err != nil {
		return nil, err
	}
	defer unix.Close(dir)
	var st unix.Stat_t
	if err := unix.Fstatat(dir, real[len(real)-1], &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return nil, err
	}
	return &st, nil
}

// replaceable says whether a file that a write would replace may be: a regular file, not read-only here (its owner may
// not write it: the person made it so, and a rename in its folder would replace it all the same).
func replaceable(st *unix.Stat_t) *failure {
	if kindOf(st) != "file" {
		return refused(NotAFile) // a link, a folder, a pipe: never replaced
	}
	if st.Mode&0o200 == 0 {
		return &failure{status: "refused", reason: NotAFile, words: ReadOnlyWords}
	}
	return nil
}

func (d Disk) look(f terms.Folder, parts []string, it Item) (Look, *failure) {
	look := Look{Replaces: -1}
	if it.Op == "write" {
		_, final, _, fail := d.target(f, parts)
		if fail != nil {
			return look, fail
		}
		if st, err := stat(final); err == nil {
			if fail := replaceable(st); fail != nil {
				return look, fail
			}
			look.Replaces = st.Size
		}
		look.Size = int64(len(it.Bytes))
		return look, nil
	}
	real, fail := d.found(f, parts)
	if fail != nil {
		return look, fail
	}
	st, err := stat(real)
	if err != nil {
		return look, systemFailure(err)
	}
	switch k := kindOf(st); {
	case it.Op == "list" && k != "folder":
		return look, refused(NotAFolder)
	case it.Op == "read" && k != "file":
		return look, refused(NotAFile)
	}
	look.Size = st.Size
	return look, nil
}

func (d Disk) list(f terms.Folder, parts []string) ([]Entry, int, *failure) {
	real, fail := d.found(f, parts)
	if fail != nil {
		return nil, 0, fail
	}
	dir, err := openFolder(real)
	if err != nil {
		var le *linkError
		if !errors.As(err, &le) && errors.Is(err, unix.ENOTDIR) {
			return nil, 0, refused(NotAFolder)
		}
		return nil, 0, systemFailure(err) // a link: not-in-folders
	}
	defer dir.Close()
	names, err := dir.Readdirnames(-1)
	if err != nil {
		return nil, 0, systemFailure(err)
	}
	var entries []Entry
	skipped := 0
	for _, name := range names {
		// A name no path of a job can name (a line break in it, bytes that are no UTF-8, a backslash) is left out: a read
		// of it would be refused, and a line break would split the AI's listing into lines that name no file.
		if ps, reason := Parts(name, d.GOOS); reason != "" || len(ps) != 1 || ps[0] != name {
			skipped++
			continue
		}
		var st unix.Stat_t
		if unix.Fstatat(int(dir.Fd()), name, &st, unix.AT_SYMLINK_NOFOLLOW) != nil {
			skipped++
			continue
		}
		at := append(slices.Clone(real), name)
		if st.Mode&unix.S_IFMT == unix.S_IFLNK {
			// A link is listed by where it leads, when that is a file or a folder in the chosen one.
			to, missing, fail := resolve("/"+strings.Join(real, "/"), []string{name}, true)
			if fail != nil || len(missing) > 0 || d.inside(to, f) != nil {
				skipped++
				continue
			}
			if s, err := stat(to); err == nil {
				st, at = *s, to
			} else {
				skipped++
				continue
			}
		}
		k := kindOf(&st)
		if k == "" || d.own("/"+strings.Join(at, "/")) {
			skipped++
			continue
		}
		e := Entry{Name: name, Kind: k, Modified: ms(st.Mtim)}
		if k == "file" {
			e.Size = st.Size
		}
		entries = append(entries, e)
	}
	return entries, skipped, nil
}

// read reads the first ReadBytes of a file: its bytes, size and time, and the real path it was read at.
func (d Disk) read(f terms.Folder, parts []string) ([]byte, int64, int64, []string, *failure) {
	real, fail := d.found(f, parts)
	if fail != nil {
		return nil, 0, 0, nil, fail
	}
	dir, err := open(real[:len(real)-1])
	if err != nil {
		return nil, 0, 0, nil, systemFailure(err)
	}
	defer unix.Close(dir)
	name := real[len(real)-1]
	var st unix.Stat_t
	if err := unix.Fstatat(dir, name, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return nil, 0, 0, nil, systemFailure(err)
	}
	if kindOf(&st) != "file" {
		return nil, 0, 0, nil, refused(NotAFile) // a folder, a pipe, a device: never opened
	}
	fd, err := unix.Openat(dir, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, 0, 0, nil, systemFailure(err)
	}
	file := os.NewFile(uintptr(fd), name)
	defer file.Close()
	var now unix.Stat_t
	if unix.Fstat(fd, &now) != nil || now.Dev != st.Dev || now.Ino != st.Ino || kindOf(&now) != "file" {
		return nil, 0, 0, nil, refused(NotAFile) // something else was put there meanwhile
	}
	data, err := io.ReadAll(io.LimitReader(file, ReadBytes))
	if err != nil {
		return nil, 0, 0, nil, systemFailure(err)
	}
	return data, max(now.Size, int64(len(data))), ms(now.Mtim), real, nil
}

// target reads where a write goes: the real path of the folder it goes in that is there now, the real path of the file
// (with the folders still to make), and those folders; the last part of the path is never followed.
func (d Disk) target(f terms.Folder, parts []string) (have, final, mk []string, fail *failure) {
	real, missing, fail := resolve(f.Path, parts, false)
	if fail != nil {
		if fail.reason == NotAFolder && real != nil {
			if in := d.inside(real, f); in != nil {
				return nil, nil, nil, in
			}
		}
		return nil, nil, nil, fail
	}
	if in := d.inside(real, f); in != nil || slices.Contains(missing, "..") {
		return nil, nil, nil, refused(NotInFolders)
	}
	final = append(slices.Clone(real), slices.DeleteFunc(slices.Clone(missing), func(s string) bool { return s == "" || s == "." })...)
	if d.own("/" + strings.Join(final, "/")) {
		return nil, nil, nil, refused(NotInFolders)
	}
	have = real
	if len(missing) == 0 {
		have = real[:len(real)-1]
	}
	if fail := d.deny(final, have); fail != nil {
		return nil, nil, nil, fail
	}
	if len(missing) == 0 {
		return real[:len(real)-1], final, nil, nil
	}
	return real, final, final[len(real) : len(final)-1], nil
}

func (d Disk) write(f terms.Folder, parts []string, data []byte) (bool, *failure) {
	have, final, folders, fail := d.target(f, parts)
	if fail != nil {
		return false, fail
	}
	dir, err := open(have)
	if err != nil {
		return false, systemFailure(err)
	}
	defer func() { unix.Close(dir) }()
	for _, name := range folders {
		if err := unix.Mkdirat(dir, name, 0o755); err != nil && !errors.Is(err, unix.EEXIST) {
			return false, systemFailure(err)
		}
		next, err := unix.Openat(dir, name, walkFlags|unix.O_NOFOLLOW, 0)
		if err != nil {
			if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.ENOTDIR) {
				return false, refused(NotAFolder)
			}
			return false, systemFailure(err)
		}
		unix.Close(dir)
		dir = next
	}
	name := final[len(final)-1]
	replaced := false
	var st unix.Stat_t
	if err := unix.Fstatat(dir, name, &st, unix.AT_SYMLINK_NOFOLLOW); err == nil {
		if fail := replaceable(&st); fail != nil {
			return false, fail
		}
		replaced = true
	} else if !errors.Is(err, unix.ENOENT) {
		return false, systemFailure(err)
	}
	b := make([]byte, 8)
	rand.Read(b)
	tmp := ".sleutel-write-" + hex.EncodeToString(b)
	mode := uint32(0o644)
	if replaced {
		mode = 0o600 // until it has the mode of the file it replaces, below
	}
	fd, err := unix.Openat(dir, tmp, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, mode)
	if err != nil {
		return false, systemFailure(err)
	}
	file := os.NewFile(uintptr(fd), tmp)
	if replaced {
		// The file keeps who may read and write it, never more than before, and never an executable bit.
		err = unix.Fchmod(fd, uint32(st.Mode)&0o666)
	}
	if err == nil {
		_, err = file.Write(data)
	}
	if err == nil {
		err = file.Sync()
	}
	if cerr := file.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = unix.Renameat(dir, tmp, dir, name)
	}
	if err != nil {
		unix.Unlinkat(dir, tmp, 0)
		return false, systemFailure(err)
	}
	return replaced, nil
}

// RealFolder is where a folder the person chose really is, every link on the way followed, as the folder of Files is
// kept: each later path is checked against it as the disk has it then.
func RealFolder(p string) (string, error) {
	real, err := filepath.EvalSymlinks(p)
	if err != nil {
		return "", err
	}
	fi, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !fi.IsDir() {
		return "", errNotAFolder
	}
	return filepath.Clean(real), nil
}
