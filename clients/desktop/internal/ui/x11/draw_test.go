package x11

import (
	"fmt"
	"image/color"
	"strings"
	"testing"

	"sleutel/client/internal/show"
	"sleutel/client/internal/ui"
)

func theFontsOf(t *testing.T) *fonts {
	f, err := loadFonts()
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// rowsText puts the rows of the box together again, without their line numbers.
func rowsText(rows []string, gutter int) string {
	var b strings.Builder
	for i, r := range rows {
		r = r[gutter:]
		if i > 0 && !strings.HasPrefix(rows[i], strings.Repeat(" ", gutter)) {
			b.WriteString("\n")
		}
		b.WriteString(r)
	}
	return b.String()
}

func TestALongCommandIsShownWholeInTheBoxAndScrolls(t *testing.T) {
	var lines []string
	for i := 1; i <= 30; i++ {
		lines = append(lines, fmt.Sprintf("echo line %d", i))
	}
	lines[4] = "echo " + strings.Repeat("x", 300) // longer than the box is wide: cut into rows, not left out
	text := strings.Join(lines, "\n")
	rows := boxLines(text, 30, 90)
	if got := rowsText(rows, 4); got != text {
		t.Errorf("the rows hold another text:\n%s", got)
	}
	if !strings.HasPrefix(rows[0], " 1  echo line 1") || !strings.HasPrefix(rows[len(rows)-1], "30  echo line 30") {
		t.Errorf("the line numbers: %q … %q", rows[0], rows[len(rows)-1])
	}
	f := theFontsOf(t)
	sh := show.Show(text)
	d := Dialog{Title: "Sleutel asks to run a command", Box: &sh, Buttons: []string{"Allow once", "Don't allow"}, Default: 1}
	lay := f.draw(d, keyFocus{focus: 1}, -1, 0, -1, true)
	if lay.rows != len(rows) || lay.shown != boxRows {
		t.Errorf("rows %d shown %d", lay.rows, lay.shown)
	}
	if got := scrollBy(0, 1000, lay); got != lay.rows-lay.shown {
		t.Errorf("scrolling to the end stops at %d", got)
	}
	one := show.Show("git status")
	if rows := boxLines(one.Text, one.Lines, 90); len(rows) != 1 || rows[0] != "git status" {
		t.Errorf("a command of one line has no number: %q", rows)
	}
}

func TestCharactersTheFontCannotDrawAreShownAsMarksWithANote(t *testing.T) {
	f := theFontsOf(t)
	if got, n := f.visible("cat 한.txt “ok” ⟦U+202E⟧ ж"); got != "cat ⟦U+D55C⟧.txt “ok” ⟦U+202E⟧ ж" || n != 1 {
		t.Errorf("%q %d", got, n)
	}
	sh := show.Show("ls 中文")
	d := Dialog{Title: "t", Box: &sh, Buttons: []string{"Allow once", "Don't allow"}, Default: 1}
	plain := f.draw(Dialog{Title: "t", Box: &show.Shown{Text: "ls x", Lines: 1, Chars: 4}, Buttons: d.Buttons, Default: 1}, keyFocus{focus: 1}, -1, 0, -1, true)
	marked := f.draw(d, keyFocus{focus: 1}, -1, 0, -1, true)
	if marked.img.Bounds().Dy() <= plain.img.Bounds().Dy() {
		t.Error("no note was added under the box")
	}
}

func TestTheButtonsStandInOrderAndTheDefaultIsDrawnHeavy(t *testing.T) {
	f := theFontsOf(t)
	d := Dialog{Title: "Sleutel asks to run a command", Lines: []string{"bash, in ~/Sleutel:"}, Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Default: 2}
	lay := f.draw(d, keyFocus{focus: 2}, -1, 0, 60, true)
	if len(lay.buttons) != 3 || !(lay.buttons[0].Max.X < lay.buttons[1].Min.X && lay.buttons[1].Max.X < lay.buttons[2].Min.X) {
		t.Fatalf("%v", lay.buttons)
	}
	if lay.buttons[2].Max.X != winWidth-margin {
		t.Errorf("the default stands last, at the right: %v", lay.buttons[2])
	}
	edge := func(i int) color.RGBA {
		b := lay.buttons[i]
		return lay.img.RGBAAt(b.Min.X+1, b.Min.Y+b.Dy()/2)
	}
	if edge(2) != fg || edge(0) == fg {
		t.Errorf("the default's border %v, another's %v", edge(2), edge(0))
	}
	// Before the first second the buttons are drawn grey: they take nothing yet.
	if f.draw(d, keyFocus{focus: 2}, -1, 0, 60, false).img.Pix == nil {
		t.Fatal()
	}
}

// A question with no text of the AI's (a screenshot) shows no box: an empty box would look like a command that is not
// there.
func TestAQuestionWithoutTextShowsNoBox(t *testing.T) {
	q := ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}}
	d := askDialog(q)
	if d.Box != nil {
		t.Fatalf("a box: %+v", d.Box)
	}
	lay := theFontsOf(t).draw(d, keyFocus{focus: 2}, -1, 0, -1, true)
	if !lay.box.Empty() || len(lay.buttons) != 3 {
		t.Errorf("box %v, %d buttons", lay.box, len(lay.buttons))
	}
	withBox := ui.Question{Title: "Sleutel asks to run a command", Box: show.Show("ls"), Buttons: q.Buttons}
	if askDialog(withBox).Box == nil {
		t.Error("a command's question lost its box")
	}
}
