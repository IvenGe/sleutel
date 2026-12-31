// The Mac client's lines about commands (DESIGN device-control §1.2, §1.9, §6.4): the Terms page says commands run in
// zsh from ~/Sleutel and that macOS asks for itself when a command wants the screen or the keyboard; where the client
// could not spawn the command with its responsibility disclaimed, it says instead that commands can use the client's
// own rights. The question names zsh, as on Linux.
package agent

import (
	"testing"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
)

// macRunner is a Mac's runner as the agent sees it: zsh in ~/Sleutel, and whether its commands are disclaimed.
type macRunner struct {
	*shell.Runner // what the Terms page's line does not read
	disclaims     bool
}

func (m macRunner) ShellPath() string { return "/bin/zsh" }
func (m macRunner) Dir() string       { return "/Users/you/Sleutel" }
func (m macRunner) Disclaims() bool   { return m.disclaims }

func TestTheTermsPageOnAMacSaysMacOSAsksWhenACommandWantsTheScreenOrTheKeyboard(t *testing.T) {
	st := store.Open(store.MacPathsFor("/Users/you", "/tmp"), store.FileKeyring(t.TempDir()))
	a := &Agent{Store: st, Runner: macRunner{disclaims: true}, Mac: true}
	want := "As you, in zsh, starting in ~/Sleutel. A command can reach everything you can, not only that folder. When a command wants the screen or the keyboard, macOS asks you."
	if got := a.KindText(terms.Commands); got != want {
		t.Errorf("disclaimed:\n%q\nwant\n%q", got, want)
	}
	a.Runner = macRunner{disclaims: false}
	want = "As you, in zsh, starting in ~/Sleutel. A command can reach everything you can, not only that folder. On this Mac, commands can use the screen and keyboard rights you gave Sleutel client."
	if got := a.KindText(terms.Commands); got != want {
		t.Errorf("not disclaimed:\n%q\nwant\n%q", got, want)
	}
	if got := a.KindText(terms.Screen); got != "" {
		t.Errorf("a kind whose line is the page's own: %q", got)
	}
	// The question of a command names zsh and the folder with ~, as on Linux.
	j := proto.Job{ID: "j-mac1", Chat: proto.Chat{ID: "c1", Title: "Plan the trip"}, To: "Anthropic", Act: proto.Act{Do: "run", Command: "ls ~/Documents"}}
	q := QuestionFor(j, Where{Host: "sleutel.example.org", Shell: "zsh", Dir: a.shownDir(), Seconds: 60, ChatMinutes: 15})
	if q.Lines[1] != "zsh, in ~/Sleutel:" {
		t.Errorf("second line %q", q.Lines[1])
	}
}
