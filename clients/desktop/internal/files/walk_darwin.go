// How Files on macOS opens the folders of a path it goes down: macOS has no O_PATH, so each folder is opened to read.
package files

import "golang.org/x/sys/unix"

const walkFlags = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_CLOEXEC
