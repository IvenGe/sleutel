// The files of a release as clients/build.sh makes them, read in memory once their sum matched the signed manifest:
// the program out of the Linux .tar.gz and the Windows .zip, and the whole bundle out of the Mac's .zip. Only the
// entries the build writes are taken; a name that leaves its folder, a link or anything but files and folders in the
// bundle, and a second copy of the program are refused, so a release's archive cannot write anywhere else.
package update

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// bundleName is the Mac client's bundle, at the top of its .zip.
const bundleName = "Sleutel client.app"

// maxUnpacked caps what an archive unpacks to.
var maxUnpacked int64 = 400 << 20

var errArchive = errors.New("the release's archive is not the one clients/build.sh makes")

// cleanName says whether an entry's name stays inside the archive: relative, with / only, and nothing to climb out by.
func cleanName(n string) bool {
	t := strings.TrimSuffix(n, "/")
	return t != "" && !strings.HasPrefix(n, "/") && !strings.Contains(n, `\`) && path.Clean(t) == t && !strings.HasPrefix(t, "../") && t != ".." && !strings.Contains(t, "/../")
}

func readCapped(r io.Reader, left *int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, *left+1))
	if err != nil {
		return nil, err
	}
	if *left -= int64(len(b)); *left < 0 {
		return nil, errArchive
	}
	return b, nil
}

// programOfTarGz takes the one regular file named want out of a .tar.gz.
func programOfTarGz(b []byte, want string) ([]byte, error) {
	gz, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, errArchive
	}
	tr := tar.NewReader(gz)
	left := maxUnpacked
	var found []byte
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil || !cleanName(h.Name) {
			return nil, errArchive
		}
		if h.Name != want {
			continue
		}
		if h.Typeflag != tar.TypeReg || found != nil {
			return nil, errArchive
		}
		if found, err = readCapped(tr, &left); err != nil {
			return nil, errArchive
		}
	}
	if found == nil {
		return nil, errArchive
	}
	return found, nil
}

// programOfZip takes the one regular file named want out of a .zip.
func programOfZip(b []byte, want string) ([]byte, error) {
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		return nil, errArchive
	}
	left := maxUnpacked
	var found []byte
	for _, f := range zr.File {
		if !cleanName(f.Name) {
			return nil, errArchive
		}
		if f.Name != want {
			continue
		}
		if !f.Mode().IsRegular() || found != nil {
			return nil, errArchive
		}
		rc, err := f.Open()
		if err != nil {
			return nil, errArchive
		}
		found, err = readCapped(rc, &left)
		rc.Close()
		if err != nil {
			return nil, errArchive
		}
	}
	if found == nil {
		return nil, errArchive
	}
	return found, nil
}

// A treeFile is a file or folder of a bundle, by its path inside the bundle.
type treeFile struct {
	rel  string
	dir  bool
	exec bool
	data []byte
}

// bundleOfZip takes a whole bundle out of a .zip: every entry lies inside top/, is a file or a folder, and the bundle
// holds its program and its Info.plist.
func bundleOfZip(b []byte, top string) ([]treeFile, error) {
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		return nil, errArchive
	}
	left := maxUnpacked
	var out []treeFile
	seen := map[string]bool{}
	for _, f := range zr.File {
		rel, ok := strings.CutPrefix(f.Name, top+"/")
		if !cleanName(f.Name) || !ok && f.Name != top+"/" {
			return nil, errArchive
		}
		rel = strings.TrimSuffix(rel, "/")
		if rel == "" {
			continue
		}
		if seen[rel] {
			return nil, errArchive
		}
		seen[rel] = true
		switch m := f.Mode(); {
		case m.IsDir():
			out = append(out, treeFile{rel: rel, dir: true})
		case m.IsRegular():
			rc, err := f.Open()
			if err != nil {
				return nil, errArchive
			}
			data, err := readCapped(rc, &left)
			rc.Close()
			if err != nil {
				return nil, errArchive
			}
			out = append(out, treeFile{rel: rel, exec: m.Perm()&0o111 != 0, data: data})
		default:
			return nil, errArchive // a link, a device, anything but a file or a folder
		}
	}
	if !seen["Contents/MacOS/sleutel-client"] || !seen["Contents/Info.plist"] {
		return nil, errArchive
	}
	return out, nil
}

// writeTree writes a bundle at dir, which must not exist yet: folders 0755, programs 0755, the rest 0644.
func writeTree(dir string, files []treeFile) error {
	if err := os.Mkdir(dir, 0o755); err != nil {
		return err
	}
	for _, f := range files {
		p := filepath.Join(dir, filepath.FromSlash(f.rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		if f.dir {
			if err := os.MkdirAll(p, 0o755); err != nil {
				return err
			}
			continue
		}
		mode := fs.FileMode(0o644)
		if f.exec {
			mode = 0o755
		}
		w, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
		if err != nil {
			return err
		}
		_, err = w.Write(f.data)
		if err == nil {
			err = w.Chmod(mode)
		}
		if err == nil {
			err = w.Sync()
		}
		if cerr := w.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// swapByRenames swaps two folders by three renames, where the system has no swap of its own; the old one is put back
// when the new one cannot take its name.
func swapByRenames(a, b string) error {
	aside := b + ".swap"
	if err := rename(b, aside); err != nil {
		return err
	}
	if err := rename(a, b); err != nil {
		rename(aside, b)
		return err
	}
	return rename(aside, a)
}
