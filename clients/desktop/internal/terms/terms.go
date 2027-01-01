// Package terms holds what the person allows on this computer and decides every job and step by it: the terms per kind,
// the chat grants, decide() of DESIGN device-control §2.3 with the strict prefix reader and the device risk list, the
// batch rules, and which changes widen the terms (only the client's own window may make those, §2.8). Pure: no files,
// no windows, no clock of its own. The cases every client shares are clients/protocol/vectors/decide.json and batch.json.
package terms

import "slices"

// The kinds, from the widest to the narrowest (§2.2).
const (
	Commands = "commands"
	Input    = "input"
	Files    = "files"
	Screen   = "screen"
)

var Kinds = []string{Commands, Input, Files, Screen}

// The scopes of a kind.
const (
	Off   = "off"
	Ask   = "ask"
	Allow = "allow"
)

// A Grant is the term of one kind. For Allow (a standing grant): when it was set and until when it holds, in ms; for
// commands the prefixes a command must start with (none: any command), for the screen and input the apps (none: any).
type Grant struct {
	Scope    string   `json:"scope"`
	Set      int64    `json:"set,omitempty"`
	Until    int64    `json:"until,omitempty"`
	Prefixes []string `json:"prefixes,omitempty"`
	Apps     []string `json:"apps,omitempty"`
}

// Terms: one grant per kind, and whether the client is paused or was told that its key answers twice.
type Terms struct {
	Commands Grant `json:"commands"`
	Input    Grant `json:"input"`
	Files    Grant `json:"files"`
	Screen   Grant `json:"screen"`
	Paused   bool  `json:"paused,omitempty"`
	Cloned   bool  `json:"cloned,omitempty"`
}

// Of gives the grant of a kind; Off for a kind it does not know.
func (t Terms) Of(kind string) Grant {
	var g Grant
	switch kind {
	case Commands:
		g = t.Commands
	case Input:
		g = t.Input
	case Files:
		g = t.Files
	case Screen:
		g = t.Screen
	}
	if g.Scope == "" {
		g.Scope = Off
	}
	return g
}

// Set puts the grant of a kind.
func (t *Terms) Set(kind string, g Grant) {
	switch kind {
	case Commands:
		t.Commands = g
	case Input:
		t.Input = g
	case Files:
		t.Files = g
	case Screen:
		t.Screen = g
	}
}

// Settings are the rest of the Terms page, kept with the terms because making most of them wider widens what Sleutel
// may do, and that only the client's own window may do (§2.8).
type Settings struct {
	QuestionSeconds int      `json:"questionSeconds"`         // a question nobody answers is a No after this (30 to 300)
	ChatMinutes     int      `json:"chatMinutes"`             // Allow this chat for 5, 15 or 60 minutes
	HideSecrets     bool     `json:"hideSecrets"`             // Hide what looks like private keys and tokens in command output
	Blanked         []string `json:"blanked,omitempty"`       // the private screen's apps
	Workdir         string   `json:"workdir,omitempty"`       // where commands start; empty: ~/Sleutel
	Shell           string   `json:"shell,omitempty"`         // the shell of commands; empty: the person's own
	StopKey         string   `json:"stopKey,omitempty"`       // empty: Ctrl+Alt+Shift+Esc
	StartAtSignIn   bool     `json:"startAtSignIn"`           // the XDG autostart file
	StayConnected   bool     `json:"stayConnected"`           // poll the server
	LeaveTypedOut   bool     `json:"leaveTypedOut,omitempty"` // Leave typed text out of this log
	LogDays         int      `json:"logDays"`                 // how long the local log is kept (1 to 365)
	Folders         []Folder `json:"folders,omitempty"`       // the folders of Files, as the person chose them here
}

// A Folder is one the person chose for Files on this computer: the name the client gave it (which the device reports and
// the AI names it by) and its real path, which never leaves the computer.
type Folder struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// File is what the client keeps of the terms: the terms and the settings.
type File struct {
	Terms    Terms    `json:"terms"`
	Settings Settings `json:"settings"`
}

// Defaults are the terms of a new pairing: everything Off (§1.3), and the settings of §1.9.
func Defaults() File {
	off := Grant{Scope: Off}
	return File{
		Terms:    Terms{Commands: off, Input: off, Files: off, Screen: off},
		Settings: Settings{QuestionSeconds: 60, ChatMinutes: 15, HideSecrets: true, StartAtSignIn: true, StayConnected: true, LogDays: 30},
	}
}

// Off is every kind Off and paused: what a change the client did not make leaves (§2.8).
func (f File) Off() File {
	n := f.Clone()
	for _, k := range Kinds {
		n.Terms.Set(k, Grant{Scope: Off})
	}
	n.Terms.Paused = true
	return n
}

func (g Grant) clone() Grant {
	g.Prefixes = slices.Clone(g.Prefixes)
	g.Apps = slices.Clone(g.Apps)
	return g
}

// Clone copies the terms, lists included.
func (f File) Clone() File {
	n := f
	for _, k := range Kinds {
		n.Terms.Set(k, f.Terms.Of(k).clone())
	}
	n.Settings.Blanked = slices.Clone(f.Settings.Blanked)
	n.Settings.Folders = slices.Clone(f.Settings.Folders)
	return n
}
