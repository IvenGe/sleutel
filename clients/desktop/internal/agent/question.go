package agent

import (
	"fmt"
	"strings"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Where a command would run, for its question.
type Where struct {
	Host        string // the server, as sleutel.example.org
	Shell       string // bash
	Dir         string // ~/Sleutel
	Seconds     int    // the question's time
	ChatMinutes int    // Allow this chat for N minutes
	// Planted is the file the command's first word runs when a standing grant would allow it but for this: it is one that
	// commands can change (~/.local/bin/ls).
	Planted string
	// FilesOpen: a standing grant would allow the command but that Files may write without asking now, which can change
	// what the command reads.
	FilesOpen bool
	// FilesWrote: a standing grant would allow the command but that Files wrote without asking after the grant was set,
	// and what it wrote is still there.
	FilesWrote bool
	// Windows: the question names the shell as Windows people know it (PowerShell) and says beforehand that Windows
	// asks for administrator rights itself (§1.6, §2.7).
	Windows bool
}

// UACText is the line of a question on Windows: UAC, not the client, asks for administrator rights (§2.7).
const UACText = "If this command needs administrator rights, Windows asks you on this computer."

var taintWords = map[string]string{"sandbox": "the output of a sandbox", "device": "the output of another device", "web": "a web page", "files": "an attached file"}

// OneLine is a text from elsewhere (the server's: a chat's title, where the output goes, a host) as one line of the
// client's own question: its line breaks and every character that is hard to see as marks (show), cut to 200
// characters. The device does not rely on the server for this (§7.4): a title with line breaks would otherwise draw
// lines that look like the client's own.
func OneLine(s string) string {
	s = strings.NewReplacer("\n", "⟦U+000A⟧").Replace(show.Show(s).Text)
	if r := []rune(s); len(r) > 200 {
		s = string(r[:200]) + "…"
	}
	return s
}

// QuestionFor writes the client's question about a command (§1.6).
func QuestionFor(j proto.Job, w Where) ui.Question {
	to := "the AI of the chat"
	if j.To != "" {
		to = OneLine(j.To)
	}
	first := fmt.Sprintf("For the chat “%s”, from %s. What it prints goes to %s.", OneLine(j.Chat.Title), OneLine(w.Host), to)
	if j.From == "terminal" {
		first = "Sleutel says this was typed in its terminal, not by the AI."
	}
	box := show.Show(j.Act.Command)
	q := ui.Question{
		Title:   "Sleutel asks to run a command",
		Lines:   []string{first, shell.DisplayName(w.Shell) + ", in " + w.Dir + ":"},
		Box:     box,
		Notes:   append([]string{}, box.Warnings...),
		Buttons: []string{"Allow once", fmt.Sprintf("Allow this chat for %d minutes", w.ChatMinutes), "Don't allow"},
		Footer:  fmt.Sprintf("If you don't answer within %d seconds, the answer is No.", w.Seconds),
		Timeout: time.Duration(w.Seconds) * time.Second,
	}
	if w.Windows {
		q.Notes = append([]string{UACText}, q.Notes...)
	}
	if line := terms.RiskLine(terms.RisksOf(j.Act.Command, w.Shell)); line != "" {
		q.Notes = append(q.Notes, line)
	}
	if words := terms.Plain(j.Act.Command, w.Shell); w.Planted != "" && len(words) > 0 {
		name := OneLine(words[0])
		q.Notes = append(q.Notes, "Sleutel asks although you allowed commands that start with “"+name+"”, because “"+name+"” is "+OneLine(w.Planted)+" here, a file that other commands can change.")
	}
	if words := terms.Plain(j.Act.Command, w.Shell); w.FilesOpen && len(words) > 0 {
		name := OneLine(words[0])
		q.Notes = append(q.Notes, "Sleutel asks although you allowed commands that start with “"+name+"”, because Files may write in your folders without asking now, and a file there can change what “"+name+"” does.")
	}
	if words := terms.Plain(j.Act.Command, w.Shell); w.FilesWrote && len(words) > 0 {
		q.Notes = append(q.Notes, FilesWroteNote(OneLine(words[0])))
	}
	if line := taintLine(j); line != "" {
		q.Notes = append(q.Notes, line)
	}
	return q
}

// FilesWroteNote is the question's note when a grant of some commands asks because Files wrote without a question after
// the grant was set: what lets the grant hold again is a new end time, which sets it anew (in the client's own window).
func FilesWroteNote(word string) string {
	return "Sleutel asks although you allowed commands that start with “" + word + "”, because Files wrote in your folders without asking after you allowed them, and a file there can change what “" + word + "” does. Give that grant a new end time in Terms to let it hold again."
}

// taintLine says what the chat has read from outside this computer (§2.6), or nothing.
func taintLine(j proto.Job) string {
	if len(j.Tainted) == 0 {
		return ""
	}
	var what []string
	for _, t := range j.Tainted {
		if s, ok := taintWords[t]; ok {
			what = append(what, s)
		}
	}
	return "This chat has read text from outside this computer (" + strings.Join(what, ", ") + "). Such text can carry instructions that are not yours."
}

// ScreenQuestionFor writes the client's question about a screenshot (§1.6): whose chat, where the picture goes, and
// which apps stay black. It shows no box: there is no text of the AI's to read.
func ScreenQuestionFor(j proto.Job, s terms.Settings) ui.Question {
	to := "the AI of the chat"
	if j.To != "" {
		to = OneLine(j.To)
	}
	q := ui.Question{
		Title:   "Sleutel asks to see your screen",
		Lines:   []string{fmt.Sprintf("For the chat “%s”. A screenshot of the whole screen goes to %s.", OneLine(j.Chat.Title), to)},
		Buttons: []string{"Allow once", fmt.Sprintf("Allow this chat for %d minutes", s.ChatMinutes), "Don't allow"},
		Footer:  fmt.Sprintf("If you don't answer within %d seconds, the answer is No.", s.QuestionSeconds),
		Timeout: time.Duration(s.QuestionSeconds) * time.Second,
	}
	if line := blankedLine(s.Blanked); line != "" {
		q.Lines = append(q.Lines, line)
	}
	if line := taintLine(j); line != "" {
		q.Notes = append(q.Notes, line)
	}
	return q
}

// CommandsText is the line under Run commands on the Terms page of Windows (§1.9): the shell as Windows people know it
// and the whole folder, as the question names them.
func CommandsText(shellName, dir string) string {
	return "As you, in " + shellName + ", starting in " + dir + ". A command can reach everything you can, not only that folder, and it can also take screenshots and type, as any program can."
}

// MacCommandsText is the line under Run commands on the Terms page of a Mac (§1.9): the shell and the folder, and in
// place of "it can also take screenshots and type" whose rights a command has there (shell.MacRightsLine).
func MacCommandsText(shellName, dir string, disclaimed bool) string {
	return "As you, in " + shellName + ", starting in " + dir + ". A command can reach everything you can, not only that folder. " + shell.MacRightsLine(disclaimed)
}

// KindText is the line under a kind on the Terms page where this computer's differs from the page's own: on Windows,
// Run commands names PowerShell and the whole folder; on a Mac it names zsh and says whether macOS asks for a
// command's own rights; elsewhere "" (the page says "in your own shell, starting in ~/Sleutel").
func (a *Agent) KindText(kind string) string {
	if kind != terms.Commands || a.Runner == nil || !(a.Windows || a.Mac) {
		return ""
	}
	name := shell.DisplayName(shell.Family(a.Runner.ShellPath()))
	if a.Mac {
		disclaimed := false // a runner that cannot say does not disclaim
		if d, ok := a.Runner.(interface{ Disclaims() bool }); ok {
			disclaimed = d.Disclaims()
		}
		return MacCommandsText(name, a.shownDir(), disclaimed)
	}
	return CommandsText(name, a.shownDir())
}
