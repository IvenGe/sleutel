// The new Mac bundle takes the old one's place as a whole, in one step (renamex_np with RENAME_SWAP): there is no
// moment without a bundle, and no mix of the two.
package update

import "golang.org/x/sys/unix"

// swapDirs swaps two folders in one step: each takes the other's name.
func swapDirs(a, b string) error { return unix.RenamexNp(a, b, unix.RENAME_SWAP) }
