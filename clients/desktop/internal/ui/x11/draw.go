package x11

import (
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"strings"
	"sync"
	"unicode/utf8"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gomono"
	"golang.org/x/image/font/gofont/gomonobold"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/font/sfnt"
	"golang.org/x/image/math/fixed"

	"sleutel/client/internal/show"
	"sleutel/client/internal/ui"
)

// The look of the client's own windows: Go Mono, drawn by the client into an image, so that no toolkit and no markup
// stands between the text and what the person reads (DESIGN device-control §1.6, §6.1).
var (
	bg       = color.RGBA{0xff, 0xff, 0xff, 0xff}
	fg       = color.RGBA{0x1a, 0x1a, 0x1a, 0xff}
	grey     = color.RGBA{0x8a, 0x8a, 0x8a, 0xff}
	boxBg    = color.RGBA{0xf3, 0xf3, 0xf3, 0xff}
	boxLine  = color.RGBA{0x9a, 0x9a, 0x9a, 0xff}
	amberBg  = color.RGBA{0xff, 0xf1, 0xc8, 0xff}
	amberFg  = color.RGBA{0x6b, 0x45, 0x00, 0xff}
	buttonBg = color.RGBA{0xee, 0xee, 0xee, 0xff}
	focusFg  = color.RGBA{0x1f, 0x5f, 0xbf, 0xff}
)

const (
	winWidth  = 800
	margin    = 20
	cell      = 8  // the advance of every character of Go Mono at 13 px
	lineH     = 17 // a line of text
	boxRows   = 12 // the most lines the box shows before it scrolls
	buttonH   = 30
	buttonGap = 12
)

type fonts struct {
	body, bold font.Face
	sf         *sfnt.Font
	buf        sfnt.Buffer
	mu         sync.Mutex
}

var (
	fontOnce sync.Once
	theFonts *fonts
	fontErr  error
)

func loadFonts() (*fonts, error) {
	fontOnce.Do(func() {
		sf, err := opentype.Parse(gomono.TTF)
		if err != nil {
			fontErr = err
			return
		}
		sb, err := opentype.Parse(gomonobold.TTF)
		if err != nil {
			fontErr = err
			return
		}
		body, err := opentype.NewFace(sf, &opentype.FaceOptions{Size: 13, DPI: 72, Hinting: font.HintingFull})
		if err != nil {
			fontErr = err
			return
		}
		bold, err := opentype.NewFace(sb, &opentype.FaceOptions{Size: 13, DPI: 72, Hinting: font.HintingFull})
		if err != nil {
			fontErr = err
			return
		}
		theFonts = &fonts{body: body, bold: bold, sf: sf}
	})
	return theFonts, fontErr
}

// drawable says whether Go Mono has the character; the double brackets of the marks are drawn by hand.
func (f *fonts) drawable(r rune) bool {
	if r == '⟦' || r == '⟧' {
		return true
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	i, err := f.sf.GlyphIndex(&f.buf, r)
	return err == nil && i != 0
}

// visible writes every character the font cannot draw as a mark, as show() writes the hard-to-see ones, and counts
// them: a character the window would draw as an empty box could hide what it is.
func (f *fonts) visible(s string) (string, int) {
	var b strings.Builder
	n := 0
	for _, r := range s {
		switch {
		case r == '\n' || r == '\t' || f.drawable(r):
			b.WriteRune(r)
		default:
			fmt.Fprintf(&b, "⟦U+%04X⟧", r)
			n++
		}
	}
	return b.String(), n
}

// wrap breaks a paragraph into lines of at most n characters, at spaces where it can.
func wrap(s string, n int) []string {
	var out []string
	for _, para := range strings.Split(s, "\n") {
		words := strings.Split(para, " ")
		line := ""
		for _, w := range words {
			for utf8.RuneCountInString(w) > n { // a word longer than a line is cut where it must be
				if line != "" {
					out = append(out, line)
					line = ""
				}
				r := []rune(w)
				out = append(out, string(r[:n]))
				w = string(r[n:])
			}
			switch {
			case line == "":
				line = w
			case utf8.RuneCountInString(line)+1+utf8.RuneCountInString(w) <= n:
				line += " " + w
			default:
				out = append(out, line)
				line = w
			}
		}
		out = append(out, line)
	}
	return out
}

// boxLines are the rows of the box: each line of the text with its number when there is more than one, cut into rows
// as wide as the box. Nothing is left out; a long text scrolls.
func boxLines(text string, lines int, width int) []string {
	src := strings.Split(text, "\n")
	gutter := 0
	if lines > 1 {
		gutter = len(fmt.Sprint(len(src))) + 2
	}
	room := width - gutter
	if room < 8 {
		room = 8
	}
	var out []string
	for i, l := range src {
		l = strings.ReplaceAll(l, "\t", "    ")
		r := []rune(l)
		first := true
		for first || len(r) > 0 {
			k := min(room, len(r))
			prefix := ""
			if gutter > 0 {
				if first {
					prefix = fmt.Sprintf("%*d  ", gutter-2, i+1)
				} else {
					prefix = strings.Repeat(" ", gutter)
				}
			}
			out = append(out, prefix+string(r[:k]))
			r = r[k:]
			first = false
		}
	}
	return out
}

// A Dialog is what one of the client's windows shows: a question about a command or a confirmation.
type Dialog struct {
	Title   string
	Lines   []string
	Box     *show.Shown // the command, for a question
	Notes   []string    // in amber
	Buttons []string    // left to right
	Default int         // the button Enter and Escape choose: Don't allow, Cancel
	Footer  string
}

// KeysNote stands under the buttons of every window with more than its default: the keys say No (Escape, Enter, or
// space on the default), and allowing takes a click. Another program can give the window the keyboard focus or change
// what the keys mean without sending a key of its own, so a key never allows.
const KeysNote = "Allow with the mouse: the keyboard only says No."

// askDialog is the window of a question: its last button, Don't allow, is the default.
func askDialog(q ui.Question) Dialog {
	box := q.Box
	return Dialog{Title: q.Title, Lines: q.Lines, Box: &box, Notes: q.Notes, Buttons: q.Buttons, Default: len(q.Buttons) - 1, Footer: q.Footer}
}

// confirmDialog is a yes-or-no window: No (Cancel, Stay paused, Quit) is the default.
func confirmDialog(c ui.Confirmation) Dialog {
	return Dialog{Title: c.Title, Lines: c.Lines, Buttons: []string{c.Yes, c.No}, Default: 1}
}

// A layout is a dialog drawn: its picture and where its buttons are.
type layout struct {
	img     *image.RGBA
	buttons []image.Rectangle
	box     image.Rectangle // where the box is, for the wheel
	rows    int             // the rows of the box
	shown   int             // how many fit
	footerY int
}

func fill(img *image.RGBA, r image.Rectangle, c color.Color) {
	draw.Draw(img, r, &image.Uniform{c}, image.Point{}, draw.Src)
}

func frame(img *image.RGBA, r image.Rectangle, c color.Color, w int) {
	fill(img, image.Rect(r.Min.X, r.Min.Y, r.Max.X, r.Min.Y+w), c)
	fill(img, image.Rect(r.Min.X, r.Max.Y-w, r.Max.X, r.Max.Y), c)
	fill(img, image.Rect(r.Min.X, r.Min.Y, r.Min.X+w, r.Max.Y), c)
	fill(img, image.Rect(r.Max.X-w, r.Min.Y, r.Max.X, r.Max.Y), c)
}

// text draws one line at x, with the baseline at y; the brackets of the marks are drawn by hand.
func (f *fonts) text(img *image.RGBA, face font.Face, x, y int, s string, c color.Color) {
	d := &font.Drawer{Dst: img, Src: &image.Uniform{c}, Face: face}
	for _, r := range s {
		switch r {
		case '⟦', '⟧':
			top, bottom := y-11, y+2
			l := x + 2
			if r == '⟧' {
				l = x + 3
			}
			fill(img, image.Rect(l, top, l+1, bottom), c)
			fill(img, image.Rect(l+2, top, l+3, bottom), c)
			if r == '⟦' {
				fill(img, image.Rect(l, top, l+5, top+1), c)
				fill(img, image.Rect(l, bottom-1, l+5, bottom), c)
			} else {
				fill(img, image.Rect(l-2, top, l+3, top+1), c)
				fill(img, image.Rect(l-2, bottom-1, l+3, bottom), c)
			}
		default:
			d.Dot = fixed.P(x, y)
			d.DrawString(string(r))
		}
		x += cell
	}
}

// draw lays out and draws a dialog. focus is the button with the keyboard focus, pressed the one held down, scroll
// the first row of the box shown, left the seconds left (negative: no countdown), ready whether the buttons take
// input now (they do not for the first second, nor while another window covers this one).
func (f *fonts) draw(d Dialog, focus, pressed, scroll, left int, ready bool) layout {
	chars := (winWidth - 2*margin) / cell
	type row struct {
		s     string
		face  font.Face
		color color.Color
		amber bool
	}
	var top []row
	title, _ := f.visible(d.Title)
	for _, l := range wrap(title, chars) {
		top = append(top, row{l, f.bold, fg, false})
	}
	top = append(top, row{"", f.body, fg, false})
	for _, p := range d.Lines {
		p, _ = f.visible(p)
		for _, l := range wrap(p, chars) {
			top = append(top, row{l, f.body, fg, false})
		}
	}
	var rows []string
	notes := append([]string{}, d.Notes...)
	if d.Box != nil {
		text, missing := f.visible(d.Box.Text)
		rows = boxLines(text, d.Box.Lines, chars-2)
		if missing > 0 {
			notes = append(notes, fmt.Sprintf("This text holds %s that this window cannot draw; they are shown as ⟦U+…⟧.", count(missing, "character", "characters")))
		}
	}
	var below []row
	for _, n := range notes {
		n, _ = f.visible(n)
		for _, l := range wrap(n, chars-2) {
			below = append(below, row{l, f.body, amberFg, true})
		}
	}
	shown := min(len(rows), boxRows)
	h := margin + len(top)*lineH
	boxH := 0
	if d.Box != nil {
		boxH = max(shown, 1)*lineH + 12
		h += 6 + boxH + lineH + 4
	}
	if len(below) > 0 {
		h += 6 + len(below)*lineH + 8
	}
	h += 14 + buttonH + 12
	if d.Footer != "" {
		h += lineH
	}
	if len(d.Buttons) > 1 {
		h += lineH
	}
	h += margin
	img := image.NewRGBA(image.Rect(0, 0, winWidth, h))
	fill(img, img.Bounds(), bg)
	y := margin
	for _, r := range top {
		f.text(img, r.face, margin, y+13, r.s, r.color)
		y += lineH
	}
	out := layout{img: img}
	if d.Box != nil {
		y += 6
		box := image.Rect(margin, y, winWidth-margin, y+boxH)
		fill(img, box, boxBg)
		frame(img, box, boxLine, 1)
		out.box, out.rows, out.shown = box, len(rows), shown
		scroll = max(0, min(scroll, len(rows)-shown))
		for i := 0; i < shown; i++ {
			f.text(img, f.body, margin+8, y+6+i*lineH+13, rows[scroll+i], fg)
		}
		if len(rows) > shown { // a scroll bar: where the rows shown are among all
			bar := image.Rect(box.Max.X-6, box.Min.Y+2, box.Max.X-2, box.Max.Y-2)
			fill(img, bar, boxLine)
			hgt := bar.Dy()
			a := bar.Min.Y + hgt*scroll/len(rows)
			b := bar.Min.Y + hgt*(scroll+shown)/len(rows)
			fill(img, image.Rect(bar.Min.X, a, bar.Max.X, max(b, a+6)), fg)
		}
		y += boxH
		size := d.Box.Size()
		if len(rows) > shown {
			size += fmt.Sprintf("  (rows %d to %d of %d; scroll for the rest)", scroll+1, scroll+shown, len(rows))
		}
		f.text(img, f.body, margin, y+lineH, size, grey)
		y += lineH + 4
	}
	if len(below) > 0 {
		y += 6
		fill(img, image.Rect(margin, y, winWidth-margin, y+len(below)*lineH+8), amberBg)
		y += 4
		for _, r := range below {
			f.text(img, r.face, margin+8, y+13, r.s, r.color)
			y += lineH
		}
		y += 4
	}
	y += 14
	// The buttons stand at the right, left to right; the default has the heavy border.
	widths := make([]int, len(d.Buttons))
	total := 0
	for i, b := range d.Buttons {
		widths[i] = utf8.RuneCountInString(b)*cell + 28
		total += widths[i]
	}
	total += buttonGap * max(0, len(d.Buttons)-1)
	x := winWidth - margin - total
	for i, b := range d.Buttons {
		r := image.Rect(x, y, x+widths[i], y+buttonH)
		out.buttons = append(out.buttons, r)
		face, ink := f.body, fg
		if !ready {
			ink = grey
		}
		fill(img, r, buttonBg)
		if i == pressed {
			fill(img, r, boxLine)
		}
		frame(img, r, boxLine, 1)
		if i == d.Default {
			frame(img, r, fg, 2)
			face = f.bold
		}
		if i == focus {
			frame(img, r.Inset(3), focusFg, 1)
		}
		f.text(img, face, x+14, y+20, b, ink)
		x += widths[i] + buttonGap
	}
	y += buttonH + 12
	if d.Footer != "" {
		footer := d.Footer
		if left >= 0 {
			footer += fmt.Sprintf("  (%d s left)", left)
		}
		f.text(img, f.body, margin, y+13, footer, grey)
		out.footerY = y
		y += lineH
	}
	if len(d.Buttons) > 1 {
		f.text(img, f.body, margin, y+13, KeysNote, grey)
	}
	return out
}

// scrollBy moves the box by step rows, within its rows.
func scrollBy(scroll, step int, lay layout) int {
	return max(0, min(scroll+step, lay.rows-lay.shown))
}

func count(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}
