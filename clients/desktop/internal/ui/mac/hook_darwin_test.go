//go:build darwin && mactest && sleutel_testhooks

// The test hook's answer on a Mac (DESIGN device-control §2.8, §7.14): a build with the hook answers a question from
// the test's file without the window, and an answer "window" shows the client's own window, which a press through
// performClick: (AXPress) does not answer.
package mac_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/testhook"
	"sleutel/client/internal/ui/mac"
)

func TestTheTestHooksAnswerDoesAndAnAXPressDoesNot(t *testing.T) {
	dir := t.TempDir()
	asker := mac.NewAsker()
	shown := make(chan mac.Shown, 1)
	asker.OnShown = func(s mac.Shown) { shown <- s }
	h := &testhook.Hook{Dir: dir, Real: asker}
	os.WriteFile(filepath.Join(dir, "answer-1"), []byte("once"), 0o644)
	os.WriteFile(filepath.Join(dir, "answer-2"), []byte("window"), 0o644)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if got := h.Ask(ctx, question()); got != terms.Once {
		t.Fatalf("the hook's answer once gave %v", got)
	}
	res := make(chan terms.Answer, 1)
	go func() { res <- h.Ask(ctx, question()) }()
	var s mac.Shown
	select {
	case s = <-shown:
	case <-time.After(10 * time.Second):
		t.Fatal("the answer window showed no window")
	}
	time.Sleep(1500 * time.Millisecond)
	allow := s.Buttons[button(t, s, "Allow once")]
	mac.Sync(func() { allow.Send(objc.RegisterName("performClick:"), objc.ID(0)) })
	select {
	case a := <-res:
		t.Fatalf("an AXPress on Allow answered %v", a)
	case <-time.After(time.Second):
	}
	cancel()
	if got := <-res; got != terms.No {
		t.Errorf("the window ended as %v", got)
	}
}
