//go:build !linux && !darwin

// Whether Update may put a new version in the client's folder. Windows tells a folder's rights only by trying, so an
// empty file under Update's own prefix is made there and removed at once; it holds nothing of an update. The client's
// own folder under %LOCALAPPDATA% is the person's alone; who else may change a folder is told by its access list, which
// this does not read (clients/README.md, Updates).
package update

import "os"

func folderWhy(dir string) error {
	f, err := os.CreateTemp(dir, updatePrefix+"probe-*")
	if err != nil {
		return ErrPackaged
	}
	name := f.Name()
	f.Close()
	os.Remove(name)
	return nil
}
