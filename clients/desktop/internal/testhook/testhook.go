//go:build sleutel_testhooks

// Package testhook lets the tests drive a client built with the tag sleutel_testhooks, and only such a build (DESIGN
// device-control §2.8, §7.14): it answers the client's questions from files of the test, writes down every question
// and notification, sets the terms from a file, and tells where the client's own windows and Terms page are.
// clients/build.sh refuses a release binary that holds Marker.
//
// Its folder (SLEUTEL_CLIENT_TESTHOOK):
//
//	answer-<n>     the answers, the lowest number first: once, chat, no, none (nobody answers), window (the
//	               client's own window asks, and the test acts on it); yes, no or window for a confirmation
//	set-terms.json terms to set, as the terms file holds them; taken away once read
//	asked.jsonl    every question and confirmation, as the window would show it
//	notes.log      every notification; status: the tray's line
//	terms-url      the last address of the Terms page; window.json: the last window of the client's own
package testhook

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Marker is the symbol by which a binary that holds the test hook is known (go tool nm). A release never has it.
var Marker = "sleutel-client test hook: this build is never released"

// A Hook answers for the person, from files.
type Hook struct {
	Dir   string
	Real  ui.Asker    // the client's own windows, for an answer "window"
	Notes ui.Notifier // where notifications go as well
	mu    sync.Mutex
}

func (h *Hook) path(name string) string { return filepath.Join(h.Dir, name) }

// Showing says whether a window of the client's own is open: the real windows' answer, as the hook opens none itself.
func (h *Hook) Showing() bool { return h.Real != nil && ui.Showing(h.Real) }

func (h *Hook) appendLine(name string, v any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	b, _ := json.Marshal(v)
	f, err := os.OpenFile(h.path(name), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	f.Write(append(b, '\n'))
	f.Close()
}

// next takes the next answer the test wrote, waiting for one until ctx ends.
func (h *Hook) next(ctx context.Context) (string, bool) {
	for {
		entries, _ := os.ReadDir(h.Dir)
		type numbered struct {
			n    int
			name string
		}
		var files []numbered
		for _, e := range entries {
			if n, ok := strings.CutPrefix(e.Name(), "answer-"); ok {
				if i, err := strconv.Atoi(n); err == nil {
					files = append(files, numbered{i, e.Name()})
				}
			}
		}
		sort.Slice(files, func(a, b int) bool { return files[a].n < files[b].n })
		for _, f := range files {
			p := h.path(f.name)
			b, err := os.ReadFile(p)
			if err != nil || os.Remove(p) != nil {
				continue
			}
			return strings.TrimSpace(string(b)), true
		}
		select {
		case <-ctx.Done():
			return "", false
		case <-time.After(50 * time.Millisecond):
		}
	}
}

func (h *Hook) Ask(ctx context.Context, q ui.Question) terms.Answer {
	h.appendLine("asked.jsonl", map[string]any{"kind": "question", "title": q.Title, "lines": q.Lines, "box": q.Box.Text, "notes": q.Notes, "buttons": q.Buttons, "footer": q.Footer})
	a, ok := h.next(ctx)
	switch {
	case !ok:
		return terms.No
	case a == "window" && h.Real != nil:
		return h.Real.Ask(ctx, q)
	case a == "none":
		<-ctx.Done()
		return terms.No
	case a == "once" || a == "chat":
		return terms.Answer(a)
	}
	return terms.No
}

func (h *Hook) Confirm(ctx context.Context, c ui.Confirmation) bool {
	h.appendLine("asked.jsonl", map[string]any{"kind": "confirm", "title": c.Title, "lines": c.Lines, "yes": c.Yes, "no": c.No})
	a, ok := h.next(ctx)
	switch {
	case !ok:
		return false
	case a == "window" && h.Real != nil:
		return h.Real.Confirm(ctx, c)
	}
	return a == "yes"
}

func (h *Hook) Notify(text string) {
	h.mu.Lock()
	f, err := os.OpenFile(h.path("notes.log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err == nil {
		f.WriteString(text + "\n")
		f.Close()
	}
	h.mu.Unlock()
	if h.Notes != nil {
		h.Notes.Notify(text)
	}
}

func (h *Hook) Status(text string) {
	os.WriteFile(h.path("status"), []byte(text+"\n"), 0o644)
	if h.Notes != nil {
		h.Notes.Status(text)
	}
}

// Open keeps the address of the Terms page instead of opening a browser.
func (h *Hook) Open(address string) error {
	return os.WriteFile(h.path("terms-url"), []byte(address+"\n"), 0o644)
}

// Shown keeps where the client's own window and its buttons are.
func (h *Hook) Shown(v any) {
	b, _ := json.Marshal(v)
	os.WriteFile(h.path("window.json.new"), b, 0o644)
	os.Rename(h.path("window.json.new"), h.path("window.json"))
}

// Terms sets the terms the test puts in set-terms.json, as long as ctx lasts.
func (h *Hook) Terms(ctx context.Context, set func(terms.File)) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(50 * time.Millisecond):
		}
		b, err := os.ReadFile(h.path("set-terms.json"))
		if err != nil {
			continue
		}
		var f terms.File
		if json.Unmarshal(b, &f) == nil && os.Remove(h.path("set-terms.json")) == nil {
			set(f)
			os.WriteFile(h.path("terms-set"), b, 0o644)
		}
	}
}
