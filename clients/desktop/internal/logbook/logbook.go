// Package logbook is the client's local log (DESIGN device-control §3.8): everything that was asked and done on this
// computer, terms changes with where they were made, stops, pauses, pairing and unpairing. It never leaves the device,
// is kept 30 days (1 to 365), and can be cleared. A private chat is written without its id or title; typed text is
// left out (only its length kept) when the person chose that.
package logbook

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// An Entry is one line of the log.
type Entry struct {
	T        int64  `json:"t"`
	Chat     string `json:"chat,omitempty"`
	Title    string `json:"title,omitempty"`
	Private  bool   `json:"-"`
	From     string `json:"from,omitempty"` // model, terminal; or stop key, terms, pairing for what the client did itself
	Kind     string `json:"kind,omitempty"`
	Act      string `json:"act,omitempty"`
	What     string `json:"what,omitempty"` // the command, in full
	Typed    string `json:"typed,omitempty"`
	TypedLen int    `json:"typedLen,omitempty"`
	Decision string `json:"decision,omitempty"` // Asked: allowed once, Standing grant, No answer …
	Result   string `json:"result,omitempty"`   // exit 0, 0.4 s …
	Event    string `json:"event,omitempty"`    // what the client did itself
}

// A Book is the log file.
type Book struct {
	Path          string
	Days          int
	LeaveTypedOut bool
	Now           func() time.Time
	Zone          *time.Location
	mu            sync.Mutex
	closed        bool
}

// Close ends the log's writing: an uninstall removes it, and nothing may bring its folder back.
func (b *Book) Close() {
	b.mu.Lock()
	b.closed = true
	b.mu.Unlock()
}

func (b *Book) now() time.Time {
	if b.Now != nil {
		return b.Now()
	}
	return time.Now()
}

// Add writes a line.
func (b *Book) Add(e Entry) error {
	if e.T == 0 {
		e.T = b.now().UnixMilli()
	}
	if e.Private {
		e.Chat, e.Title = "", "A private chat"
	}
	if b.LeaveTypedOut && e.Typed != "" {
		e.TypedLen, e.Typed = len([]rune(e.Typed)), ""
	}
	line, err := json.Marshal(e)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(b.Path), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(b.Path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(line, '\n'))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}

func (b *Book) read() ([]Entry, error) {
	raw, err := os.ReadFile(b.Path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []Entry
	sc := bufio.NewScanner(bytes.NewReader(raw))
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	for sc.Scan() {
		var e Entry
		if json.Unmarshal(sc.Bytes(), &e) == nil && e.T > 0 {
			out = append(out, e)
		}
	}
	return out, nil
}

// Read gives every line, the oldest first.
func (b *Book) Read() ([]Entry, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.read()
}

// Trim keeps the lines of the last Days days.
func (b *Book) Trim() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return nil
	}
	es, err := b.read()
	if err != nil || es == nil {
		return err
	}
	days := b.Days
	if days < 1 {
		days = 30
	}
	cut := b.now().Add(-time.Duration(days) * 24 * time.Hour).UnixMilli()
	var buf bytes.Buffer
	for _, e := range es {
		if e.T >= cut {
			line, _ := json.Marshal(e)
			buf.Write(append(line, '\n'))
		}
	}
	tmp := b.Path + ".new"
	if err := os.WriteFile(tmp, buf.Bytes(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, b.Path)
}

// Clear empties the log.
func (b *Book) Clear() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	err := os.Remove(b.Path)
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

var kindNames = map[string]string{"commands": "Run commands", "input": "Mouse and keyboard", "files": "Files", "screen": "See the screen"}

// Line writes an entry as the client's window shows it: "Today 14:02   Plan the trip   Run commands   git status …".
func Line(e Entry, now time.Time, zone *time.Location) string {
	t, n := time.UnixMilli(e.T).In(zone), now.In(zone)
	day := t.Format("Mon 2 Jan")
	switch {
	case sameDay(t, n):
		day = "Today"
	case sameDay(t, n.AddDate(0, 0, -1)):
		day = "Yesterday"
	}
	cols := []string{day + " " + t.Format("15:04")}
	switch {
	case e.Title != "":
		cols = append(cols, e.Title)
	case e.From != "":
		cols = append(cols, "("+e.From+")")
	}
	what := e.What
	switch {
	case e.Typed != "" && e.What != "": // a batch: its steps, then what it typed
		what = e.What + " · typed: " + e.Typed
	case e.What != "":
	case e.Typed != "":
		what = fmt.Sprintf("typed %d characters: %s", len([]rune(e.Typed)), e.Typed)
	case e.TypedLen > 0:
		what = fmt.Sprintf("typed %d characters", e.TypedLen)
	}
	for _, c := range []string{kindNames[e.Kind], what, e.Decision, e.Result, e.Event} {
		if c != "" {
			cols = append(cols, strings.ReplaceAll(c, "\n", " ⏎ "))
		}
	}
	return strings.Join(cols, "   ")
}

func sameDay(a, b time.Time) bool {
	ay, am, ad := a.Date()
	by, bm, bd := b.Date()
	return ay == by && am == bm && ad == bd
}
