package terms

import (
	"errors"
	"slices"
)

// Validate says what the Terms page refuses (§1.9): a standing grant past its longest end, a prefix that is not plain
// words or does not start with the program itself (whatever the end), the mouse and keyboard without the screen, and
// settings out of their range.
func Validate(f File, now int64) error {
	shell := f.Settings.Shell
	if shell == "" {
		shell = "bash"
	}
	for _, k := range Kinds {
		g := f.Terms.Of(k)
		if g.Scope != Allow {
			continue
		}
		if g.Until <= now {
			return errors.New("The end of “Allow without asking” for " + KindName(k) + " has passed. Choose a later one.")
		}
		// A prefix the closed rule refuses is refused whatever the end, so its text says what to list instead.
		if k == Commands {
			for _, p := range g.Prefixes {
				if v := VerdictOf(p, shell); v.Verdict == "bad" || v.Verdict == "refuse" {
					return errors.New(v.Text)
				}
			}
		}
		if g.Until-now > MaxOf(k, g, shell) {
			if MaxOf(k, g, shell) == MaxStanding {
				// The text of the first prefix that may not last longer says why: its program can run other programs, or
				// the client does not know whether it can.
				for _, p := range g.Prefixes {
					if k == Commands && !LongPrefix(p, shell) {
						return errors.New(VerdictOf(p, shell).Text + " At most 24 hours.")
					}
				}
				if k == Commands {
					return errors.New("Any command means anything: Sleutel could also change these terms. At most 24 hours.")
				}
				return errors.New("“Allow without asking” for " + KindName(k) + " lasts at most 24 hours.")
			}
			return errors.New("“Allow without asking” for " + KindName(k) + " lasts at most 30 days.")
		}
	}
	if f.Terms.Of(Input).Scope == Allow && f.Terms.Of(Screen).Scope == Off {
		return errors.New("Allow See the screen as well, or the AI cannot see where to click.")
	}
	return ValidateSettings(f.Settings)
}

// ValidateSettings checks the settings' ranges: a question's time, a chat grant's, the log's days.
func ValidateSettings(s Settings) error {
	if s.QuestionSeconds < 30 || s.QuestionSeconds > 300 {
		return errors.New("A question waits 30 to 300 seconds for an answer.")
	}
	if !slices.Contains([]int{5, 15, 60}, s.ChatMinutes) {
		return errors.New("“Allow this chat” lasts 5, 15 or 60 minutes.")
	}
	if s.LogDays < 1 || s.LogDays > 365 {
		return errors.New("The log is kept 1 to 365 days.")
	}
	return nil
}
