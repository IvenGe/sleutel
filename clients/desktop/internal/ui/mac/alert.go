// The client's own windows on a Mac as pure parts (DESIGN device-control §1.2, §1.6, §1.9, §2.8, §6.1, §6.4): what each
// part of an NSAlert holds for a question, a confirmation and the first-run screen, in which order its buttons stand
// and which answer each gives, the lines under its scrolling box with the countdown, and how large that box is for a
// given text size. alert_darwin.go shows them through AppKit. Pure, so that every text and every size is tested on
// every system.
package mac

import (
	"fmt"
	"math"
	"strings"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// The titles of the client's own windows: the client's own by their title too (§2.8 rule 1), as on every system.
const (
	QuestionTitle = "Sleutel client: question"
	ConfirmTitle  = "Sleutel client: confirmation"
)

// KeysLine is what a window of the Mac client says of its keyboard: Return says No, and only a click of the person's
// own allows. macOS gives a keyboard that moves among buttons (Full Keyboard Access) and a press through the
// Accessibility interface the same action as a click, and another program can move that focus without a key: so a
// key never allows here.
const KeysLine = "Allow with the mouse: the keyboard only says No."

// An Alert is one window of the client's own as NSAlert shows it.
type Alert struct {
	Title   string   // the window's title
	Message string   // NSAlert's message text, in bold at its top
	Text    string   // the scrolling box: the lines, then the command with its line numbers and its size; plain text
	Notes   []string // in amber, under the box
	Footer  string   // the time a question waits, under the notes
	Buttons []string // in NSAlert's order: the first, the default (Return), stands on the right; it is the No
	order   []int    // the place of each button among the question's buttons, left to right
}

// QuestionAlert is the window of a question (§1.6): its last button, Don't allow, is NSAlert's first, so that it is
// the default and stands on the right, and the others follow it leftwards in the question's order.
func QuestionAlert(q ui.Question) Alert {
	a := Alert{Title: QuestionTitle, Message: ui.Plain(q.Title), Footer: q.Footer}
	var b strings.Builder
	for i, l := range q.Lines {
		if i > 0 {
			b.WriteString("\n")
		}
		b.WriteString(ui.Plain(l))
	}
	if q.HasBox() {
		if b.Len() > 0 {
			b.WriteString("\n\n")
		}
		lines := strings.Split(q.Box.Text, "\n")
		for i, l := range lines {
			if len(lines) > 1 {
				fmt.Fprintf(&b, "%*d  %s\n", len(fmt.Sprint(len(lines))), i+1, l)
			} else {
				b.WriteString(l + "\n")
			}
		}
		b.WriteString("\n" + q.Box.Size())
	}
	a.Text = b.String()
	for _, n := range q.Notes {
		a.Notes = append(a.Notes, ui.Plain(n))
	}
	for i := len(q.Buttons) - 1; i >= 0; i-- {
		a.Buttons = append(a.Buttons, q.Buttons[i])
		a.order = append(a.order, i)
	}
	return a
}

// ConfirmAlert is a yes-or-no window: pairing, a wider term, Resume, the first-run screen. Its No (Cancel, Stay paused,
// Quit) is the default, on the right.
func ConfirmAlert(c ui.Confirmation) Alert {
	lines := make([]string, len(c.Lines))
	for i, l := range c.Lines {
		lines[i] = ui.Plain(l)
	}
	return Alert{Title: ConfirmTitle, Message: ui.Plain(c.Title), Text: strings.Join(lines, "\n"), Buttons: []string{c.No, c.Yes}, order: []int{1, 0}}
}

// Choice is the place among the question's buttons (left to right; for a confirmation 0 is Yes) of NSAlert's button
// i; -1 for a button that is not there.
func (a Alert) Choice(i int) int {
	if i < 0 || i >= len(a.order) {
		return -1
	}
	return a.order[i]
}

// AnswerOf is the answer of a question of n buttons whose button choice was chosen: the first allows once, the second
// of three allows the chat, any other (Don't allow, none) is No.
func AnswerOf(n, choice int) terms.Answer {
	switch {
	case choice == 0:
		return terms.Once
	case choice == 1 && n == 3:
		return terms.Chat
	}
	return terms.No
}

// NotesText is what the amber line under the box says.
func (a Alert) NotesText() string { return strings.Join(a.Notes, "\n") }

// FooterText is the line under the notes: the time a question waits, counting down (left seconds; negative: none), and
// what the keyboard does.
func (a Alert) FooterText(left int) string {
	var lines []string
	if a.Footer != "" {
		f := a.Footer
		if left >= 0 {
			f += fmt.Sprintf("  (%d s left)", left)
		}
		lines = append(lines, f)
	}
	if len(a.Buttons) > 1 {
		lines = append(lines, KeysLine)
	}
	return strings.Join(lines, "\n")
}

// A Size is a width and a height in points.
type Size struct{ W, H float64 }

// A Cell is the place one character of the box's monospace font takes, in points.
type Cell = Size

// CellOf is the cell of Menlo, the box's font, at a text size: its advance is 1233/2048 of the size, and AppKit sets
// its lines 1.17 of the size apart (15 points at 13).
func CellOf(size float64) Cell {
	return Cell{W: size * 1233 / 2048, H: math.Round(size * 1.17)}
}

// BoxPad is what a box takes beyond its rows and columns: the text view's padding of 5 points on each side of a line,
// the scroll bar of 16, the border of 1 round it, and an inset of 4 above and below the text.
var BoxPad = Size{W: 2*5 + 16 + 2, H: 2*4 + 2}

// A BoxLayout is the size of an alert's scrolling box for a text: the columns of a row, the rows of the text at that
// width (long lines wrap), the rows shown, whether it scrolls, and the box in points.
type BoxLayout struct {
	Columns, Rows, Shown int
	Scrolls              bool
	Box                  Size
}

// The box's bounds: at least 60 columns where the screen has room, at most 100, and never wider than 60% of the
// screen's visible part or higher than 45% of it, so that the message, the notes and the buttons always show; at least
// two rows and 20 columns on the smallest screen.
const (
	minColumns, maxColumns  = 60, 100
	widthShare, heightShare = 0.6, 0.45
)

// LayoutFor is the box of a text at a cell's size on a screen whose visible part is visible.
func LayoutFor(text string, c Cell, visible Size) BoxLayout {
	lines := strings.Split(text, "\n")
	longest := 0
	for _, l := range lines {
		longest = max(longest, cells(l))
	}
	fit := max(20, int(math.Floor(visible.W*widthShare/c.W)))
	cols := min(max(longest, minColumns), maxColumns, fit)
	rows := 0
	for _, l := range lines {
		rows += max(1, (cells(l)+cols-1)/cols)
	}
	shown := min(rows, max(2, int(math.Floor(visible.H*heightShare/c.H))))
	return BoxLayout{Columns: cols, Rows: rows, Shown: shown, Scrolls: rows > shown,
		Box: Size{W: float64(cols)*c.W + BoxPad.W, H: float64(shown)*c.H + BoxPad.H}}
}

// cells is how many cells of a monospace font a line takes: two for a wide character (Chinese, Japanese and Korean
// letters, full-width forms, most emoji), one for any other.
func cells(s string) int {
	n := 0
	for _, r := range s {
		n++
		if wide(r) {
			n++
		}
	}
	return n
}

func wide(r rune) bool {
	switch {
	case r >= 0x1100 && r <= 0x115F, r >= 0x2E80 && r <= 0xA4CF && r != 0x303F, r >= 0xAC00 && r <= 0xD7A3,
		r >= 0xF900 && r <= 0xFAFF, r >= 0xFE30 && r <= 0xFE4F, r >= 0xFF00 && r <= 0xFF60, r >= 0xFFE0 && r <= 0xFFE6,
		r >= 0x1F300 && r <= 0x1FAFF, r >= 0x20000 && r <= 0x3FFFD:
		return true
	}
	return false
}
