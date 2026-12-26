//go:build linux

package store

import (
	"crypto/sha256"
	"os"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"

	"sleutel/client/internal/terms"
)

// readsOf tells each time a file of dir named name was read (opened to read, then closed).
func readsOf(t *testing.T, dir, name string) <-chan struct{} {
	t.Helper()
	fd, err := unix.InotifyInit1(unix.IN_CLOEXEC)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := unix.InotifyAddWatch(fd, dir, unix.IN_CLOSE_NOWRITE); err != nil {
		t.Fatal(err)
	}
	f := os.NewFile(uintptr(fd), "inotify")
	t.Cleanup(func() { f.Close() })
	reads := make(chan struct{}, 16)
	go func() {
		buf := make([]byte, 4096)
		for {
			n, err := f.Read(buf)
			if err != nil {
				return
			}
			for off := 0; off+unix.SizeofInotifyEvent <= n; {
				ev := (*unix.InotifyEvent)(unsafe.Pointer(&buf[off]))
				if strings.TrimRight(string(buf[off+unix.SizeofInotifyEvent:off+unix.SizeofInotifyEvent+int(ev.Len)]), "\x00") == name {
					reads <- struct{}{}
				}
				off += unix.SizeofInotifyEvent + int(ev.Len)
			}
		}
	}()
	return reads
}

// Two writes of the client's own in a row (narrow the terms, then pause, from the command line): the watch, woken by the
// first, looks at the file while the second is being written, which holds the lock and has noted what it writes. Both
// writes are the client's own. Before, the watch read the first file without the lock and then held it against the
// note of the second: the client took its own two writes for another program's change, turned everything off and
// paused, and said that another program had changed its terms.
func TestTwoWritesOfTheClientsOwnInARowAreItsOwn(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	if err := st.Save(withCommands(terms.Ask)); err != nil {
		t.Fatal(err)
	}
	reads := readsOf(t, p.Config, "terms.json")
	// The second write begins: it holds the lock, and has noted what it writes.
	st.mu.Lock()
	second := []byte(`{"state":{"terms":{}},"mac":"the second write"}`)
	st.last = sha256.Sum256(second)
	ours := make(chan bool, 1)
	go func() { ours <- st.ours() }() // the watch, woken by the first write, looks
	select {
	case <-reads: // it read the file of the first write
	case <-time.After(500 * time.Millisecond): // it waits for the lock before it reads
	}
	err := writeFile(st.file(), second)
	st.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if !<-ours {
		t.Error("the client took its own two writes in a row for another program's change")
	}
}
