// Package shell runs the commands of jobs on this computer as the person (DESIGN device-control §1.5, §6.2): in their
// own shell, in the working folder, each command in a session of its own under a sentinel that is the subreaper of
// every program it starts (sentinel_linux.go), and in a systemd user scope when there is a user manager, so that the
// limit and Stop end them all; programs a command leaves running are counted, also by a later run of the client, and
// can be ended; what looks like keys is hidden before the output is cut like the page's clipText, and output that is
// not text is named, not sent.
package shell

import (
	"fmt"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// markVar and ownerVar mark every program of a job in its environment: a hint for what a later run of the client
// takes on, never the only way a program is found (a program can drop its environment; see sentinel_linux.go; the Mac client follows them by their group, follow.go).
const (
	markVar  = "SLEUTEL_JOB"
	ownerVar = "SLEUTEL_OWNER"
)

// A Spec is one command to run.
type Spec struct {
	Job     string
	Command string
	Timeout time.Duration
	// Hide hides what looks like keys and tokens in the output (redact.Hide), before it is cut; HideTail in the end of
	// an output whose start was cut off (redact.HideTail). Nil: nothing is hidden.
	Hide, HideTail func(string) (string, int)
}

// A Result of a command.
type Result struct {
	Text     string // stdout and stderr together, cut to 16,000 characters
	Exit     int
	Ms       int64
	TimedOut bool
	Stopped  bool
	Clipped  bool
	Binary   bool
	Left     int // programs the command started that still ran when it ended
	Hidden   int // what Hide hid
}

// A Program that a command left running.
type Program struct {
	Pid  int
	Job  string
	Name string
}

// MaxText is how much of the output goes back, in characters (UTF-16 units, as the page counts them).
const MaxText = 16000

// Family is the name of a shell as the shared rules read it: bash, zsh, fish, or sh for the others; on Windows
// powershell or cmd (WindowsFamily).
func Family(path string) string {
	if runtime.GOOS == "windows" {
		return WindowsFamily(path)
	}
	switch b := filepath.Base(path); b {
	case "bash", "zsh", "fish":
		return b
	}
	return "sh"
}

func units(r rune) int {
	if r >= 0x10000 {
		return 2
	}
	return 1
}

func len16(s string) int {
	n := 0
	for _, r := range s {
		n += units(r)
	}
	return n
}

// slice16 is s from unit from to unit to, never splitting a character.
func slice16(s string, from, to int) string {
	var b strings.Builder
	u := 0
	for _, r := range s {
		w := units(r)
		if u >= from && u+w <= to {
			b.WriteRune(r)
		}
		u += w
		if u >= to {
			break
		}
	}
	return b.String()
}

// clip cuts text as the page's clipText does: the first 55% and the last 40% of max, and how much was left out.
func clip(head, tail string, total int) (string, bool) {
	if total <= MaxText {
		return head, false
	}
	t16 := len16(tail)
	return slice16(head, 0, MaxText*55/100) + "\n… [" + strconv.Itoa(total-MaxText) + " characters left out] …\n" + slice16(tail, t16-MaxText*40/100, t16), true
}

// BinaryText names output that is not text.
func BinaryText(bytes int64) string {
	return fmt.Sprintf("The command printed %d bytes that are not text, so they were not sent.", bytes)
}

const (
	allCap  = 256 << 10
	headCap = 64 << 10
	tailCap = 64 << 10
)

// A collector keeps what a command prints: all of it up to 256 KB, after that its head and its tail, with the count
// of its characters and of what is not text.
type collector struct {
	all, head, tail []byte
	total           int64
	units           int
	nul             bool
	invalid         int
	carry           []byte
	over            bool
}

func (c *collector) Write(p []byte) (int, error) {
	n := len(p)
	c.total += int64(n)
	if !c.over && len(c.all)+n <= allCap {
		c.all = append(c.all, p...)
	} else {
		if !c.over {
			c.over = true
			c.head = append([]byte(nil), c.all[:min(len(c.all), headCap)]...)
			c.tail = append([]byte(nil), c.all...)
			c.all = nil
		}
		c.tail = append(c.tail, p...)
		if len(c.tail) > tailCap {
			c.tail = append([]byte(nil), c.tail[len(c.tail)-tailCap:]...)
		}
	}
	b := append(c.carry, p...)
	for len(b) > 0 {
		r, size := utf8.DecodeRune(b)
		if r == utf8.RuneError && size <= 1 {
			if !utf8.FullRune(b) {
				break
			}
			c.invalid++
			c.units++
			b = b[1:]
			continue
		}
		if r == 0 {
			c.nul = true
		}
		c.units += units(r)
		b = b[size:]
	}
	c.carry = append([]byte(nil), b...)
	return n, nil
}

// result gives the text to send. Keys are hidden before it is cut: over all of it when it was kept whole, else over
// the head and the tail kept (64 KB each, far more than what is sent of them), so that a key or a token cut where the
// text is cut, or whose start was in the part left out, does not leave in the part that is sent.
func (c *collector) result(hide, hideTail func(string) (string, int)) (text string, clipped, binary bool, hidden int) {
	if c.nul || int64(c.invalid)*20 > c.total {
		return BinaryText(c.total), false, true, 0
	}
	if !c.over {
		s := strings.ToValidUTF8(string(c.all), "\ufffd")
		if hide != nil {
			s, hidden = hide(s)
		}
		t, cl := clip(s, s, len16(s))
		return t, cl, false, hidden
	}
	tail := c.tail
	for len(tail) > 0 && !utf8.RuneStart(tail[0]) {
		tail = tail[1:]
	}
	head, end, total := strings.ToValidUTF8(string(c.head), "\ufffd"), strings.ToValidUTF8(string(tail), "\ufffd"), c.units
	if hide != nil {
		if hideTail == nil {
			hideTail = hide
		}
		h, n := hide(head)
		e, m := hideTail(end)
		total += len16(h) - len16(head) + len16(e) - len16(end)
		head, end, hidden = h, e, n+m
	}
	t, cl := clip(head, end, total)
	return t, cl, false, hidden
}

// shellArgs is how a shell runs a command: without its login and start-up files (bash --noprofile --norc, zsh -f, fish
// --no-config, csh -f), so that a file another command wrote in the home folder (~/.profile, ~/.bashrc, ~/.zshenv) is
// not read by the commands after it. The PATH is the one the client started with, that of the person's session.
func shellArgs(sh, command string) []string {
	switch strings.TrimSuffix(filepath.Base(sh), "-static") {
	case "bash":
		return []string{sh, "--noprofile", "--norc", "-c", command}
	case "zsh", "csh", "tcsh":
		return []string{sh, "-f", "-c", command}
	case "fish":
		return []string{sh, "--no-config", "-c", command}
	}
	return []string{sh, "-c", command}
}
