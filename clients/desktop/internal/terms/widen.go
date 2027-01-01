package terms

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Zone is the time zone the texts are written in: this computer's.
var Zone = time.Local

// A Source is where a change of the terms comes from. Only the client's own window takes real input (§2.8); the Terms
// page in the browser may ask that window; the command line and a file can only narrow.
type Source string

const (
	Window      Source = "window"
	TermsPage   Source = "terms page"
	CommandLine Source = "command line"
	TermsFile   Source = "file"
	Tray        Source = "tray menu" // any program can click a menu: like the Terms page, it may only ask the window
)

func (s Source) where() string {
	switch s {
	case Window:
		return "in this window"
	case TermsPage:
		return "in the Terms page"
	case CommandLine:
		return "from the command line"
	case Tray:
		return "in the tray menu"
	}
	return "by another program"
}

// Activity is what Sleutel is doing here: a job running, when the last one ended (ms), programs left running.
type Activity struct {
	Running bool
	LastEnd int64
	Left    int
}

var (
	ErrWidenInWindow = errors.New("Widen the terms in the client's window.")
	ErrBusy          = errors.New(BusyText(stopKey))
)

// BusyText is why a widening waits while Sleutel is busy here, with the stop key as this computer's keyboard names it.
func BusyText(stopKey string) string {
	return "Wait until Sleutel is done here (or stop it with " + stopKey + "), then change this."
}

// QuietMs is how long after a job the window does not widen.
const QuietMs = 30e3

// MayWiden says whether a widening from this source may go on to the client's confirmation window: never from the
// command line or a file, and not while a job runs, within 30 seconds after one, or while programs that Sleutel
// commands started still run.
func MayWiden(src Source, a Activity, now int64) error {
	if src != Window && src != TermsPage && src != Tray {
		return ErrWidenInWindow
	}
	if a.Running || a.Left > 0 || (a.LastEnd > 0 && now-a.LastEnd < QuietMs) {
		return ErrBusy
	}
	return nil
}

// A Change of the terms: what, from and to (in the words of the Terms page), and whether it widens.
type Change struct {
	What, From, To string
	Widens         bool
	kind           string
	pause          bool
	folders        bool
}

// Line is the change as the local log writes it, with where it was made.
func (c Change) Line(src Source) string {
	if c.pause {
		if c.To == "paused" {
			return "Paused (" + src.where() + ")"
		}
		return "Resumed (" + src.where() + ")"
	}
	return fmt.Sprintf("%s: %s → %s (%s)", c.What, c.From, c.To, src.where())
}

func (c Change) String() string { return c.Line(Window) }

// Where says where a change was made, as the log writes it.
func (s Source) Where() string { return s.where() }

// KindName is the name of a kind on the Terms page.
func KindName(kind string) string {
	switch kind {
	case Commands:
		return "Run commands"
	case Input:
		return "Use the mouse and keyboard"
	case Files:
		return "Files"
	case Screen:
		return "See the screen"
	}
	return kind
}

// When writes a time as the Terms page does: "Fri 18:00", with the date when it is a week or more away.
func When(ms, now int64) string {
	t, n := time.UnixMilli(ms).In(Zone), time.UnixMilli(now).In(Zone)
	if t.Sub(n) >= 6*24*time.Hour || t.Before(n.Add(-24*time.Hour)) {
		return t.Format("Mon 2 Jan 15:04")
	}
	return t.Format("Mon 15:04")
}

func quoteList(xs []string, join string) string {
	q := make([]string, len(xs))
	for i, x := range xs {
		q[i] = "“" + x + "”"
	}
	if len(q) < 2 {
		return strings.Join(q, "")
	}
	return strings.Join(q[:len(q)-1], ", ") + " " + join + " " + q[len(q)-1]
}

// ScopeText is a grant in the words of the Terms page.
func ScopeText(kind string, g Grant, now int64) string {
	switch g.Scope {
	case Ask:
		return "Ask every time"
	case Allow:
		s := "Allow without asking until " + When(g.Until, now)
		if kind == Commands && len(g.Prefixes) > 0 {
			s += ", only commands that start with " + quoteList(g.Prefixes, "or")
		}
		if len(g.Apps) > 0 {
			s += ", only in " + strings.Join(g.Apps, ", ")
		}
		return s
	}
	return "Off"
}

var rank = map[string]int{Off: 0, Ask: 1, Allow: 2}

// narrower says whether list b allows no more than list a, where an empty list allows anything.
func narrower(a, b []string) bool {
	if len(a) == 0 {
		return true
	}
	return len(b) > 0 && !slices.ContainsFunc(b, func(x string) bool { return !slices.Contains(a, x) })
}

func grantWidens(kind string, a, b Grant) bool {
	if rank[b.Scope] != rank[a.Scope] {
		return rank[b.Scope] > rank[a.Scope]
	}
	if b.Scope != Allow {
		return false
	}
	return b.Until > a.Until || b.Set > a.Set || !narrower(a.Prefixes, b.Prefixes) || !narrower(a.Apps, b.Apps)
}

func sameGrant(a, b Grant) bool {
	if a.Scope != b.Scope {
		return false
	}
	if a.Scope != Allow {
		return true
	}
	return a.Until == b.Until && a.Set == b.Set && slices.Equal(a.Prefixes, b.Prefixes) && slices.Equal(a.Apps, b.Apps)
}

func onOff(v bool) string {
	if v {
		return "on"
	}
	return "off"
}

// Changes lists what differs from a to b, each with whether it widens. Only these narrow: a kind lower, an earlier
// end, fewer prefixes or apps, Pause, a blanked app added, hiding keys turned on, a shorter question or chat grant,
// not staying connected, not starting at sign-in. Everything else is a widening and needs the client's own window.
func Changes(a, b File, now int64) []Change {
	var out []Change
	for _, k := range Kinds {
		ga, gb := a.Terms.Of(k), b.Terms.Of(k)
		if !sameGrant(ga, gb) {
			out = append(out, Change{What: KindName(k), From: ScopeText(k, ga, now), To: ScopeText(k, gb, now), Widens: grantWidens(k, ga, gb), kind: k})
		}
	}
	if a.Terms.Paused != b.Terms.Paused {
		c := Change{What: "Sleutel on this computer", From: "running", To: "paused", Widens: !b.Terms.Paused, pause: true}
		if !b.Terms.Paused {
			c.From, c.To = "paused", "running"
		}
		out = append(out, c)
	}
	sa, sb := a.Settings, b.Settings
	num := func(what string, x, y int, unit string, widerWhenMore bool) {
		if x != y {
			out = append(out, Change{What: what, From: fmt.Sprint(x, unit), To: fmt.Sprint(y, unit), Widens: (y > x) == widerWhenMore})
		}
	}
	num("When nobody answers a question, the answer is No after", sa.QuestionSeconds, sb.QuestionSeconds, " seconds", true)
	num("“Allow this chat” lasts", sa.ChatMinutes, sb.ChatMinutes, " minutes", true)
	num("The log is kept", sa.LogDays, sb.LogDays, " days", false)
	flag := func(what string, x, y bool, widerWhenOn bool) {
		if x != y {
			out = append(out, Change{What: what, From: onOff(x), To: onOff(y), Widens: y == widerWhenOn})
		}
	}
	flag("Hide what looks like private keys and tokens in command output", sa.HideSecrets, sb.HideSecrets, false)
	flag("Start the client when I sign in", sa.StartAtSignIn, sb.StartAtSignIn, true)
	flag("Stay connected to Sleutel", sa.StayConnected, sb.StayConnected, true)
	if sa.LeaveTypedOut != sb.LeaveTypedOut {
		out = append(out, Change{What: "Leave typed text out of this log", From: onOff(sa.LeaveTypedOut), To: onOff(sb.LeaveTypedOut), Widens: true})
	}
	if !slices.Equal(sa.Folders, sb.Folders) {
		// A folder added widens Files, whatever Files allows now: it is there the next time Files is on.
		added := slices.ContainsFunc(sb.Folders, func(f Folder) bool { return !slices.Contains(sa.Folders, f) })
		out = append(out, Change{What: "Folders of Files", From: folderList(sa.Folders), To: folderList(sb.Folders), Widens: added, folders: true})
	}
	if !slices.Equal(sa.Blanked, sb.Blanked) {
		gone := slices.ContainsFunc(sa.Blanked, func(x string) bool { return !slices.Contains(sb.Blanked, x) })
		out = append(out, Change{What: "Blank these apps", From: listOr(sa.Blanked), To: listOr(sb.Blanked), Widens: gone})
	}
	text := func(what, x, y, empty string) {
		if x != y {
			out = append(out, Change{What: what, From: or(x, empty), To: or(y, empty), Widens: true})
		}
	}
	text("Commands start in", sa.Workdir, sb.Workdir, "~/Sleutel")
	text("Commands run in", sa.Shell, sb.Shell, "your own shell")
	text("Stop key", sa.StopKey, sb.StopKey, "Ctrl+Alt+Shift+Esc")
	return out
}

func or(s, empty string) string {
	if s == "" {
		return empty
	}
	return s
}

func folderList(fs []Folder) string {
	var names []string
	for _, f := range fs {
		names = append(names, f.Name)
	}
	return listOr(names)
}

func listOr(xs []string) string {
	if len(xs) == 0 {
		return "none"
	}
	return strings.Join(xs, ", ")
}

// Widens says whether going from a to b widens anything.
func Widens(a, b File, now int64) bool {
	return slices.ContainsFunc(Changes(a, b, now), func(c Change) bool { return c.Widens })
}

var doing = map[string]string{Commands: "run commands", Input: "use the mouse and keyboard", Files: "read and write files in the folders you chose", Screen: "see the screen"}

// Confirmation is the text of the client's own window that asks before a widening (§1.9).
func Confirmation(a, b File, now int64) string {
	var lines []string
	away := "Anyone who can use your Sleutel account can then run them here while you are away."
	for _, c := range Changes(a, b, now) {
		if !c.Widens {
			continue
		}
		switch {
		case c.pause:
			lines = append(lines, "Resume Sleutel on this computer?")
		case c.folders:
			for _, f := range b.Settings.Folders {
				if slices.Contains(a.Settings.Folders, f) {
					continue
				}
				lines = append(lines, "Let Sleutel read and write files in the folder “"+f.Name+"” ("+f.Path+") when Files allows it?")
			}
			if b.Terms.Of(Files).Scope == Allow {
				lines = append(lines, "Anyone who can use your Sleutel account can then read and write files there while you are away.")
			}
		case c.kind != "":
			g := b.Terms.Of(c.kind)
			switch {
			case g.Scope == Ask:
				lines = append(lines, "Let Sleutel ask you here before it may "+doing[c.kind]+"?")
			case c.kind == Commands && len(g.Prefixes) > 0:
				lines = append(lines, "Allow Sleutel to run commands that start with "+quoteList(g.Prefixes, "or")+" without asking, until "+When(g.Until, now)+"?", away)
			case c.kind == Commands:
				lines = append(lines, "Allow Sleutel to run any command without asking, until "+When(g.Until, now)+"?",
					"Any command means anything: Sleutel could also change these terms. "+away)
			default:
				lines = append(lines, "Allow Sleutel to "+doing[c.kind]+" without asking, until "+When(g.Until, now)+"?",
					"Anyone who can use your Sleutel account can then do that here while you are away.")
			}
		default:
			lines = append(lines, c.What+": "+c.From+" → "+c.To+"?")
		}
	}
	return strings.Join(lines, "\n")
}
