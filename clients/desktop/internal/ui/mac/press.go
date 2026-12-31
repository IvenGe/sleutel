// Which press of a button of the client's own window on a Mac is the person's (DESIGN device-control §1.6, §2.8 rule
// 2, threats 7.16 and 7.18), pure: a button acts on the event NSApp.currentEvent holds when it sends its action, and
// that event counts only when it came from the hardware (its source process is 0), went to that window, is the
// release of a click on that button (or Return, which says No), is new, and came after the window's first second while
// no other program's window lay over the button; and the press of that click (the same eventNumber), as the window
// recorded it, came from the hardware too, went down on that same button, and after the window's first second. A press
// through the Accessibility interface (AXPress), a performClick: or a window message has no event of its own behind
// it, or only an old one, or the release of a press made elsewhere: it does nothing.
package mac

// The NSEvent types a button of an alert can be pressed by.
const (
	NSLeftMouseDown = 1
	NSLeftMouseUp   = 2
	NSKeyDown       = 10
)

// A Press is NSApp.currentEvent as it was when a button acted.
type Press struct {
	None      bool    // there was no current event
	Type      int     // its NSEventType
	SourcePID int64   // the source process of its CGEvent (kCGEventSourceUnixProcessID): 0 from the hardware
	Window    int     // the window it went to (its windowNumber)
	Time      float64 // its timestamp, in seconds since the Mac started
	InButton  bool    // a mouse event's place is on the button that acted
	Key       string  // a key's characters
	Number    int     // a mouse event's eventNumber: a click's press and its release share it
	Down      Down    // for a release, the press of the left button with the same eventNumber, as the window saw it
}

// A Down is a press of the left mouse button that went to one of the client's windows, as the window recorded it when
// it came (an NSEvent local monitor): AppKit's button tracking consumes the release, so the press is the only part of
// a click that the client hears before the button acts.
type Down struct {
	Seen      bool    // the window recorded a press with this number
	Number    int     // its eventNumber
	Time      float64 // its timestamp
	SourcePID int64   // the source process of its CGEvent: 0 from the hardware
	Button    int     // the tag of the button it went down on; -1 for none of them
}

// How old the event behind an action may be: an action follows its event at once.
const freshFor = 0.5

// readyAfter is the time after a window shows in which none of its buttons takes input (§1.6).
const readyAfter = 1.0

// A Gate is the state of one window's buttons: which window, when it showed (again), and the last event it judged,
// so that one event acts once.
type Gate struct {
	window int
	shown  float64
	last   float64
}

// Show says that the window shows (again, after it came back to the front) at a time: its first second starts again.
func (g *Gate) Show(window int, at float64) {
	g.window, g.shown = window, at
}

// Judge says why a press of button (def is the default, the No) at now does not count, "" when it is the person's.
func (g *Gate) Judge(button, def int, p Press, now float64, covered bool) string {
	switch {
	case g.window == 0:
		return "not shown"
	case p.None:
		return "no event"
	case p.Time <= g.last:
		return "seen"
	}
	g.last = p.Time
	switch {
	case p.SourcePID != 0:
		return "sent by a program"
	case p.Window != g.window:
		return "another window"
	case now-p.Time > freshFor:
		return "old"
	case p.Time-g.shown < readyAfter:
		return "too soon"
	case p.Type == NSKeyDown:
		if button == def && p.Key == "\r" {
			return ""
		}
		return "keyboard"
	case p.Type != NSLeftMouseUp || !p.InButton:
		return "not a click on it"
	// The release alone does not say that NSButton tracked this click: a press elsewhere (Don't allow, the text) that was
	// let go over this button leaves its release as the current event without an action, and an AXPress may follow.
	case !p.Down.Seen || p.Down.Number != p.Number || p.Down.Button != button:
		return "not a click on it"
	case p.Down.SourcePID != 0:
		return "sent by a program"
	case p.Down.Time-g.shown < readyAfter:
		return "too soon"
	case covered:
		return "covered"
	}
	return ""
}

// Decide says whether a press counts.
func (g *Gate) Decide(button, def int, p Press, now float64, covered bool) bool {
	return g.Judge(button, def, p, now, covered) == ""
}
