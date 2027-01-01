//go:build !linux && !darwin

// Whether the client's folder can be written. Windows tells a folder's rights only by trying, so an empty file under
// Update's own prefix is made there and removed at once; it holds nothing of an update.
package update

import "os"

func writable(dir string) bool {
	f, err := os.CreateTemp(dir, updatePrefix+"probe-*")
	if err != nil {
		return false
	}
	name := f.Name()
	f.Close()
	os.Remove(name)
	return true
}
