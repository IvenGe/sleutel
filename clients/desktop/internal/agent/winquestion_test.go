// The question about a command on Windows (DESIGN device-control §1.6, §2.7): it names PowerShell, shows the whole
// working folder, and says beforehand that Windows asks for administrator rights itself.
package agent

import (
	"slices"
	"strings"
	"testing"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/terms"
)

func TestTheQuestionOnWindowsNamesPowerShellAndSaysWindowsAsksForAdministratorRights(t *testing.T) {
	j := proto.Job{ID: "j-win1", Chat: proto.Chat{ID: "c1", Title: "Plan the trip"}, To: "Anthropic", Act: proto.Act{Do: "run", Command: "Get-ChildItem $HOME\\Downloads"}}
	q := QuestionFor(j, Where{Host: "sleutel.example.org", Shell: "powershell", Dir: `C:\Users\you\Sleutel`, Seconds: 60, ChatMinutes: 15, Windows: true})
	if q.Lines[1] != `PowerShell, in C:\Users\you\Sleutel:` {
		t.Errorf("second line %q", q.Lines[1])
	}
	if len(q.Notes) == 0 || q.Notes[0] != UACText || UACText != "If this command needs administrator rights, Windows asks you on this computer." {
		t.Errorf("notes %q", q.Notes)
	}
	// The same job on Linux says nothing of Windows, and keeps its shell's own name.
	l := QuestionFor(j, Where{Host: "sleutel.example.org", Shell: "bash", Dir: "~/Sleutel", Seconds: 60, ChatMinutes: 15})
	if l.Lines[1] != "bash, in ~/Sleutel:" || slices.ContainsFunc(l.Notes, func(n string) bool { return strings.Contains(n, "Windows") }) {
		t.Errorf("Linux: %q %q", l.Lines[1], l.Notes)
	}
}

func TestOnWindowsThePersonReadsTheWholeFolderAndTheServerNoAccountName(t *testing.T) {
	a := &Agent{Windows: true}
	home := `C:\Users\you`
	if got := a.shownIn(home+`\Sleutel`, home, `\`); got != `C:\Users\you\Sleutel` {
		t.Errorf("shown on Windows: %q", got)
	}
	if got := tilde(home+`\Sleutel`, home, `\`); got != `~\Sleutel` {
		t.Errorf("reported: %q", got)
	}
	l := &Agent{}
	if got := l.shownIn("/home/you/Sleutel", "/home/you", "/"); got != "~/Sleutel" {
		t.Errorf("shown on Linux: %q", got)
	}
}

func TestTheTermsPageOnWindowsSaysCommandsRunInPowerShellInTheWholeFolder(t *testing.T) {
	want := `As you, in PowerShell, starting in C:\Users\you\Sleutel. A command can reach everything you can, not only that folder, and it can also take screenshots and type, as any program can.`
	if got := CommandsText("PowerShell", `C:\Users\you\Sleutel`); got != want {
		t.Errorf("%q", got)
	}
	// On Linux the page keeps its own line ("in your own shell, starting in ~/Sleutel"): the agent gives none.
	if got := (&Agent{}).KindText(terms.Commands); got != "" {
		t.Errorf("Linux: %q", got)
	}
	if got := (&Agent{Windows: true}).KindText(terms.Screen); got != "" {
		t.Errorf("a kind whose line is the same everywhere: %q", got)
	}
}
