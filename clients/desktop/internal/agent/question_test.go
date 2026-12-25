package agent

import (
	"strings"
	"testing"

	"sleutel/client/internal/proto"
)

func jobOf(command string) proto.Job {
	return proto.Job{ID: "j-aaaaaaaaaaaa", Chat: proto.Chat{ID: "c1", Title: "Plan the trip"}, From: "model", To: "Anthropic", Act: proto.Act{Do: "run", Command: command, Timeout: 60}}
}

func TestTheQuestionAboutACommand(t *testing.T) {
	q := QuestionFor(jobOf("du -sh ~/Downloads/* | sort -h"), Where{Host: "sleutel.example.org", Shell: "bash", Dir: "~/Sleutel", Seconds: 60, ChatMinutes: 15})
	if q.Title != "Sleutel asks to run a command" {
		t.Error(q.Title)
	}
	want := []string{"For the chat “Plan the trip”, from sleutel.example.org. What it prints goes to Anthropic.", "bash, in ~/Sleutel:"}
	if strings.Join(q.Lines, "\n") != strings.Join(want, "\n") {
		t.Errorf("%q", q.Lines)
	}
	if q.Box.Text != "du -sh ~/Downloads/* | sort -h" || q.Box.Size() != "1 line, 30 characters" {
		t.Errorf("%+v", q.Box)
	}
	if strings.Join(q.Buttons, "|") != "Allow once|Allow this chat for 15 minutes|Don't allow" || q.Footer != "If you don't answer within 60 seconds, the answer is No." {
		t.Errorf("%q %q", q.Buttons, q.Footer)
	}
	if len(q.Notes) != 0 {
		t.Errorf("%q", q.Notes)
	}
}

func TestTheLinesThatComeOnlyWhenTheyApply(t *testing.T) {
	j := jobOf("crontab -e")
	j.Tainted = []string{"sandbox", "web"}
	q := QuestionFor(j, Where{Host: "sleutel.example.org", Shell: "bash", Dir: "~/Sleutel", Seconds: 30, ChatMinutes: 5})
	notes := strings.Join(q.Notes, "\n")
	if !strings.Contains(notes, "Sleutel asks although you allowed commands, because this command changes what starts on its own.") ||
		!strings.Contains(notes, "This chat has read text from outside this computer (the output of a sandbox, a web page). Such text can carry instructions that are not yours.") {
		t.Errorf("%s", notes)
	}
	if q.Buttons[1] != "Allow this chat for 5 minutes" || q.Footer != "If you don't answer within 30 seconds, the answer is No." {
		t.Errorf("%q %q", q.Buttons, q.Footer)
	}
	term := jobOf("ls")
	term.From = "terminal"
	if q := QuestionFor(term, Where{Host: "sleutel.example.org", Shell: "bash", Dir: "~/Sleutel", Seconds: 60, ChatMinutes: 15}); q.Lines[0] != "Sleutel says this was typed in its terminal, not by the AI." {
		t.Error(q.Lines[0])
	}
	hidden := jobOf("echo \u202eexe.txt")
	if q := QuestionFor(hidden, Where{Host: "x", Shell: "bash", Dir: "~", Seconds: 60, ChatMinutes: 15}); !strings.Contains(strings.Join(q.Notes, "\n"), "hard to see") || !strings.Contains(q.Box.Text, "⟦U+202E⟧") {
		t.Errorf("show()'s warnings are notes: %+v", q)
	}
	local := jobOf("ls")
	local.To = ""
	if q := QuestionFor(local, Where{Host: "x", Shell: "bash", Dir: "~", Seconds: 60, ChatMinutes: 15}); !strings.HasSuffix(q.Lines[0], "What it prints goes to the AI of the chat.") {
		t.Error(q.Lines[0])
	}
}
