// The tests of the Mac client's own windows as pure parts: what each part of an NSAlert holds for a question, a
// confirmation and the first-run screen, which answer each button gives, and the size of the box for a text size.
package mac

import (
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// a question as the agent asks it on a Mac (§1.6): a command of two lines, a note and the countdown's footer.
func command() ui.Question {
	return ui.Question{
		Title:   "Sleutel asks to run a command",
		Lines:   []string{"For the chat “Plan the trip”, from sleutel.example.org. What it prints goes to Anthropic.", "zsh, in ~/Sleutel:"},
		Box:     show.Show("ls -la ~/Downloads\ngit status"),
		Notes:   []string{"Sleutel asks although you allowed commands, because this command changes what starts on its own."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"},
		Footer:  "If you don't answer within 60 seconds, the answer is No.",
		Timeout: time.Minute,
	}
}

func TestAQuestionOnAMacIsAnAlertWhoseDefaultIsDontAllow(t *testing.T) {
	a := QuestionAlert(command())
	if a.Title != "Sleutel client: question" || a.Message != "Sleutel asks to run a command" {
		t.Fatalf("title %q, message %q", a.Title, a.Message)
	}
	// NSAlert puts its first button on the right and makes it the default (Return): Don't allow.
	want := []string{"Don't allow", "Allow this chat for 15 minutes", "Allow once"}
	if strings.Join(a.Buttons, "|") != strings.Join(want, "|") {
		t.Fatalf("buttons %q, want %q", a.Buttons, want)
	}
	for i, ans := range []terms.Answer{terms.No, terms.Chat, terms.Once} {
		if got := AnswerOf(3, a.Choice(i)); got != ans {
			t.Errorf("button %d (%s) answers %v, want %v", i, a.Buttons[i], got, ans)
		}
	}
	if AnswerOf(3, a.Choice(7)) != terms.No || AnswerOf(3, a.Choice(-1)) != terms.No {
		t.Error("a button that is not there answers something other than No")
	}
	wantText := "For the chat “Plan the trip”, from sleutel.example.org. What it prints goes to Anthropic.\n" +
		"zsh, in ~/Sleutel:\n\n" +
		"1  ls -la ~/Downloads\n" +
		"2  git status\n\n" +
		"2 lines, 29 characters"
	if a.Text != wantText {
		t.Errorf("the box holds\n%s\nwant\n%s", a.Text, wantText)
	}
	if a.NotesText() != "Sleutel asks although you allowed commands, because this command changes what starts on its own." {
		t.Errorf("notes %q", a.NotesText())
	}
	if got := a.FooterText(42); got != "If you don't answer within 60 seconds, the answer is No.  (42 s left)\nAllow with the mouse: the keyboard only says No." {
		t.Errorf("footer %q", got)
	}
	if got := a.FooterText(-1); got != "If you don't answer within 60 seconds, the answer is No.\nAllow with the mouse: the keyboard only says No." {
		t.Errorf("footer without a countdown %q", got)
	}
}

func TestAOneLineCommandHasNoLineNumberAndTwoButtonsGiveNoChat(t *testing.T) {
	q := command()
	q.Box = show.Show("git status")
	q.Buttons = []string{"Allow once", "Don't allow"}
	a := QuestionAlert(q)
	if !strings.HasSuffix(a.Text, "\n\ngit status\n\n1 line, 10 characters") {
		t.Errorf("text %q", a.Text)
	}
	if AnswerOf(2, a.Choice(0)) != terms.No || AnswerOf(2, a.Choice(1)) != terms.Once {
		t.Errorf("two buttons %q answer %v and %v", a.Buttons, AnswerOf(2, a.Choice(0)), AnswerOf(2, a.Choice(1)))
	}
}

func TestTheTextOfAMacWindowIsShownAsTypedWithEveryHardToSeeCharacterMarked(t *testing.T) {
	q := ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “<b>x</b> &amp; \u202egnp.exe”. A screenshot of the whole screen goes to Anthropic."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}}
	a := QuestionAlert(q)
	if !strings.Contains(a.Text, "<b>x</b> &amp; ⟦U+202E⟧gnp.exe") {
		t.Errorf("markup or a bidi control is not shown as typed: %q", a.Text)
	}
	if strings.Contains(a.Text, "lines,") || strings.Contains(a.Text, "line,") {
		t.Errorf("a screenshot's question shows a size: %q", a.Text)
	}
	q.Title = "Sleutel asks \u200bto see"
	if a := QuestionAlert(q); a.Message != "Sleutel asks ⟦U+200B⟧to see" {
		t.Errorf("message %q", a.Message)
	}
}

func TestAConfirmationOnAMacHasItsNoOnTheRightAsTheDefault(t *testing.T) {
	cases := []struct {
		c    ui.Confirmation
		want []string
	}{
		{ui.Confirmation{Title: "Resume Sleutel on this computer?", Yes: "Resume", No: "Stay paused"}, []string{"Stay paused", "Resume"}},
		{ui.Confirmation{Title: "Allow Sleutel to run commands that start with “git status” without asking, until Fri 18:00?",
			Lines: []string{"Anyone who can use your Sleutel account can then run them here while you are away."}, Yes: "Allow", No: "Cancel"}, []string{"Cancel", "Allow"}},
	}
	for _, c := range cases {
		a := ConfirmAlert(c.c)
		if a.Title != "Sleutel client: confirmation" || a.Message != c.c.Title {
			t.Errorf("title %q, message %q", a.Title, a.Message)
		}
		if strings.Join(a.Buttons, "|") != strings.Join(c.want, "|") {
			t.Errorf("buttons %q, want %q", a.Buttons, c.want)
		}
		if a.Choice(0) != 1 || a.Choice(1) != 0 {
			t.Errorf("%q: the default is not the No", c.c.Title)
		}
		if a.Text != strings.Join(c.c.Lines, "\n") {
			t.Errorf("text %q", a.Text)
		}
		if a.FooterText(-1) != "Allow with the mouse: the keyboard only says No." {
			t.Errorf("footer %q", a.FooterText(-1))
		}
	}
}

func TestTheFirstRunScreenOfAMacIsItsOwnWindowWithGoOnAndQuit(t *testing.T) {
	lines := []string{"This program lets your own Sleutel use this computer, but only as you allow here:",
		"  · a frame shows while Sleutel uses the screen, and Control+Option+Shift+Esc stops it at once;"}
	a := ConfirmAlert(ui.Confirmation{Title: "Sleutel client", Lines: lines, Yes: "Go on", No: "Quit"})
	if strings.Join(a.Buttons, "|") != "Quit|Go on" || a.Text != strings.Join(lines, "\n") || a.Message != "Sleutel client" {
		t.Errorf("first run %+v", a)
	}
}

func TestTheBoxOfAMacWindowIsSizedForTheTextSize(t *testing.T) {
	screen := Size{1440, 875} // a MacBook's visible frame, in points
	c := CellOf(13)
	if c.W < 7.8 || c.W > 7.85 || c.H != 15 {
		t.Fatalf("a 13 point Menlo cell is %+v", c)
	}
	short := LayoutFor("For the chat “Plan the trip”.\n\ngit status", c, screen)
	if short.Columns != 60 || short.Rows != 3 || short.Shown != 3 || short.Scrolls {
		t.Errorf("a short text: %+v", short)
	}
	if short.Box.W != 60*c.W+BoxPad.W || short.Box.H != 3*c.H+BoxPad.H {
		t.Errorf("a short text's box is %+v", short.Box)
	}
	long := LayoutFor(strings.Repeat("x\n", 199)+"x", c, screen)
	if long.Rows != 200 || long.Shown != 26 || !long.Scrolls || long.Box.H != 26*c.H+BoxPad.H {
		t.Errorf("200 lines: %+v (a box at most 45%% of the screen high)", long)
	}
	wide := LayoutFor(strings.Repeat("a", 150), c, screen)
	if wide.Columns != 100 || wide.Rows != 2 || wide.Shown != 2 {
		t.Errorf("a line of 150 characters: %+v (wrapped at 100 columns)", wide)
	}
	cjk := LayoutFor(strings.Repeat("日", 70), c, screen)
	if cjk.Columns != 100 || cjk.Rows != 2 {
		t.Errorf("70 wide characters take 140 cells: %+v", cjk)
	}
	// A larger text size makes a larger box, and never one wider than 60% of the screen or taller than 45%.
	big := LayoutFor(strings.Repeat("a", 150)+"\n"+strings.Repeat("y\n", 60), CellOf(26), screen)
	if big.Columns != 55 || big.Box.W > 0.6*screen.W+BoxPad.W || big.Box.H > 0.45*screen.H+BoxPad.H || !big.Scrolls {
		t.Errorf("at 26 points: %+v", big)
	}
	if big.Box.W <= short.Box.W*0.8 || big.Box.H <= short.Box.H {
		t.Errorf("a larger text size gives a smaller box: %+v, %+v", big.Box, short.Box)
	}
	tiny := LayoutFor("a\nb\nc\nd\ne\nf", c, Size{640, 120})
	if tiny.Shown < 2 || tiny.Columns < 20 {
		t.Errorf("on a tiny screen: %+v", tiny)
	}
	empty := LayoutFor("", c, screen)
	if empty.Rows != 1 || empty.Shown != 1 {
		t.Errorf("an empty text: %+v", empty)
	}
}
