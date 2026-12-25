//go:build linux

package fallback

import (
	"context"
	"os"
	"sync"
	"testing"

	"sleutel/client/internal/shell"
	"sleutel/client/internal/ui"
)

// The tests run as the client does: with the shell package's set-up (shell.Init) done first.
func TestMain(m *testing.M) {
	if err := shell.Init(); err != nil {
		panic(err)
	}
	os.Exit(m.Run())
}

// The person's answer is never lost to the client's other work: no part of the client takes the end of a dialog
// program that the dialog itself waits for (with the client as a reaper of every program that ended, some Pair or
// Allow once counted as Don't allow).
func TestAnAnswerInZenityIsNeverLostToTheClientsOtherWork(t *testing.T) {
	standIn(t)
	t.Setenv("ZENITY_EXIT", "0")
	c := ui.Confirmation{Title: "Pair this computer with sleutel.example.org?", Yes: "Pair", No: "Cancel"}
	var wg sync.WaitGroup
	var mu sync.Mutex
	lost := 0
	for i := 0; i < 300; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if !(Zenity{}).Confirm(context.Background(), c) {
				mu.Lock()
				lost++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if lost > 0 {
		t.Errorf("%d of 300 answers of Pair counted as Cancel", lost)
	}
}
