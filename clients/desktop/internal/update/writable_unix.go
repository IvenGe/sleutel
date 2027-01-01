//go:build linux || darwin

// Whether the client's folder can be written, asked of the system (access(2) with W_OK) without writing anything there.
package update

import "golang.org/x/sys/unix"

func writable(dir string) bool { return unix.Access(dir, unix.W_OK) == nil }
