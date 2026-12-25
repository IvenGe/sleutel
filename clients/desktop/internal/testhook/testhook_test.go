//go:build sleutel_testhooks

package testhook

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

func TestTheAnswersAreTakenInTheirOrderAndOnce(t *testing.T) {
	h := &Hook{Dir: t.TempDir()}
	for i, a := range map[string]string{"answer-0002": "no", "answer-0001": "once", "answer-0010": "yes"} {
		os.WriteFile(filepath.Join(h.Dir, i), []byte(a+"\n"), 0o644)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if a := h.Ask(ctx, ui.Question{}); a != terms.Once {
		t.Errorf("first %q", a)
	}
	if a := h.Ask(ctx, ui.Question{}); a != terms.No {
		t.Errorf("second %q", a)
	}
	if !h.Confirm(ctx, ui.Confirmation{}) {
		t.Error("third")
	}
	if es, _ := filepath.Glob(filepath.Join(h.Dir, "answer-*")); len(es) != 0 {
		t.Errorf("answers left: %v", es)
	}
	short, cancel2 := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel2()
	if h.Confirm(short, ui.Confirmation{}) {
		t.Error("no answer is no")
	}
}
