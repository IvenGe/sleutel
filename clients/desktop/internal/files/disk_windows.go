//go:build windows

// Files on Windows. What an item names is opened the way Windows opens it, following every symlink, junction and other
// reparse point on the way, and then the handle itself says where it is (GetFinalPathNameByHandle, which also gives long
// names for short 8.3 ones): only that real path counts, and it must lie in the chosen folder, whose own handle is
// checked the same way at each job. A file is read and a folder listed through the very handle that was checked. A write
// opens the folders of its path one inside the other by handle (NtCreateFile with the one before as its root), checking
// each, makes the folders it needs there, looks at its target without following it (FILE_OPEN_REPARSE_POINT: a link or
// junction there is never replaced), writes a new file under another name in that folder and renames it in place of the
// old one by its handle, into the folder's handle, so no path is read twice. A file in place of an old one gets the old
// one's access list, less the right to run it (a new file would take its folder's, and a private file would no longer
// be); a read-only file is never replaced.
package files

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"strings"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"

	"sleutel/client/internal/terms"
)

const (
	fileNameNormalized = 0x0 // GetFinalPathNameByHandle: the normalized name, with a drive letter (VOLUME_NAME_DOS, 0)
	fileAddFile        = 0x2
	fileAddSubdir      = 0x4
	fileIDBothDirInfo  = 10 // FileIdBothDirectoryInfo, the first call; FileIdBothDirectoryRestartInfo is 11
)

var shareAll = uint32(windows.FILE_SHARE_READ | windows.FILE_SHARE_WRITE | windows.FILE_SHARE_DELETE)

// long is a path as CreateFile takes it past 260 characters.
func long(p string) string {
	switch {
	case strings.HasPrefix(p, `\\?\`):
		return p
	case strings.HasPrefix(p, `\\`):
		return `\\?\UNC\` + p[2:]
	}
	return `\\?\` + p
}

// openPath opens what a path names, a file or a folder, following what Windows follows.
func openPath(p string, access uint32) (windows.Handle, error) {
	name, err := windows.UTF16PtrFromString(long(p))
	if err != nil {
		return 0, err
	}
	return windows.CreateFile(name, access|windows.SYNCHRONIZE, shareAll, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
}

// finalPath is where an open handle really is, as a path with a drive letter or as \\server\share\….
func finalPath(h windows.Handle) (string, error) {
	buf := make([]uint16, 512)
	for {
		n, err := windows.GetFinalPathNameByHandle(h, &buf[0], uint32(len(buf)), fileNameNormalized)
		if err != nil {
			return "", err
		}
		if int(n) < len(buf) {
			p := string(utf16.Decode(buf[:n]))
			if strings.HasPrefix(p, `\\?\UNC\`) {
				return `\\` + p[8:], nil
			}
			return strings.TrimPrefix(p, `\\?\`), nil
		}
		buf = make([]uint16, n+1)
	}
}

type info struct {
	attrs    uint32
	size     int64
	modified int64
}

func infoOf(h windows.Handle) (info, error) {
	var fi windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &fi); err != nil {
		return info{}, err
	}
	return info{attrs: fi.FileAttributes, size: int64(fi.FileSizeHigh)<<32 | int64(fi.FileSizeLow), modified: filetimeMs(fi.LastWriteTime)}, nil
}

func filetimeMs(ft windows.Filetime) int64 { return ft.Nanoseconds() / 1e6 }

func (i info) dir() bool { return i.attrs&windows.FILE_ATTRIBUTE_DIRECTORY != 0 }

// linkLike says whether an open handle is a link of some kind itself: a symlink, a junction, a mount point, any reparse
// point whose tag is a name surrogate (it names another place). A cloud file of OneDrive or a deduplicated file is a
// reparse point too, but no link: it is the file.
func linkLike(h windows.Handle) bool {
	var tag [2]uint32 // FILE_ATTRIBUTE_TAG_INFO: FileAttributes, ReparseTag
	if windows.GetFileInformationByHandleEx(h, windows.FileAttributeTagInfo, (*byte)(unsafe.Pointer(&tag[0])), 8) != nil {
		return true // what cannot be told is taken as a link: it is not replaced
	}
	return tag[0]&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 && tag[1]&0x20000000 != 0
}

// checked opens a path and checks where it really is: in the chosen folder and in no folder of the client's own.
func (d Disk) checked(f terms.Folder, p string, access uint32) (windows.Handle, info, *failure) {
	h, err := openPath(p, access)
	if err != nil {
		return 0, info{}, winFailure(err)
	}
	real, err := finalPath(h)
	if err == nil && (!Within(real, f.Path, "windows") || d.own(real)) {
		err = errOutside
	}
	var i info
	if err == nil {
		i, err = infoOf(h)
	}
	if err == nil {
		if t, _ := windows.GetFileType(h); t != windows.FILE_TYPE_DISK {
			err = errNotAFile
		}
	}
	if err != nil {
		windows.CloseHandle(h)
		return 0, info{}, winFailure(err)
	}
	return h, i, nil
}

var (
	errOutside  = errors.New("outside the chosen folder")
	errNotAFile = errors.New("no regular file or folder")
)

func winFailure(err error) *failure {
	switch {
	case errors.Is(err, errOutside):
		return refused(NotInFolders)
	case errors.Is(err, errNotAFile), errors.Is(err, windows.ERROR_CANT_RESOLVE_FILENAME), errors.Is(err, windows.STATUS_REPARSE_POINT_NOT_RESOLVED),
		errors.Is(err, windows.STATUS_TOO_MANY_LINKS), errors.Is(err, windows.STATUS_FILE_IS_A_DIRECTORY):
		return refused(NotAFile)
	case errors.Is(err, windows.ERROR_DIRECTORY), errors.Is(err, windows.STATUS_NOT_A_DIRECTORY):
		return refused(NotAFolder)
	case errors.Is(err, windows.ERROR_FILE_NOT_FOUND), errors.Is(err, windows.ERROR_PATH_NOT_FOUND), errors.Is(err, windows.STATUS_OBJECT_NAME_NOT_FOUND),
		errors.Is(err, windows.STATUS_OBJECT_PATH_NOT_FOUND):
		return &failure{status: "failed", reason: NotFound}
	}
	var st windows.NTStatus
	if errors.As(err, &st) {
		return systemFailure(st.Errno())
	}
	return systemFailure(err)
}

func (d Disk) pathOf(f terms.Folder, parts []string) string {
	if len(parts) == 0 {
		return f.Path
	}
	return strings.TrimRight(f.Path, `\`) + `\` + strings.Join(parts, `\`)
}

// root opens the chosen folder itself and checks that it is still there, by its real path: a folder that became a
// junction elsewhere since it was chosen is not used.
func (d Disk) root(f terms.Folder, access uint32) (windows.Handle, *failure) {
	h, err := openPath(f.Path, access)
	if err != nil {
		return 0, winFailure(err)
	}
	if real, err := finalPath(h); err != nil || !strings.EqualFold(strings.TrimRight(real, `\`), strings.TrimRight(f.Path, `\`)) {
		windows.CloseHandle(h)
		return 0, refused(NotInFolders)
	}
	return h, nil
}

func (d Disk) look(f terms.Folder, parts []string, it Item) (Look, *failure) {
	look := Look{Replaces: -1}
	if it.Op == "write" {
		dir, name, _, fail := d.parent(f, parts, false)
		if fail != nil {
			return look, fail
		}
		defer windows.CloseHandle(dir)
		if old, there, fail := targetOf(dir, name); fail != nil {
			return look, fail
		} else if there {
			look.Replaces = old
		}
		look.Size = int64(len(it.Bytes))
		return look, nil
	}
	r, fail := d.root(f, 0)
	if fail != nil {
		return look, fail
	}
	windows.CloseHandle(r)
	h, i, fail := d.checked(f, d.pathOf(f, parts), windows.FILE_READ_ATTRIBUTES)
	if fail != nil {
		return look, fail
	}
	windows.CloseHandle(h)
	switch {
	case it.Op == "list" && !i.dir():
		return look, refused(NotAFolder)
	case it.Op == "read" && i.dir():
		return look, refused(NotAFile)
	}
	look.Size = i.size
	return look, nil
}

func (d Disk) list(f terms.Folder, parts []string) ([]Entry, int, *failure) {
	r, fail := d.root(f, 0)
	if fail != nil {
		return nil, 0, fail
	}
	windows.CloseHandle(r)
	p := d.pathOf(f, parts)
	h, i, fail := d.checked(f, p, windows.FILE_LIST_DIRECTORY|windows.FILE_READ_ATTRIBUTES)
	if fail != nil {
		return nil, 0, fail
	}
	defer windows.CloseHandle(h)
	if !i.dir() {
		return nil, 0, refused(NotAFolder)
	}
	real, _ := finalPath(h)
	var entries []Entry
	skipped := 0
	buf := make([]byte, 64<<10)
	for {
		err := windows.GetFileInformationByHandleEx(h, fileIDBothDirInfo, &buf[0], uint32(len(buf)))
		if errors.Is(err, windows.ERROR_NO_MORE_FILES) {
			break
		}
		if err != nil {
			return nil, 0, winFailure(err)
		}
		for off := 0; ; {
			e := buf[off:]
			next := binary.LittleEndian.Uint32(e[0:])
			attrs := binary.LittleEndian.Uint32(e[56:])
			nameLen := binary.LittleEndian.Uint32(e[60:])
			u := make([]uint16, nameLen/2)
			for k := range u {
				u[k] = binary.LittleEndian.Uint16(e[104+2*k:])
			}
			name := string(utf16.Decode(u))
			// A name no path of a job can name is left out and counted: a read of it would be refused.
			if ps, reason := Parts(name, "windows"); name != "." && name != ".." && (reason != "" || len(ps) != 1 || ps[0] != name) {
				skipped++
			} else if name != "." && name != ".." {
				en := Entry{Name: name, Kind: "file", Size: int64(binary.LittleEndian.Uint64(e[40:])), Modified: filetimeMs(windows.Filetime{
					LowDateTime: binary.LittleEndian.Uint32(e[24:]), HighDateTime: binary.LittleEndian.Uint32(e[28:])})}
				if attrs&windows.FILE_ATTRIBUTE_DIRECTORY != 0 {
					en.Kind, en.Size = "folder", 0
				}
				ok := !d.own(strings.TrimRight(real, `\`) + `\` + name)
				if ok && attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
					// A link or a junction is listed by where it leads, when that is in the chosen folder.
					lh, li, fail := d.checked(f, strings.TrimRight(real, `\`)+`\`+name, windows.FILE_READ_ATTRIBUTES)
					if ok = fail == nil; ok {
						windows.CloseHandle(lh)
						en.Kind, en.Size, en.Modified = "file", li.size, li.modified
						if li.dir() {
							en.Kind, en.Size = "folder", 0
						}
					}
				}
				if ok {
					entries = append(entries, en)
				} else {
					skipped++
				}
			}
			if next == 0 {
				break
			}
			off += int(next)
		}
	}
	return entries, skipped, nil
}

// read reads the first ReadBytes of a file: its bytes, size and time, and the real path it was read at.
func (d Disk) read(f terms.Folder, parts []string) ([]byte, int64, int64, []string, *failure) {
	r, fail := d.root(f, 0)
	if fail != nil {
		return nil, 0, 0, nil, fail
	}
	windows.CloseHandle(r)
	h, i, fail := d.checked(f, d.pathOf(f, parts), windows.GENERIC_READ)
	if fail != nil {
		return nil, 0, 0, nil, fail
	}
	if i.dir() {
		windows.CloseHandle(h)
		return nil, 0, 0, nil, refused(NotAFile)
	}
	real, err := finalPath(h)
	if err != nil {
		windows.CloseHandle(h)
		return nil, 0, 0, nil, winFailure(err)
	}
	file := os.NewFile(uintptr(h), "file")
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, ReadBytes))
	if err != nil {
		return nil, 0, 0, nil, winFailure(err)
	}
	return data, max(i.size, int64(len(data))), i.modified, SplitOS(real, "windows"), nil
}

// ntOpen opens a name inside a folder's handle (NtCreateFile with that handle as its root).
func ntOpen(root windows.Handle, name string, access, disposition, options uint32) (windows.Handle, error) {
	u, err := windows.NewNTUnicodeString(name)
	if err != nil {
		return 0, err
	}
	oa := windows.OBJECT_ATTRIBUTES{RootDirectory: root, ObjectName: u, Attributes: windows.OBJ_CASE_INSENSITIVE}
	oa.Length = uint32(unsafe.Sizeof(oa))
	var h windows.Handle
	var iosb windows.IO_STATUS_BLOCK
	err = windows.NtCreateFile(&h, access|windows.SYNCHRONIZE, &oa, &iosb, nil, windows.FILE_ATTRIBUTE_NORMAL, shareAll, disposition,
		options|windows.FILE_SYNCHRONOUS_IO_NONALERT, 0, 0)
	if err != nil {
		return 0, err
	}
	return h, nil
}

// parent opens the folder a write goes in, one folder inside the other from the chosen one, checking where each really
// is, and (make) makes the folders that are not there; it checks the write's real path against the deny list before it
// makes anything. It gives the folder's handle and the file's name.
func (d Disk) parent(f terms.Folder, parts []string, create bool) (windows.Handle, string, []string, *failure) {
	dir, fail := d.root(f, windows.FILE_LIST_DIRECTORY|fileAddFile|fileAddSubdir|windows.FILE_TRAVERSE)
	if fail != nil {
		return 0, "", nil, fail
	}
	real, _ := finalPath(dir)
	var missing []string
	for _, p := range parts[:len(parts)-1] {
		if missing != nil {
			missing = append(missing, p)
			continue
		}
		next, err := ntOpen(dir, p, windows.FILE_LIST_DIRECTORY|fileAddFile|fileAddSubdir|windows.FILE_TRAVERSE, windows.FILE_OPEN, windows.FILE_DIRECTORY_FILE)
		if errors.Is(err, windows.STATUS_OBJECT_NAME_NOT_FOUND) {
			missing = []string{p}
			continue
		}
		if err != nil {
			windows.CloseHandle(dir)
			return 0, "", nil, winFailure(err)
		}
		windows.CloseHandle(dir)
		dir = next
		if real, err = finalPath(dir); err != nil || !Within(real, f.Path, "windows") || d.own(real) {
			windows.CloseHandle(dir)
			return 0, "", nil, refused(NotInFolders)
		}
	}
	name := parts[len(parts)-1]
	final := append(SplitOS(real, "windows"), append(append([]string{}, missing...), name)...)
	if d.own(strings.Join(final, `\`)) {
		windows.CloseHandle(dir)
		return 0, "", nil, refused(NotInFolders)
	}
	if fail := d.deny(final, SplitOS(real, "windows")); fail != nil {
		windows.CloseHandle(dir)
		return 0, "", nil, fail
	}
	if !create {
		return dir, name, missing, nil
	}
	for _, p := range missing {
		next, err := ntOpen(dir, p, windows.FILE_LIST_DIRECTORY|fileAddFile|fileAddSubdir|windows.FILE_TRAVERSE, windows.FILE_OPEN_IF, windows.FILE_DIRECTORY_FILE|windows.FILE_OPEN_REPARSE_POINT)
		windows.CloseHandle(dir)
		if err != nil {
			return 0, "", nil, winFailure(err)
		}
		dir = next
		if i, err := infoOf(dir); err != nil || linkLike(dir) || !i.dir() {
			windows.CloseHandle(dir)
			return 0, "", nil, refused(NotAFolder)
		}
	}
	return dir, name, missing, nil
}

// targetOf looks at a write's target without following it: there or not, and the size of the file it replaces; a link,
// a junction or a folder there is never replaced.
func targetOf(dir windows.Handle, name string) (int64, bool, *failure) {
	h, err := ntOpen(dir, name, windows.FILE_READ_ATTRIBUTES, windows.FILE_OPEN, windows.FILE_OPEN_REPARSE_POINT)
	if errors.Is(err, windows.STATUS_OBJECT_NAME_NOT_FOUND) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, winFailure(err)
	}
	defer windows.CloseHandle(h)
	i, err := infoOf(h)
	if err != nil {
		return 0, false, winFailure(err)
	}
	if i.dir() || linkLike(h) {
		return 0, false, refused(NotAFile)
	}
	if i.attrs&windows.FILE_ATTRIBUTE_READONLY != 0 {
		return 0, false, &failure{status: "refused", reason: NotAFile, words: ReadOnlyWords}
	}
	return i.size, true, nil
}

// keepAccess gives the new file h the access list of the file name in dir that it replaces, without the right to run
// it: a file only its owner could read stays so, where a new file would take its folder's list. An old file whose list
// cannot be read, or that has none, leaves the new one as its folder makes it.
func keepAccess(dir windows.Handle, name string, h windows.Handle) error {
	old, err := ntOpen(dir, name, windows.READ_CONTROL, windows.FILE_OPEN, windows.FILE_OPEN_REPARSE_POINT|windows.FILE_NON_DIRECTORY_FILE)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(old)
	sd, err := windows.GetSecurityInfo(old, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return nil
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		return nil
	}
	for k := 0; k < int(dacl.AceCount); k++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if windows.GetAce(dacl, uint32(k), &ace) == nil && ace.Header.AceType == windows.ACCESS_ALLOWED_ACE_TYPE {
			ace.Mask &^= windows.FILE_EXECUTE | windows.GENERIC_EXECUTE
		}
	}
	info := windows.SECURITY_INFORMATION(windows.DACL_SECURITY_INFORMATION | windows.UNPROTECTED_DACL_SECURITY_INFORMATION)
	if control, _, err := sd.Control(); err == nil && control&windows.SE_DACL_PROTECTED != 0 {
		info = windows.DACL_SECURITY_INFORMATION | windows.PROTECTED_DACL_SECURITY_INFORMATION
	}
	return windows.SetSecurityInfo(h, windows.SE_FILE_OBJECT, info, nil, nil, dacl, nil)
}

func (d Disk) write(f terms.Folder, parts []string, data []byte) (bool, *failure) {
	dir, name, _, fail := d.parent(f, parts, true)
	if fail != nil {
		return false, fail
	}
	defer windows.CloseHandle(dir)
	_, replaced, fail := targetOf(dir, name)
	if fail != nil {
		return false, fail
	}
	b := make([]byte, 8)
	rand.Read(b)
	tmp := ".sleutel-write-" + hex.EncodeToString(b)
	h, err := ntOpen(dir, tmp, windows.GENERIC_WRITE|windows.DELETE|windows.WRITE_DAC, windows.FILE_CREATE, windows.FILE_NON_DIRECTORY_FILE)
	if err != nil {
		return false, winFailure(err)
	}
	file := os.NewFile(uintptr(h), tmp)
	defer file.Close()
	if replaced {
		err = keepAccess(dir, name, h)
	}
	if err == nil {
		_, err = file.Write(data)
	}
	if err == nil {
		err = file.Sync()
	}
	if err == nil {
		err = renameInto(h, dir, name)
	}
	if err != nil {
		deleteOpen(h)
		return false, winFailure(err)
	}
	return replaced, nil
}

// renameInto renames an open file to a name in a folder's handle, in place of a file there (FILE_RENAME_INFO).
func renameInto(h, dir windows.Handle, name string) error {
	u := utf16.Encode([]rune(name))
	ptr := int(unsafe.Sizeof(uintptr(0)))
	buf := make([]byte, 2*ptr+4+2*len(u)+2)
	buf[0] = 1 // ReplaceIfExists
	if ptr == 8 {
		binary.LittleEndian.PutUint64(buf[ptr:], uint64(dir))
	} else {
		binary.LittleEndian.PutUint32(buf[ptr:], uint32(dir))
	}
	binary.LittleEndian.PutUint32(buf[2*ptr:], uint32(2*len(u)))
	for i, c := range u {
		binary.LittleEndian.PutUint16(buf[2*ptr+4+2*i:], c)
	}
	return windows.SetFileInformationByHandle(h, windows.FileRenameInfo, &buf[0], uint32(len(buf)))
}

// deleteOpen deletes an open file when it is closed (FILE_DISPOSITION_INFO).
func deleteOpen(h windows.Handle) {
	one := []byte{1, 0, 0, 0}
	windows.SetFileInformationByHandle(h, windows.FileDispositionInfo, &one[0], uint32(len(one)))
}

// RealFolder is where a folder the person chose really is, as the system resolves it when it opens it (links,
// junctions and mapped drives followed): each later path is checked against that same final path.
func RealFolder(p string) (string, error) {
	h, err := openPath(p, 0)
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(h)
	i, err := infoOf(h)
	if err != nil {
		return "", err
	}
	if !i.dir() {
		return "", errNotAFolder
	}
	return finalPath(h)
}
