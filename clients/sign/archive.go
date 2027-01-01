// What a client's Update takes out of each file of a release (clients/desktop/internal/update/archive.go), checked by
// verify --files after the sums: the program sleutel-client-linux-<arch>/sleutel-client in the Linux .tar.gz, the one
// sleutel-client.exe in the Windows .zip, and the whole "Sleutel client.app" with its program and Info.plist in the
// Mac's .zip. A file re-made by hand (a Windows program signed and zipped again, say) that no client could install then
// fails here, before its manifest is signed, instead of in every client after the release is published.
package main

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"fmt"
	"io"
	"os"
	"path"
	"regexp"
	"strings"
)

var (
	linuxFile   = regexp.MustCompile(`^sleutel-client-linux-([a-z0-9]+)\.tar\.gz$`)
	windowsFile = regexp.MustCompile(`^sleutel-client-windows-([a-z0-9]+)\.zip$`)
)

const macFile, bundle = "sleutel-client-macos.zip", "Sleutel client.app"

// clean says whether an entry's name stays inside the archive.
func clean(n string) bool {
	t := strings.TrimSuffix(n, "/")
	return t != "" && !strings.HasPrefix(n, "/") && !strings.Contains(n, `\`) && path.Clean(t) == t && t != ".." && !strings.HasPrefix(t, "../")
}

// checkArchive checks the file p of the release named name; files of other names (the APK, which Android checks) pass.
func checkArchive(name, p string) error {
	switch {
	case linuxFile.MatchString(name):
		want := "sleutel-client-linux-" + linuxFile.FindStringSubmatch(name)[1] + "/sleutel-client"
		if n, err := countTar(p, want); err != nil || n != 1 {
			return fmt.Errorf("%s does not hold %s once, the program a client's Update takes out of it (build it with clients/build.sh)", name, want)
		}
	case windowsFile.MatchString(name):
		if n, err := countZip(p, func(f *zip.File) bool { return f.Name == "sleutel-client.exe" && f.Mode().IsRegular() }, nil); err != nil || n != 1 {
			return fmt.Errorf("%s does not hold sleutel-client.exe once, the program a client's Update takes out of it: zip the (signed) program alone under that name", name)
		}
	case name == macFile:
		inside := func(f *zip.File) bool {
			return (f.Name == bundle+"/" || strings.HasPrefix(f.Name, bundle+"/")) && (f.Mode().IsDir() || f.Mode().IsRegular())
		}
		needed := map[string]bool{bundle + "/Contents/MacOS/sleutel-client": false, bundle + "/Contents/Info.plist": false}
		n, err := countZip(p, func(f *zip.File) bool {
			if _, ok := needed[f.Name]; ok {
				needed[f.Name] = true
			}
			return true
		}, inside)
		if err != nil || n == 0 || !needed[bundle+"/Contents/MacOS/sleutel-client"] || !needed[bundle+"/Contents/Info.plist"] {
			return fmt.Errorf("%s does not hold %s alone, with Contents/MacOS/sleutel-client and Contents/Info.plist, which a client's Update puts in place as a whole", name, bundle)
		}
	}
	return nil
}

// countTar counts the regular entries named want of a .tar.gz whose every name is clean.
func countTar(p, want string) (int, error) {
	f, err := os.Open(p)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return 0, err
	}
	tr, n := tar.NewReader(gz), 0
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return n, nil
		}
		if err != nil || !clean(h.Name) {
			return 0, fmt.Errorf("not an archive of clients/build.sh")
		}
		if h.Name == want {
			if h.Typeflag != tar.TypeReg {
				return 0, fmt.Errorf("not a program")
			}
			n++
		}
	}
}

// countZip counts the entries of a .zip that match, once every name is clean and, with all, each entry passes all.
func countZip(p string, match, all func(*zip.File) bool) (int, error) {
	zr, err := zip.OpenReader(p)
	if err != nil {
		return 0, err
	}
	defer zr.Close()
	n, seen := 0, map[string]bool{}
	for _, f := range zr.File {
		if !clean(f.Name) || seen[f.Name] && all != nil || all != nil && !all(f) {
			return 0, fmt.Errorf("not an archive of clients/build.sh")
		}
		seen[f.Name] = true
		if match(f) {
			n++
		}
	}
	return n, nil
}
