// The tests of the question as plain text, as zenity and the terminal show it.
package ui

import (
	"strings"
	"testing"

	"sleutel/client/internal/show"
)

func TestTheTextOfAQuestionWithoutABoxHasNone(t *testing.T) {
	q := Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic."}}
	if got := q.Text(); strings.Contains(got, "┌──") || strings.Contains(got, "line") || got != "Sleutel asks to see your screen\nFor the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.\n" {
		t.Errorf("%q", got)
	}
	c := Question{Title: "Sleutel asks to run a command", Box: show.Show("ls")}
	if got := c.Text(); !strings.Contains(got, "┌──\n│ ls\n└──\n1 line, 2 characters\n") {
		t.Errorf("%q", got)
	}
}
