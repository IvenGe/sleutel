//go:build windows && wintest

// Tested only on windows-latest (tag wintest): the client reads its own token whole.
package winsec

import "testing"

func TestTheClientReadsItsOwnTokenWhole(t *testing.T) {
	tok := ReadToken()
	if tok.ElevationErr != nil || tok.IntegrityErr != nil || tok.UserErr != nil {
		t.Fatalf("token read with errors: %+v", tok)
	}
	if tok.Integrity < Low || tok.Integrity > System {
		t.Errorf("integrity %#x", tok.Integrity)
	}
	// GitHub's runner runs elevated, at high integrity: the client refuses to start there (§6.6).
	t.Logf("elevated %v, integrity %#x, system %v, may start %v", tok.Elevated, tok.Integrity, tok.System, MayStart(tok))
	if tok.Elevated && MayStart(tok) {
		t.Errorf("an elevated token may start")
	}
}
