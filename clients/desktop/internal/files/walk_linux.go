// How Files on Linux opens the folders of a path it goes down: O_PATH, which needs no right to read a folder to pass
// through it, as the kernel's own lookup does.
package files

import "golang.org/x/sys/unix"

const walkFlags = unix.O_PATH | unix.O_DIRECTORY | unix.O_CLOEXEC
