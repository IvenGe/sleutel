package terms

import "slices"

// A ChatGrant is "Allow this chat for N minutes", chosen at a question: one chat, one kind, until its end.
type ChatGrant struct {
	Chat  string `json:"chat"`
	Kind  string `json:"kind"`
	Until int64  `json:"until"`
}

// A Job, as decide reads it: its kind, for commands the command and the shell it runs in, the chat, what the chat has
// read from outside this device (tainted: sandbox, device, web, files), whether the file the command's first word
// runs, as the shell finds it, is one that commands can change (Changeable: in the home folder or the working folder, or
// the person's to write; the platform finds it, shell.Runner.Program on Linux), whether Files may write on this
// device without a question now (FilesOpen: by a standing grant of Files, or a chat grant of Files in any chat, with a
// folder chosen), and when Files last wrote here without a question (FilesWrote, ms; 0: never; the client keeps it with
// its terms).
type Job struct {
	Kind       string   `json:"kind"`
	Command    string   `json:"command"`
	Shell      string   `json:"shell"`
	Chat       string   `json:"chat"`
	Tainted    []string `json:"tainted"`
	Changeable bool     `json:"changeable"`
	FilesOpen  bool     `json:"filesOpen"`
	FilesWrote int64    `json:"filesWrote"`
}

// A Step is what the platform found for one step of the mouse and keyboard (or the screen): the app at the point or in
// front, whether it is a terminal or a Run dialog and the text typed into it, the lock, the secure desktop, an elevated
// window, a blanked app, the client's own window, and the app a question named for this step.
type Step struct {
	App           *string `json:"app"`
	Terminal      bool    `json:"terminal"`
	Typed         string  `json:"typed"`
	Locked        bool    `json:"locked"`
	SecureDesktop bool    `json:"secureDesktop"`
	Elevated      bool    `json:"elevated"`
	Blanked       bool    `json:"blanked"`
	Own           bool    `json:"own"`
	Asked         *string `json:"asked"`
}

// A Decision: refuse with its reason, allow by a standing or a chat grant, or ask.
type Decision struct {
	Result string `json:"result"`
	Reason string `json:"reason,omitempty"`
	Via    string `json:"via,omitempty"`
}

const (
	Refuse  = "refuse"
	Allowed = "allow"
	Asks    = "ask"
)

// How long a standing grant may last, from when it was set: 24 hours for the screen, the mouse and keyboard and any
// command; 30 days for commands with prefixes and for files. A prefix whose program can run other programs (warn in
// runs-anything.json: git, make, find …) can become any command, so a grant that names one lasts 24 hours too. A prefix
// that does not name the program itself (Grantable) is no grant at all: a command that matches it is asked about.
const (
	day             = int64(86400e3)
	MaxStanding     = day
	MaxStandingLong = 30 * day
)

// MaxOf is the longest a standing grant of this kind may last, with the prefixes read in this shell's words.
func MaxOf(kind string, g Grant, shell string) int64 {
	if kind == Files {
		return MaxStandingLong
	}
	if kind == Commands && len(g.Prefixes) > 0 && !slices.ContainsFunc(g.Prefixes, func(p string) bool { return !LongPrefix(p, shell) }) {
		return MaxStandingLong
	}
	return MaxStanding
}

func refuse(reason string) Decision { return Decision{Result: Refuse, Reason: reason} }

// planted says whether a command names its program by a name the shell looks up in the PATH and finds a file there that
// commands can change: another command allowed without asking may have put it there (install -D x.sh ../.local/bin/ls),
// and it is not the program the person listed. A prefix that names the file by its folder (./build.sh) names that very
// file; it is never ok, so its grant lasts 24 hours at most, as one for make, whose Makefile commands can change too.
func planted(job Job) bool {
	words := Plain(job.Command, job.Shell)
	return job.Changeable && len(words) > 0 && !hasFolder(words[0], job.Shell)
}

// wroteSince says whether Files wrote here without a question at or after the grant was set: a file it wrote then is
// still there once Files asks again (a Makefile, conftest.py), and can change what the granted command does. The grant
// holds again once the person gives it again, which sets it anew, in the client's own window (a later Set widens).
func wroteSince(g Grant, job Job) bool {
	return job.FilesWrote != 0 && job.FilesWrote >= g.Set
}

func standingHolds(g Grant, kind, shell string, now int64) bool {
	return g.Scope == Allow && g.Until > now && g.Until-g.Set <= MaxOf(kind, g, shell)
}

// Decide decides one job, or one step of a batch, in the order of §2.3 (PROTOCOL.md, Deciding).
func Decide(t Terms, grants []ChatGrant, job Job, step Step, now int64) Decision {
	g := t.Of(job.Kind)
	switch {
	case t.Paused:
		return refuse("paused")
	case t.Cloned:
		return refuse("cloned")
	case g.Scope == Off:
		return refuse("off")
	}
	cmd := t.Of(Commands)
	if step.Terminal && cmd.Scope == Off {
		return refuse("terminal")
	}
	for _, f := range []struct {
		on     bool
		reason string
	}{{step.Locked, "locked"}, {step.SecureDesktop, "secure-desktop"}, {step.Elevated, "elevated"}, {step.Blanked, "blanked"}, {step.Own, "own"}} {
		if f.on {
			return refuse(f.reason)
		}
	}
	if g.Scope == Allow && g.Apps != nil && step.App != nil && !slices.Contains(g.Apps, *step.App) {
		return refuse("not-in-apps")
	}
	if step.Asked != nil && (step.App == nil || *step.App != *step.Asked) {
		return refuse("changed")
	}
	text := job.Command
	if text == "" {
		text = step.Typed
	}
	isFlagged := (job.Kind == Commands || step.Terminal) && len(RisksOf(text, job.Shell)) > 0
	standing := standingHolds(g, job.Kind, job.Shell, now) && len(job.Tainted) == 0 && !isFlagged
	// While Files may write without asking, a file it wrote can change what any granted command does (its Makefile,
	// conftest.py, the script it is given, the program itself when it lies in a chosen folder), whatever the first word
	// names: a grant of some commands would then be one of any command, so it allows nothing without a question. So too
	// once Files wrote without a question after the grant was set: what it wrote is still there when Files asks again. A
	// grant of any command is that already.
	if standing && job.Kind == Commands && len(g.Prefixes) > 0 {
		standing = slices.ContainsFunc(g.Prefixes, func(p string) bool { return Grantable(p, job.Shell) && Matches(p, job.Command, job.Shell) }) && !planted(job) && !job.FilesOpen && !wroteSince(g, job)
	}
	if standing && step.Terminal {
		standing = standingHolds(cmd, Commands, job.Shell, now) && len(cmd.Prefixes) == 0
	}
	if standing {
		return Decision{Result: Allowed, Via: "standing"}
	}
	chat := func(kind string) bool {
		return job.Chat != "" && slices.ContainsFunc(grants, func(c ChatGrant) bool { return c.Chat == job.Chat && c.Kind == kind && c.Until > now })
	}
	if chat(job.Kind) && !isFlagged && (!step.Terminal || chat(Commands)) {
		return Decision{Result: Allowed, Via: "chat"}
	}
	return Decision{Result: Asks}
}
