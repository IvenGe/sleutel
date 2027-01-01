// The disk side of Files, shared by every OS: which chosen folder an item is in, what it came to (PROTOCOL.md, Files:
// the answer of an item), and the checks that do not depend on how an OS opens a file. How a path is gone down without
// following a link by itself, read, listed and written is in disk_unix.go and disk_windows.go.
package files

import (
	"encoding/base64"
	"errors"
	"io/fs"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
)

// A Disk is this computer's files as Files sees them: its OS (linux, macos, windows), the person's home folder, the
// client's own folders (its terms, keys, log: never read, listed or written), how text that is read hides what looks
// like a private key or a token (nil: nothing is hidden), and which OS's kind of disk a folder is on when it is not this
// computer's own (OSOf; nil asks the system, DiskOS).
type Disk struct {
	GOOS string
	Home string
	Own  []string
	Hide func(string) (string, int)
	OSOf func(real string) string
}

// Resolved is the Disk with its home folder by its real path, and its own folders by the paths they are named by and by
// their real paths, as a chosen folder is kept by its real path: a home folder reached through a link (Fedora
// Silverblue's /home, a HOME on a linked disk) or ~/.config and ~/.local kept in a dotfiles folder would otherwise let
// the real home folder be chosen without the warning, named after the account, and the client's own files be read and
// written through it. An own folder that is not there yet is resolved by the folders above it that are.
func (d Disk) Resolved() Disk {
	out := d
	out.Home = near(d.Home)
	out.Own = nil
	for _, o := range d.Own {
		out.Own = append(out.Own, o)
		if r := near(o); r != o {
			out.Own = append(out.Own, r)
		}
	}
	return out
}

// near is the real path of p, or of the nearest folder above it that is there with the rest of p after it.
func near(p string) string {
	if p == "" {
		return p
	}
	if r, err := RealFolder(p); err == nil {
		return r
	}
	dir, base := filepath.Dir(p), filepath.Base(p)
	if dir == p || base == p {
		return p
	}
	return filepath.Join(near(dir), base)
}

// diskOS is which OS's kind of disk a folder of this computer is on, when it is not this computer's own.
func (d Disk) diskOS(real []string) string {
	p := strings.Join(real, string(filepath.Separator))
	if d.GOOS != "windows" {
		p = "/" + p
	}
	if d.OSOf != nil {
		return d.OSOf(p)
	}
	return DiskOS(p)
}

// GOOS is this computer's OS as the protocol names it.
func GOOS() string {
	if runtime.GOOS == "darwin" {
		return "macos"
	}
	return runtime.GOOS
}

// A Look is what the question names of an item before it is asked: the size of a file a write replaces (Replaces, -1
// when there is none) or that a download brings.
type Look struct {
	Size     int64
	Replaces int64
}

// failure is how an item ended when it was not done: refused or failed, its reason, and words (a rule's why, or what
// the system said, never a path).
type failure struct {
	status, reason, words string
}

// errNotAFolder is what RealFolder says of a path that is a file.
var errNotAFolder = errors.New("not a folder")

func refused(reason string) *failure { return &failure{status: "refused", reason: reason} }

// systemFailure is a failure of the disk in the system's own words, without the path it named.
func systemFailure(err error) *failure {
	if errors.Is(err, fs.ErrNotExist) {
		return &failure{status: "failed", reason: NotFound}
	}
	var pe *fs.PathError
	if errors.As(err, &pe) {
		err = pe.Err
	}
	var le *linkError
	if errors.As(err, &le) {
		// A folder of a path that was resolved became a link, or no folder, before it was opened: what the question
		// named is no longer where it was, and where it now leads is not looked at.
		return refused(NotInFolders)
	}
	var errno syscall.Errno
	if errors.As(err, &errno) {
		return &failure{status: "failed", words: errno.Error()}
	}
	return &failure{status: "failed", words: "the system refused this"}
}

type linkError struct{ err error }

func (e *linkError) Error() string { return e.err.Error() }

// Folder finds the chosen folder an item names, by the name the client gave it.
func Folder(folders []terms.Folder, name string) (terms.Folder, bool) {
	i := slices.IndexFunc(folders, func(f terms.Folder) bool { return f.Name == name })
	if i < 0 {
		return terms.Folder{}, false
	}
	return folders[i], true
}

// locate reads an item's folder and path, or why it is refused.
func (d Disk) locate(folders []terms.Folder, it Item) (terms.Folder, []string, *failure) {
	f, ok := Folder(folders, it.Folder)
	if !ok {
		return f, nil, refused(NotInFolders)
	}
	parts, reason := Parts(it.Path, d.GOOS)
	if reason != "" {
		return f, nil, refused(reason)
	}
	if it.Op != "list" && len(parts) == 0 {
		return f, nil, refused(NotAFile) // the folder itself is no file
	}
	return f, parts, nil
}

// own says whether a real path is, or lies in, a folder of the client's own.
func (d Disk) own(real string) bool {
	return slices.ContainsFunc(d.Own, func(o string) bool { return Within(real, o, d.GOOS) })
}

// Check sees what an item would do, before the question: whether its path may be taken at all (the folder, the path,
// a write's deny rules, what a download may bring), and what the question names of it. It changes nothing on the disk.
func (d Disk) Check(folders []terms.Folder, it Item) (Look, proto.FileResult, bool) {
	r := proto.FileResult{Op: it.Op, Folder: it.Folder, Path: it.Path}
	f, parts, fail := d.locate(folders, it)
	if fail == nil {
		var look Look
		look, fail = d.look(f, parts, it)
		if fail == nil && it.For == "download" {
			// A download is refused before the question when it could only be refused after it.
			data, size, _, real, failed := d.read(f, parts)
			if fail = failed; fail == nil {
				fail = d.downloadable(f, real, data, size)
			}
		}
		if fail == nil {
			return look, r, true
		}
	}
	return Look{}, fail.into(r), false
}

// downloadable says whether a read for the person's browser may bring this file (its real path, its first bytes, its
// size): it lies in Sleutel out of the chosen folder by its real path, or it is no text. A text file elsewhere never
// goes this way, with nothing of it hidden, whoever asks for it.
func (d Disk) downloadable(f terms.Folder, real []string, data []byte, size int64) *failure {
	root := SplitOS(f.Path, d.GOOS)
	if len(real) > len(root)+1 && (real[len(root)] == Out || caseless(d.GOOS) && strings.EqualFold(real[len(root)], Out)) {
		return nil
	}
	if isText, _, _ := Text(data, size); !isText {
		return nil
	}
	return &failure{status: "refused", reason: NotInFolders, words: DownloadWords}
}

// Do does one item in the chosen folders and says what it came to. The path is read again from the start: what the
// question named may have changed on the disk meanwhile.
func (d Disk) Do(folders []terms.Folder, it Item) proto.FileResult {
	r := proto.FileResult{Op: it.Op, Folder: it.Folder, Path: it.Path}
	f, parts, fail := d.locate(folders, it)
	if fail != nil {
		return fail.into(r)
	}
	switch it.Op {
	case "list":
		entries, skipped, fail := d.list(f, parts)
		if fail != nil {
			return fail.into(r)
		}
		shown, more := Order(entries)
		out := make([]proto.FileEntry, len(shown))
		for i, e := range shown {
			out[i] = proto.FileEntry{Name: e.Name, Kind: e.Kind, Size: e.Size, Modified: e.Modified}
		}
		r.Entries, r.More, r.Skipped = &out, &more, &skipped
	case "read":
		data, size, modified, real, fail := d.read(f, parts)
		if fail == nil && it.For == "download" {
			fail = d.downloadable(f, real, data, size)
		}
		if fail != nil {
			return fail.into(r)
		}
		r.Size, r.Modified = &size, modified
		d.bring(&r, data, size, it.For == "download")
	case "write":
		replaced, fail := d.write(f, parts, it.Bytes)
		if fail != nil {
			return fail.into(r)
		}
		size := int64(len(it.Bytes))
		r.Size, r.Replaced = &size, &replaced
	}
	r.Status = "done"
	return r
}

// bring puts what of a read file comes into its answer: text (with keys and tokens hidden), or its bytes when it is no
// text or the page fetches it for the person (a download), or nothing of a file past 2 MB that is no text.
func (d Disk) bring(r *proto.FileResult, data []byte, size int64, download bool) {
	var left int64
	switch isText, n, l := Text(data, size); {
	case download:
		if size > int64(len(data)) {
			left = size // a download of a cut file would be another file: nothing comes
			break
		}
		s := base64.StdEncoding.EncodeToString(data)
		r.Data, r.Binary = &s, !isText
	case isText:
		text := TextString(data, n)
		if d.Hide != nil {
			text, r.Hidden = d.Hide(text)
		}
		r.Text, left = &text, l
	default:
		r.Binary, left = true, l
		if l == 0 {
			s := base64.StdEncoding.EncodeToString(data)
			r.Data = &s
		}
	}
	r.Left = &left
}

func (f *failure) into(r proto.FileResult) proto.FileResult {
	r.Status, r.Reason, r.Words = f.status, f.reason, f.words
	return r
}

// deny checks a write of a file at a real path in parts against the deny list, on the kind of disk of the folder of it
// that is there (have).
func (d Disk) deny(real, have []string) *failure {
	if rule := DenyOn(real, SplitOS(d.Home, d.GOOS), d.GOOS, d.diskOS(have)); rule != nil {
		return &failure{status: "refused", reason: NeverWritten, words: rule.Why}
	}
	return nil
}
