//go:build linux

package store

import (
	"context"
	"crypto/sha256"
	"os"
	"path/filepath"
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

// The client ends while its watch is reading the terms file, and its folder is then removed (as the tests remove a
// home, or as a person may remove ~/.config/sleutel-client once the client ended): the watch tells nothing, and nothing
// writes the folder back. Here the read is held: the terms file is a pipe, whose writing end the test holds until the
// client ended. Before, the watch looked whether the client still ran before it read the file, and then took the file
// it could no longer read for another program's change: the client wrote its terms again, into the removed folder.
func TestTheWatchTellsNothingOnceTheClientEnded(t *testing.T) {
	p := paths(t)
	st := Open(p, FileKeyring(p.Config))
	if err := st.Save(withCommands(terms.Ask)); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	seen := make(chan string, 10)
	if err := st.Watch(ctx, func(why string) { seen <- why; st.Save(State{Terms: terms.Defaults().Off()}) }); err != nil {
		t.Fatal(err)
	}
	pipe := filepath.Join(p.Config, "terms.pipe")
	if err := unix.Mkfifo(pipe, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(pipe, st.file()); err != nil {
		t.Fatal(err)
	}
	opened := make(chan *os.File, 1)
	go func() {
		w, err := os.OpenFile(st.file(), os.O_WRONLY, 0) // done once the watch opened the pipe to read it
		if err != nil {
			t.Error(err)
		}
		opened <- w
	}()
	var w *os.File
	select {
	case w = <-opened:
	case <-time.After(5 * time.Second):
		t.Fatal("the watch did not read the terms file")
	}
	stop()
	if err := os.RemoveAll(p.Config); err != nil {
		t.Fatal(err)
	}
	w.Close()
	select {
	case why := <-seen:
		t.Errorf("the watch told %q after the client ended", why)
	case <-time.After(300 * time.Millisecond):
	}
	if _, err := os.Stat(p.Config); !os.IsNotExist(err) {
		t.Errorf("%s is back after the client ended", p.Config)
	}
}
