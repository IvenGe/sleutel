package agent

import (
	"fmt"
	"strings"
	"time"

	"sleutel/client/internal/proto"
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
}

var taintWords = map[string]string{"sandbox": "the output of a sandbox", "device": "the output of another device", "web": "a web page", "files": "an attached file"}

// QuestionFor writes the client's question about a command (§1.6).
func QuestionFor(j proto.Job, w Where) ui.Question {
	to := "the AI of the chat"
	if j.To != "" {
		to = j.To
	}
	first := fmt.Sprintf("For the chat “%s”, from %s. What it prints goes to %s.", j.Chat.Title, w.Host, to)
	if j.From == "terminal" {
		first = "Sleutel says this was typed in its terminal, not by the AI."
	}
	box := show.Show(j.Act.Command)
	q := ui.Question{
		Title:   "Sleutel asks to run a command",
		Lines:   []string{first, w.Shell + ", in " + w.Dir + ":"},
		Box:     box,
		Notes:   append([]string{}, box.Warnings...),
		Buttons: []string{"Allow once", fmt.Sprintf("Allow this chat for %d minutes", w.ChatMinutes), "Don't allow"},
		Footer:  fmt.Sprintf("If you don't answer within %d seconds, the answer is No.", w.Seconds),
		Timeout: time.Duration(w.Seconds) * time.Second,
	}
	if line := terms.RiskLine(terms.RisksOf(j.Act.Command, w.Shell)); line != "" {
		q.Notes = append(q.Notes, line)
	}
	if len(j.Tainted) > 0 {
		var what []string
		for _, t := range j.Tainted {
			if s, ok := taintWords[t]; ok {
				what = append(what, s)
			}
		}
		q.Notes = append(q.Notes, "This chat has read text from outside this computer ("+strings.Join(what, ", ")+"). Such text can carry instructions that are not yours.")
	}
	return q
}
