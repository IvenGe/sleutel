// The drawing and the keyboard of the client's own windows, for every desktop where the client draws them itself:
// Windows draws its windows with these too (internal/ui/win), so that the person reads the same text, the same marks of
// hard-to-see characters, the same buttons and the same word that allows with the keyboard, whatever computer they are
// at (DESIGN device-control §1.6, §2.8, §6.1). Pure, as draw.go and gate.go are.
package x11

import (
	"image"

	"sleutel/client/internal/ui"
)

// AskDialog is the window of a question: its last button, Don't allow, is the default.
func AskDialog(q ui.Question) Dialog { return askDialog(q) }

// ConfirmDialog is a yes-or-no window: No is the default.
func ConfirmDialog(c ui.Confirmation) Dialog { return confirmDialog(c) }

// A Drawn is a dialog drawn: its picture, where its buttons are, where its box is (for the wheel), how many rows the
// box has and how many of them show.
type Drawn struct {
	Img         *image.RGBA
	Buttons     []image.Rectangle
	Box         image.Rectangle
	Rows, Shown int
}

// Keys is the keyboard's place among a window's buttons and the word that allows with the keyboard (keyFocus).
type Keys struct{ f keyFocus }

// NewKeys starts the keyboard on the default button, with a word ("" allows nothing with the keyboard).
func NewKeys(d Dialog, word string) *Keys { return &Keys{f: keyFocus{focus: d.Default, word: word}} }

// NewWord gives a word of 5 letters, at random, that typing meant for another program does not make.
func NewWord() string { return newWord() }

// Key gives the button a key chooses (by its X name: Tab, ISO_Left_Tab, Return, Escape, space, a letter), or -1.
func (k *Keys) Key(d Dialog, sym string) int { return k.f.key(d, sym) }

// Reset forgets what was typed of the word.
func (k *Keys) Reset() { k.f.reset() }

// MouseOff says whether a click can only say No in this window now (Windows: while another program's window that lets
// every click through lies over it): the window then says so under its buttons, and the keyboard allows as before.
func (k *Keys) MouseOff(on bool) { k.f.mouseOff = on }

// Draw draws a dialog: pressed is the button held down (-1: none), scroll the first row of the box shown, left the
// seconds left (negative: no countdown), ready whether the buttons take input now.
func Draw(d Dialog, k *Keys, pressed, scroll, left int, ready bool) (Drawn, error) {
	f, err := loadFonts()
	if err != nil {
		return Drawn{}, err
	}
	lay := f.draw(d, k.f, pressed, scroll, left, ready)
	return Drawn{Img: lay.img, Buttons: lay.buttons, Box: lay.box, Rows: lay.rows, Shown: lay.shown}, nil
}

// ScrollBy moves the box of a drawn dialog by step rows, within its rows.
func ScrollBy(scroll, step int, d Drawn) int { return max(0, min(scroll+step, d.Rows-d.Shown)) }
