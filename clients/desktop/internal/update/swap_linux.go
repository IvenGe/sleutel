// The Mac's bundle is put in place by swapping two folders at once; on Linux, where the tests of that run, the same
// swap is renameat2 with RENAME_EXCHANGE, or three renames on a disk that has no such swap.
package update

import (
	"errors"

	"golang.org/x/sys/unix"
)

// swapDirs swaps two folders: each takes the other's name.
func swapDirs(a, b string) error {
	err := unix.Renameat2(unix.AT_FDCWD, a, unix.AT_FDCWD, b, unix.RENAME_EXCHANGE)
	if errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EOPNOTSUPP) {
		return swapByRenames(a, b)
	}
	return err
}
