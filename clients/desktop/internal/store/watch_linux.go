//go:build linux

package store

import (
	"context"
	"os"
	"strings"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Watch tells onChange of every change of the terms file that the client did not make, while ctx lasts (inotify on the
// folder: a write, a file moved in its place, the file gone).
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	if err := os.MkdirAll(s.P.Config, 0o700); err != nil {
		return err
	}
	fd, err := unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
	if err != nil {
		return err
	}
	if _, err := unix.InotifyAddWatch(fd, s.P.Config, unix.IN_CLOSE_WRITE|unix.IN_MOVED_TO|unix.IN_MOVED_FROM|unix.IN_DELETE|unix.IN_MODIFY|unix.IN_DELETE_SELF|unix.IN_MOVE_SELF); err != nil {
		unix.Close(fd)
		return err
	}
	f := os.NewFile(uintptr(fd), "inotify")
	go func() { <-ctx.Done(); f.Close() }()
	go func() {
		buf := make([]byte, 64*1024)
		for {
			n, err := f.Read(buf)
			if err != nil {
				return
			}
			touched := false
			for off := 0; off+unix.SizeofInotifyEvent <= n; {
				ev := (*unix.InotifyEvent)(unsafe.Pointer(&buf[off]))
				name := strings.TrimRight(string(buf[off+unix.SizeofInotifyEvent:off+unix.SizeofInotifyEvent+int(ev.Len)]), "\x00")
				if name == "terms.json" || ev.Mask&(unix.IN_DELETE_SELF|unix.IN_MOVE_SELF) != 0 {
					touched = true
				}
				off += unix.SizeofInotifyEvent + int(ev.Len)
			}
			// Whether the client still runs is looked at once the file was read: what is seen after it ended (its folder
			// removed then) is not told, so nothing writes the terms back.
			if touched && !s.gone() && !s.ours() && ctx.Err() == nil {
				onChange(ChangedText)
			}
		}
	}()
	return nil
}
