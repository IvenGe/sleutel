// Package x11 draws the client's own windows on an X server (X11, and XWayland on GNOME and KDE): the question
// before a command, the confirmation of a wider term, Resume, pairing and the first-run screen (DESIGN device-control
// §1.6, §2.8, §6.1, §6.2). The text is Go Mono drawn by the client into an image, never markup. A button acts only on a
// press the client saw come from a real mouse or keyboard: a raw event of XInput2 from a device that is not one of the
// XTEST devices, at the very time of the window's own event, not sent with SendEvent, not within the first second
// after the window appeared or was uncovered or moved, and not while another window covers it; a click only where the
// window stood when its first second began, and on a button other than the default only while the window shows what
// the client drew there. Don't allow is the default; a key allows only after the word the window shows was typed on
// the button, and not within a second after the keyboard map changed. The stop key
// (Ctrl+Alt+Shift+Esc) is grabbed on the root window here too.
package x11

import (
	"crypto/rand"
	"math/big"
	"strings"
	"time"
)

// The XInput2 events the client reads (XI2.h).
const (
	xiHierarchyChanged = 11
	xiRawKeyPress      = 13
	xiRawKeyRelease    = 14
	xiRawButtonPress   = 15
	xiRawButtonRelease = 16
	xiRawMotion        = 17
)

// A device of XInput2: its id, use (1, 2 master pointer and keyboard; 3, 4 slave; 5 floating) and name.
type device struct {
	ID   uint16
	Use  uint16
	Name string
}

// A Raw event: what a device did, when (the server's time, in ms, the same as the window's own event has), and which
// device it came from.
type Raw struct {
	Type   int // xiRawKeyPress … xiRawMotion, or xiHierarchyChanged
	Time   uint32
	Detail uint32 // the key code or the button
	Source uint16
}

// What a press of the window's own is.
type Kind int

const (
	Button Kind = iota // a mouse button, pressed or let go
	Release
	Key
)

// A Verdict on a press: the person's own (Real), not (Refused), or not known until its raw event comes (Wait).
type Verdict int

const (
	Refused Verdict = iota
	Wait
	Real
)

func (v Verdict) String() string { return [...]string{"refused", "wait", "real"}[v] }

// Guard is how long after the window appeared, or was uncovered, it takes no input.
const Guard = time.Second

// A Gate decides whether a press in one of the client's windows came from the person at this computer (§2.8). It is
// pure: the window gives it the devices, the raw events, its own pointer events and whether it is covered.
type Gate struct {
	devs        map[uint16]bool // the slave devices that are real: not an XTEST device
	raw         []Raw           // the latest raw events
	since       time.Time       // when the window could last be clicked: shown or uncovered; zero while covered
	lastPointer uint32          // the time of the last pointer event in the window since then (0: none)
	pointerSent bool            // that event was sent by a program with SendEvent
}

// Devices reads the device list: every slave device that is not an XTEST device is real. A device that comes later is
// nobody until the list is read again.
func (g *Gate) Devices(ds []device) {
	g.devs = map[uint16]bool{}
	for _, d := range ds {
		if (d.Use == 3 || d.Use == 4) && !strings.HasSuffix(d.Name, " XTEST pointer") && !strings.HasSuffix(d.Name, " XTEST keyboard") {
			g.devs[d.ID] = true
		}
	}
}

func (g *Gate) real(id uint16) bool { return g.devs[id] }

// Raw keeps a raw event.
func (g *Gate) Raw(r Raw) {
	g.raw = append(g.raw, r)
	if len(g.raw) > 512 {
		g.raw = append([]Raw{}, g.raw[len(g.raw)-256:]...)
	}
}

// Visible says the window can be seen whole (true) or is covered, partly or wholly (false). Each time it can be seen
// again, the first second starts again, and the pointer must move anew.
func (g *Gate) Visible(on bool, now time.Time) {
	switch {
	case !on:
		g.since = time.Time{}
	case g.since.IsZero():
		g.since, g.lastPointer, g.pointerSent = now, 0, false
	}
}

// Pointer notes a pointer event in the window (it entered, or moved): the press that follows counts only when the
// person moved the pointer there with a real device, not a program that warped it or moved it through XTEST.
func (g *Gate) Pointer(t uint32, sent bool) {
	if g.since.IsZero() {
		return
	}
	g.lastPointer, g.pointerSent = t, sent
}

func rawType(k Kind) int {
	switch k {
	case Button:
		return xiRawButtonPress
	case Release:
		return xiRawButtonRelease
	}
	return xiRawKeyPress
}

// match finds the raw events of the time and type: whether one came from a real device, and whether one came from
// anything else (XTEST, or a device not known).
func (g *Gate) match(typ int, t uint32, detail uint32, withDetail bool) (real, other bool) {
	for _, r := range g.raw {
		if r.Type != typ || r.Time != t || (withDetail && r.Detail != detail) {
			continue
		}
		if g.real(r.Source) {
			real = true
		} else {
			other = true
		}
	}
	return
}

// Press decides a press (or the release of a button) of the window's own at server time t. sent says the event came
// with SendEvent. A button is matched by its time alone (the raw event names the button before the person's button
// mapping), a key by its time and key code.
func (g *Gate) Press(k Kind, t uint32, detail uint32, sent bool, now time.Time) Verdict {
	if sent || g.since.IsZero() || now.Sub(g.since) < Guard {
		return Refused
	}
	real, other := g.match(rawType(k), t, detail, k == Key)
	switch {
	case other:
		return Refused
	case !real:
		return Wait
	}
	if k != Key {
		// The pointer got there by the person's hand: the last pointer event in the window was a real motion.
		if g.lastPointer == 0 || g.pointerSent {
			return Refused
		}
		if r, o := g.match(xiRawMotion, g.lastPointer, 0, false); !r || o {
			return Refused
		}
	}
	return Real
}

// keyFocus is the keyboard's place among the buttons. Tab and Shift+Tab move it, and Enter and Escape choose the
// default, Don't allow: Enter never allows. Space on the default says No too. Space on another button chooses it only
// when the word the window shows was typed on that button just before (window.go): another program can give the
// window the focus or change the keyboard map without a key of its own, but typing meant for another program does not
// make a word of 5 letters it never saw, and the window starts the word again when the keyboard map changes.
type keyFocus struct {
	focus    int
	word     string // the word of this window that allows with the keyboard
	typed    int    // how much of it was typed
	mouseOff bool   // a click can only say No here now (Windows: an overlay of another program lies over the window)
}

// MouseOffNote is what the window says, in the line the keyboard leaves empty, while a click can only say No: another
// program's window that lets every click through lies over it (Windows), and may show anything over its buttons.
const MouseOffNote = "Another program's window lies over this one, so a click here can only say No."

// wordLetters are the letters of the words: consonants only, so that no word of a language comes out of them.
const wordLetters = "bcdfghjkmnpqrstvwxz"

// newWord gives a word of 5 different letters, at random: one that typing meant for another program does not make.
func newWord() string {
	letters := []byte(wordLetters)
	out := make([]byte, 0, 5)
	for len(out) < 5 {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(letters))))
		if err != nil {
			return ""
		}
		out = append(out, letters[n.Int64()])
		letters = append(letters[:n.Int64()], letters[n.Int64()+1:]...)
	}
	return string(out)
}

// newWordBut gives a new word that is not the one the window shows now.
func newWordBut(old string) string {
	for {
		if w := newWord(); w != old || w == "" {
			return w
		}
	}
}

// reset forgets what was typed of the word.
func (f *keyFocus) reset() { f.typed = 0 }

// key gives the button a key chooses, or -1. A letter of the word, in its turn and on a button other than the
// default, counts toward it; any other key starts it again.
func (f *keyFocus) key(d Dialog, sym string) int {
	n := len(d.Buttons)
	switch sym {
	case "Tab":
		f.focus = (f.focus + 1) % n
		f.typed = 0
	case "ISO_Left_Tab":
		f.focus = (f.focus + n - 1) % n
		f.typed = 0
	case "Return", "KP_Enter", "Escape":
		return d.Default
	case "space":
		if f.focus == d.Default {
			return d.Default
		}
		done := f.word != "" && f.typed == len(f.word)
		f.typed = 0
		if done {
			return f.focus
		}
	default:
		switch {
		case f.focus == d.Default || f.word == "" || len(sym) != 1:
			f.typed = 0
		case f.typed < len(f.word) && sym[0] == f.word[f.typed]:
			f.typed++
		case sym[0] == f.word[0]:
			f.typed = 1
		default:
			f.typed = 0
		}
	}
	return -1
}

// keysNote is what the window says of its keys, in two lines under the buttons: how the keyboard allows, and how far
// the person got on the button that has the focus.
func keysNote(d Dialog, f keyFocus) [2]string {
	if f.word == "" {
		return [2]string{"Allow with the mouse: the keyboard only says No.", ""}
	}
	first := "With the keyboard: Tab to a button, type “" + f.word + "”, then press space. Enter or Escape says No."
	if f.focus == d.Default || f.focus < 0 || f.focus >= len(d.Buttons) {
		if f.mouseOff {
			return [2]string{first, MouseOffNote}
		}
		return [2]string{first, ""}
	}
	name := "“" + d.Buttons[f.focus] + "”"
	switch {
	case f.typed == len(f.word):
		return [2]string{first, "Press space to choose " + name + "."}
	case f.typed > 0:
		return [2]string{first, "Typed for " + name + ": " + f.word[:f.typed]}
	}
	return [2]string{first, "Type the word to choose " + name + "."}
}
