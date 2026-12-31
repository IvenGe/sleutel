// The decisions that keep one press of the person's on one of the client's windows an answer to what that window shows,
// and to that window alone (DESIGN device-control §1.6, §2.8, threats 7.16 and 7.18), over given windows, pixels and
// Windows builds: a press reaches only the window on top at its point, so a click on the tray hint never answers the
// question under it; another of the client's own windows above a question covers it as another program's does; a
// click-through window of another program over a question leaves only Don't allow to the mouse; a button other than
// the default counts only while the window shows what the client drew; and the frame is kept out of captures only on
// Windows 10 2004 and later.
package win

import (
	"image"
	"testing"
	"time"

	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/x11"
)

const self = 4242 // the client's process

func TestAWindowAboveTheQuestionCoversItOrOnlyLiesOverIt(t *testing.T) {
	own := image.Rect(552, 401, 1368, 638)
	over := image.Rect(1000, 500, 1300, 600)
	away := image.Rect(0, 0, 300, 200)
	const layered, transparent = 0x00080000, 0x00000020
	cases := []struct {
		name              string
		above             []Above
		covered, overlaid bool
	}{
		{"nothing above it", nil, false, false},
		{"another program's window over it", []Above{{Rect: over, PID: 77, Shows: true}}, true, false},
		{"another program's window elsewhere", []Above{{Rect: away, PID: 77, Shows: true}}, false, false},
		{"another program's window that does not show", []Above{{Rect: over, PID: 77}}, false, false},
		{"another program's layered window that takes clicks", []Above{{Rect: over, PID: 77, ExStyle: layered, Shows: true}}, true, false},
		// An overlay may show anything over a button, and the click goes to the button below.
		{"another program's click-through overlay over it", []Above{{Rect: over, PID: 77, ExStyle: layered | transparent, Shows: true}}, false, true},
		{"a click-through overlay elsewhere", []Above{{Rect: away, PID: 77, ExStyle: layered | transparent, Shows: true}}, false, false},
		// The client's own tray hint, or a confirmation, above a question covers it: one press is one window's.
		{"the client's own tray hint over it", []Above{{Rect: over, PID: self, Shows: true}}, true, false},
		{"the client's own frame", []Above{{Rect: own, PID: self, ExStyle: layered | transparent, Shows: true, Frame: true}}, false, false},
		{"the frame and an overlay", []Above{{Rect: own, PID: self, ExStyle: layered | transparent, Shows: true, Frame: true}, {Rect: over, PID: 77, ExStyle: layered | transparent, Shows: true}}, false, true},
	}
	for _, c := range cases {
		covered, overlaid := Coverage(own, self, c.above)
		if covered != c.covered || overlaid != c.overlaid {
			t.Errorf("%s: covered %v, overlaid %v; want %v, %v", c.name, covered, overlaid, c.covered, c.overlaid)
		}
	}
}

// A window of the client's as the person sees it: where it stands, where its buttons are, and its gate.
type placedWindow struct {
	hwnd    uintptr
	rect    image.Rectangle
	buttons []image.Rectangle
	labels  []string
	gate    *Gate
}

func placeWindow(t *testing.T, hwnd uintptr, d x11.Dialog, work image.Rectangle) *placedWindow {
	t.Helper()
	dr, err := x11.Draw(d, x11.NewKeys(d, "bcdfg"), -1, 0, 60, true)
	if err != nil {
		t.Fatal(err)
	}
	border, inset := image.Pt(16, 39), image.Pt(8, 31) // a captioned popup's frame at 96 dpi
	l := LayoutFor(dr.Img.Bounds().Size(), 96, 100, border, work)
	origin := l.Window.Min.Add(inset)
	w := &placedWindow{hwnd: hwnd, rect: l.Window, labels: d.Buttons, gate: NewGate()}
	for _, r := range dr.Buttons {
		w.buttons = append(w.buttons, image.Rectangle{Min: r.Min.Mul(l.Scale), Max: r.Max.Mul(l.Scale)}.Add(origin))
	}
	return w
}

func (w *placedWindow) at(p image.Point) int {
	for i, r := range w.buttons {
		if p.In(r) {
			return i
		}
	}
	return -1
}

func TestOneRealClickOnTheTrayHintAnswersNothingInTheQuestionUnderIt(t *testing.T) {
	work := image.Rect(0, 0, 1920, 1040)
	q := ui.Question{Title: "Sleutel asks to see your screen", Lines: []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic."},
		Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}, Footer: "If you don't answer within 60 seconds, the answer is No.", Timeout: time.Minute}
	question := placeWindow(t, 0x10, x11.AskDialog(q), work)
	for _, top := range []*placedWindow{
		placeWindow(t, 0x20, x11.ConfirmDialog(ui.TrayHintWindow()), work),
		placeWindow(t, 0x30, x11.ConfirmDialog(ui.Confirmation{Title: "Resume Sleutel on this computer?", Yes: "Resume", No: "Stay paused"}), work),
	} {
		// The window on top at a point (WindowFromPoint's root): the later window, where it stands; else the question.
		under := func(p image.Point) uintptr {
			if p.In(top.rect) {
				return top.hwnd
			}
			return question.hwnd
		}
		found := false
		for i, a := range top.buttons {
			for j, b := range question.buttons {
				if !a.Overlaps(b) || j == len(question.buttons)-1 {
					continue
				}
				found = true
				pt := a.Intersect(b).Min.Add(image.Pt(1, 1))
				now := time.Unix(1000, 0)
				top.gate, question.gate = NewGate(), NewGate()
				top.gate.Visible(true, now)
				question.gate.Visible(true, now)
				chose := map[uintptr]int{top.hwnd: -1, question.hwnd: -1}
				for k, msg := range []uint32{wmMouseMove, wmLButtonDown, wmLButtonUp} {
					at := now.Add(2*time.Second + time.Duration(k)*50*time.Millisecond)
					e := Event{Mouse: true, Msg: msg, X: pt.X, Y: pt.Y}
					// The same hook event reaches every open window of the client's.
					for _, w := range []*placedWindow{top, question} {
						if c := w.gate.Mouse(e, Over(w.hwnd, under(pt), w.at(pt)), at); c >= 0 {
							chose[w.hwnd] = c
						}
					}
				}
				if chose[top.hwnd] != i {
					t.Errorf("%q: the click on the window on top chose %d", top.labels[i], chose[top.hwnd])
				}
				if chose[question.hwnd] != -1 {
					t.Errorf("one click on %q also chose %q of the question under it", top.labels[i], question.labels[chose[question.hwnd]])
				}
			}
		}
		if !found {
			t.Errorf("no button of %q lies over an allowing button of the question at this size: the test shows nothing", top.labels)
		}
	}
}

func TestOnlyTheDefaultCountsByMouseUnderAnOverlayAndOnlyAsDrawn(t *testing.T) {
	const allow, chat, no = 0, 1, 2
	cases := []struct {
		name              string
		button            int
		overlaid, asDrawn bool
		counts            bool
	}{
		{"Allow once, nothing over the window", allow, false, true, true},
		{"Allow this chat, nothing over the window", chat, false, true, true},
		{"Allow once under another program's overlay", allow, true, true, false},
		{"Allow this chat under another program's overlay", chat, true, true, false},
		{"Don't allow under another program's overlay", no, true, true, true},
		{"Allow once while the window does not show what the client drew", allow, false, false, false},
		{"Don't allow while the window does not show what the client drew", no, false, false, true},
	}
	for _, c := range cases {
		if got := MayChoose(c.button, no, c.overlaid, c.asDrawn); got != c.counts {
			t.Errorf("%s: MayChoose = %v, want %v", c.name, got, c.counts)
		}
	}
}

// bgraOf is a picture as the client keeps it to paint (BGRX), and as Windows reads the window back at a scale.
func bgraOf(img *image.RGBA) []byte {
	px := img.Pix
	out := make([]byte, len(px))
	for i := 0; i < len(px); i += 4 {
		out[i], out[i+1], out[i+2], out[i+3] = px[i+2], px[i+1], px[i], 0
	}
	return out
}

func scaled(bgra []byte, w, h, scale int) []byte {
	out := make([]byte, w*scale*h*scale*4)
	for y := 0; y < h*scale; y++ {
		for x := 0; x < w*scale; x++ {
			copy(out[(y*w*scale+x)*4:], bgra[((y/scale)*w+x/scale)*4:][:4])
			out[(y*w*scale+x)*4+3] = 0xff // what GDI gives back in the fourth byte does not count
		}
	}
	return out
}

func TestTheWindowShowsWhatTheClientDrewOrSomethingElse(t *testing.T) {
	q := ui.Question{Title: "Sleutel asks to run a command", Buttons: []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}}
	d := x11.AskDialog(q)
	dr, err := x11.Draw(d, x11.NewKeys(d, "bcdfg"), -1, 0, -1, true)
	if err != nil {
		t.Fatal(err)
	}
	w, h := dr.Img.Bounds().Dx(), dr.Img.Bounds().Dy()
	bgra := bgraOf(dr.Img)
	for _, scale := range []int{1, 2} {
		read := scaled(bgra, w, h, scale)
		if same, readable := ShowsAsDrawn(read, w*scale*4, bgra, w, h, scale); !same || !readable {
			t.Errorf("scale %d: the window as drawn: same %v, readable %v", scale, same, readable)
		}
		// Another program drew over Allow once (GetDC on the client's window): the labels are not the client's.
		b := dr.Buttons[0]
		changed := append([]byte(nil), read...)
		for y := b.Min.Y * scale; y < b.Max.Y*scale; y++ {
			for x := b.Min.X * scale; x < b.Max.X*scale; x++ {
				copy(changed[(y*w*scale+x)*4:], []byte{0x10, 0x80, 0x10, 0xff})
			}
		}
		if same, readable := ShowsAsDrawn(changed, w*scale*4, bgra, w, h, scale); same || !readable {
			t.Errorf("scale %d: drawn over by another program: same %v, readable %v", scale, same, readable)
		}
		// One pixel is enough: a label can be changed by a few.
		one := append([]byte(nil), read...)
		p := (b.Min.Y*scale+3)*w*scale + b.Min.X*scale + 3
		one[p*4] ^= 0xff
		if same, _ := ShowsAsDrawn(one, w*scale*4, bgra, w, h, scale); same {
			t.Errorf("scale %d: a pixel drawn over still reads as the client's picture", scale)
		}
	}
	// What Windows gives back where it cannot read the window (black, or too little): not known, and said so.
	if _, readable := ShowsAsDrawn(make([]byte, w*h*4), w*4, bgra, w, h, 1); readable {
		t.Error("an all-black read is taken for the window's own pixels")
	}
	if _, readable := ShowsAsDrawn(make([]byte, 16), w*4, bgra, w, h, 1); readable {
		t.Error("a read too short is taken for the window's own pixels")
	}
}

func TestWindowsKeepsTheFrameOutOfCapturesOnlyFrom2004(t *testing.T) {
	cases := []struct {
		build uint32
		setOK bool
		out   bool
	}{
		{17763, true, false}, // Windows 10 1809 (LTSC 2019): the call succeeds and acts as WDA_MONITOR
		{18363, true, false}, // 1909
		{19041, true, true},  // 2004
		{19045, true, true},  // 22H2
		{22631, true, true},  // Windows 11 23H2
		{22631, false, false},
	}
	for _, c := range cases {
		if got := ExcludesFromCapture(c.build, c.setOK); got != c.out {
			t.Errorf("build %d, set %v: ExcludesFromCapture = %v, want %v", c.build, c.setOK, got, c.out)
		}
	}
}
