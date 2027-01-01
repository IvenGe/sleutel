package terms

import (
	"errors"
	"slices"
	"strings"
	"unicode"
)

// Validate says what the Terms page refuses (§1.9): a standing grant past its longest end, a grant of commands set more
// than a minute after now, a prefix that is not plain words or does not start with the program itself (whatever the
// end), the mouse and keyboard without the screen, and settings out of their range.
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
		// The Terms page stamps a grant with the time it is given: a grant of commands set more than a minute later was
		// not given now, and Files' writes, kept by this clock, would not reach it (wroteSince).
		if k == Commands && g.Set > now+60e3 {
			return errors.New("“Allow without asking” for " + KindName(k) + " was given at a time that has not come yet on this computer's clock. Give it a new end time.")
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
	return validFolders(s.Folders)
}

// MaxFolders is how many folders Files may have: enough for a person's own folders, few enough to read in one question.
const MaxFolders = 20

// validFolders checks the folders of Files as the terms file holds them: a name and a whole path each, no name twice.
// Whether a path is a folder on this computer, and whether it may be chosen, the agent checks when one is added.
func validFolders(fs []Folder) error {
	if len(fs) > MaxFolders {
		return errors.New("Files has at most 20 folders.")
	}
	seen := map[string]bool{}
	for _, f := range fs {
		if strings.TrimSpace(f.Name) == "" || len(f.Name) > 255 || strings.ContainsFunc(f.Name, unicode.IsControl) {
			return errors.New("A folder of Files needs a name.")
		}
		if !wholePath(f.Path) || strings.ContainsFunc(f.Path, unicode.IsControl) {
			return errors.New("The folder “" + f.Name + "” has no whole path.")
		}
		if seen[f.Name] {
			return errors.New("Two folders of Files are named “" + f.Name + "”.")
		}
		seen[f.Name] = true
	}
	return nil
}

// wholePath is a path from the top of a disk on any system the client runs on: /…, C:\… or \\server\share.
func wholePath(p string) bool {
	switch {
	case strings.HasPrefix(p, "/"), strings.HasPrefix(p, `\\`):
		return true
	case len(p) >= 3 && p[1] == ':' && (p[2] == '\\' || p[2] == '/'):
		c := p[0] | 0x20
		return c >= 'a' && c <= 'z'
	}
	return false
}
