//go:build windows && wintest && sleutel_testhooks

// The test hook's answer to a question on Windows (the tags wintest and sleutel_testhooks, on windows-latest): where
// input sent to the window answers nothing, a test build's hook answers for the person, and only such a build can.
package win

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/testhook"
)

func TestTheTestHooksAnswerDoes(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	h := &testhook.Hook{Dir: dir, Real: d}
	os.WriteFile(filepath.Join(dir, "answer-1"), []byte("once"), 0o600)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if a := h.Ask(ctx, question()); a != terms.Once {
		t.Errorf("the hook's answer: %q", a)
	}
	// "window": the client's own window asks, and no program's input answers it there.
	os.WriteFile(filepath.Join(dir, "answer-2"), []byte("window"), 0o600)
	short, stop := context.WithTimeout(context.Background(), 2*time.Second)
	defer stop()
	if a := h.Ask(short, question()); a != terms.No {
		t.Errorf("the window asked, nobody answered: %q", a)
	}
}
