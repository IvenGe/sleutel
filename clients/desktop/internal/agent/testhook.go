//go:build sleutel_testhooks

package agent

import (
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/terms"
)

// SetTermsForTest sets the terms without the client's window. It exists only in a build with the tag
// sleutel_testhooks, which is never released (§2.8, §7.14).
func (a *Agent) SetTermsForTest(f terms.File) {
	a.mu.Lock()
	a.st.Terms = f.Clone()
	a.saveLocked()
	a.mu.Unlock()
	if a.Apply != nil {
		a.Apply(f.Settings)
	}
	a.note(logbook.Entry{From: "terms", Event: "Set by the test hook"})
}
