package store

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"sleutel/client/internal/terms"
)

// ChangedText is what the client says when its terms were changed by another program (§2.8).
const ChangedText = "The Sleutel client's terms were changed by another program, so everything is off and Sleutel is paused. Set the terms again if that was you."

// Pairing is what the client keeps of the server it is paired with (the key is in the keyring).
type Pairing struct {
	Origin string `json:"origin"`
	Device string `json:"device"`
	Name   string `json:"name"`
	Paired int64  `json:"paired"`
	KeyAt  int64  `json:"keyAt"`
}

// State is what the protected file holds: the terms and settings, the pairing, and the restore token of the desktop's
// RemoteDesktop session on Wayland (§2.7, §6.2): it stands for the person's choice in the desktop's dialog, so it is
// kept with the terms, under their MAC, and a file another program changed keeps none.
type State struct {
	Terms   terms.File `json:"terms"`
	Pairing *Pairing   `json:"pairing,omitempty"`
	Restore string     `json:"restore,omitempty"`
	// FilesWrote is when Files last wrote here without a question (ms; 0: never). A file it wrote then is still there
	// once Files asks again and can steer a granted command (a Makefile, conftest.py), so a grant of some commands set
	// before it asks until the person gives it again (terms.Job.FilesWrote). Kept under the MAC: a file another program
	// changed keeps none, and turns every kind off.
	FilesWrote int64 `json:"filesWrote,omitempty"`
}

// A Store keeps the State in <config>/terms.json under an HMAC-SHA256 whose key is in the keyring.
type Store struct {
	P       Paths
	Keyring Keyring
	// Doc keeps the sealed terms where a keyring keeps them itself (the Keychain on a Mac, macstore.go); nil: the terms
	// file in Config.
	Doc Doc

	mu      sync.Mutex
	last    [32]byte // the sha256 of the last file this client wrote
	writes  int      // how many files this client wrote: a look at the file that one of them overtook is taken again
	removed bool     // uninstalled: the client keeps nothing more
	// endWatch ends the watch of the folder and waits until it is let go (Windows holds the folder against a rename
	// while it is watched, so the client lets it go before it removes it); nil where nothing holds it.
	endWatch func()
}

func (s *Store) gone() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.removed
}

// Open gives the store of the places and the keyring; a keyring that keeps the terms itself (the Keychain) keeps them.
func Open(p Paths, k Keyring) *Store {
	s := &Store{P: p, Keyring: k}
	if d, ok := k.(interface{ TermsDoc() Doc }); ok {
		s.Doc = d.TermsDoc()
	}
	return s
}

func (s *Store) file() string { return filepath.Join(s.P.Config, "terms.json") }

// read gives the sealed terms: from the Doc, else the terms file; one that is not there gives fs.ErrNotExist.
func (s *Store) read() ([]byte, error) {
	if s.Doc != nil {
		return s.Doc.Read()
	}
	return os.ReadFile(s.file())
}

// write keeps the sealed terms whole.
func (s *Store) write(b []byte) error {
	if s.Doc != nil {
		return s.Doc.Write(b)
	}
	if err := os.MkdirAll(s.P.Config, 0o700); err != nil {
		return err
	}
	return writeFile(s.file(), b)
}

type sealed struct {
	State json.RawMessage `json:"state"`
	MAC   string          `json:"mac"`
}

func (s *Store) macKey(make bool) ([]byte, error) {
	k, err := s.Keyring.Get(TermsMAC)
	if errors.Is(err, ErrNoSecret) && make {
		k = make32()
		err = s.Keyring.Set(TermsMAC, k)
	}
	return k, err
}

func make32() []byte {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

func mac(key, body []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write(body)
	return hex.EncodeToString(m.Sum(nil))
}

// Load reads the state. A file that another program changed (a MAC that does not hold, no MAC, not readable, gone
// after the client kept one) gives every kind Off and paused, with the text that says so; the pairing is kept when it
// can be read, so that the device can still be unpaired.
func (s *Store) Load() (State, string, error) {
	b, err := s.read()
	key, kerr := s.macKey(false)
	if kerr != nil && !errors.Is(kerr, ErrNoSecret) {
		return State{}, "", kerr
	}
	if errors.Is(err, fs.ErrNotExist) {
		if key == nil {
			return State{Terms: terms.Defaults()}, "", nil // a first start
		}
		return State{Terms: terms.Defaults().Off()}, ChangedText, nil
	}
	if err != nil {
		return State{}, "", err
	}
	var sl sealed
	var st State
	ok := json.Unmarshal(b, &sl) == nil && json.Unmarshal(sl.State, &st) == nil
	if ok && key != nil && hmac.Equal([]byte(mac(key, sl.State)), []byte(sl.MAC)) {
		st.Terms.Terms.Cloned = false
		s.mu.Lock()
		s.last = sha256.Sum256(b)
		s.mu.Unlock()
		return st, "", nil
	}
	out := State{Terms: terms.Defaults().Off()}
	if ok {
		out.Pairing = st.Pairing
	}
	return out, ChangedText, nil
}

// Save writes the state with its MAC, whole, and remembers it as the client's own write.
func (s *Store) Save(st State) error {
	if s.gone() {
		return nil
	}
	st.Terms.Terms.Cloned = false // told by the server, never kept
	key, err := s.macKey(true)
	if err != nil {
		return err
	}
	body, err := json.Marshal(st)
	if err != nil {
		return err
	}
	b, _ := json.Marshal(sealed{State: body, MAC: mac(key, body)})
	s.mu.Lock()
	defer s.mu.Unlock()
	s.writes++
	s.last = sha256.Sum256(b)
	return s.write(b)
}

// ours says whether the terms file is the one this client wrote last. A write of its own holds the lock while it
// writes; the file is read without it (a file that does not answer must not hold up the client's writes), and a look
// that a write of the client's own overtook is taken again. Before, the watch, woken by the first of two writes in a
// row, read that file and held it against what the second one wrote: the client took its own writes for another
// program's change.
func (s *Store) ours() bool {
	for {
		s.mu.Lock()
		before := s.writes
		s.mu.Unlock()
		b, err := s.read()
		s.mu.Lock()
		again, last := s.writes != before, s.last
		s.mu.Unlock()
		if !again {
			return err == nil && sha256.Sum256(b) == last
		}
	}
}

func (s *Store) mark() string { return filepath.Join(s.P.State, "running") }

// Mark notes that a job runs, so that a client that ends meanwhile starts paused, even before it reaches the server.
func (s *Store) Mark(job string) error {
	if s.gone() {
		return nil
	}
	if err := os.MkdirAll(s.P.State, 0o700); err != nil {
		return err
	}
	return writeFile(s.mark(), []byte(job))
}

// Unmark: no job runs.
func (s *Store) Unmark() { os.Remove(s.mark()) }

// Marked says whether the mark of a running job is there, and of which job.
func (s *Store) Marked() (string, bool) {
	b, err := os.ReadFile(s.mark())
	return strings.TrimSpace(string(b)), err == nil
}

// Remove deletes everything the client keeps: the keys (in the keyring too), the terms, the log, the marks and the
// .desktop files. It gives what it could not remove.
func (s *Store) Remove() []string {
	s.mu.Lock()
	s.removed = true
	end := s.endWatch
	s.endWatch = nil
	s.mu.Unlock()
	if end != nil {
		end()
	}
	var left []string
	for _, n := range Secrets {
		if err := s.Keyring.Delete(n); err != nil {
			left = append(left, "the "+n+" in your "+s.Keyring.Kind()+": "+err.Error())
		}
	}
	if s.Doc != nil {
		if err := s.Doc.Remove(); err != nil {
			left = append(left, "the terms in your "+s.Keyring.Kind()+": "+err.Error())
		}
	}
	for _, p := range []string{s.P.Config, s.P.State, s.P.Logs} {
		if p == "" {
			continue
		}
		if err := os.RemoveAll(p); err != nil {
			left = append(left, p+": "+err.Error())
		}
	}
	left = append(left, RemoveDesktopFiles(s.P)...)
	return left
}
