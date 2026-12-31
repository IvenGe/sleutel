// The watch of the terms on Windows (DESIGN device-control §2.8, §6.3): ReadDirectoryChangesW on the state folder,
// for every write, rename and removal of the terms file while the client runs.
package store

import (
	"context"
	"os"

	"golang.org/x/sys/windows"
)

// Watch tells onChange of every change of the terms file that the client did not make, while ctx lasts.
func (s *Store) Watch(ctx context.Context, onChange func(why string)) error {
	if err := os.MkdirAll(s.P.Config, 0o700); err != nil {
		return err
	}
	dir, err := windows.UTF16PtrFromString(s.P.Config)
	if err != nil {
		return err
	}
	// Held without FILE_SHARE_DELETE (WatchShare): no other program can rename or remove the folder while it is watched.
	h, err := windows.CreateFile(dir, windows.FILE_LIST_DIRECTORY, WatchShare, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return err
	}
	wctx, cancel := context.WithCancel(ctx)
	closed := make(chan struct{})
	go func() { <-wctx.Done(); windows.CancelIoEx(h, nil); windows.CloseHandle(h); close(closed) }()
	// Remove ends the watch, and waits until the folder is let go, before it removes the folder.
	s.mu.Lock()
	s.endWatch = func() { cancel(); <-closed }
	s.mu.Unlock()
	go func() {
		buf := make([]byte, 64*1024)
		filter := uint32(windows.FILE_NOTIFY_CHANGE_FILE_NAME | windows.FILE_NOTIFY_CHANGE_DIR_NAME | windows.FILE_NOTIFY_CHANGE_LAST_WRITE | windows.FILE_NOTIFY_CHANGE_SIZE | windows.FILE_NOTIFY_CHANGE_SECURITY)
		s.watchLoop(wctx, func() ([]string, bool, error) {
			var n uint32
			if err := windows.ReadDirectoryChanges(h, &buf[0], uint32(len(buf)), false, filter, &n, nil, 0); err != nil {
				return nil, false, err
			}
			// A buffer too small for every change (n is 0) is read as a change of the terms: the client looks at the file.
			return changedNames(buf[:n]), n == 0, nil
		}, onChange)
	}()
	return nil
}
