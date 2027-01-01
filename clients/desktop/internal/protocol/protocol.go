// Package protocol holds the lists every Sleutel client shares (clients/protocol): the device risk list, the programs a
// command prefix may not be on its own, what the client hides in output, the terminals, and where Files never writes.
// They are copies, built in;
// a test checks that they are the shared files, and go generate copies them again.
package protocol

//go:generate sh -c "cp ../../../protocol/risk.json ../../../protocol/runs-anything.json ../../../protocol/redact.json ../../../protocol/terminals.json ../../../protocol/files-deny.json ."

import (
	"embed"
	"encoding/json"
)

//go:embed risk.json runs-anything.json redact.json terminals.json files-deny.json
var Files embed.FS

// Names are the shared files that are built in.
var Names = []string{"risk.json", "runs-anything.json", "redact.json", "terminals.json", "files-deny.json"}

// A Pattern is a regular expression in the dialect RE2, Java and JavaScript read alike, with its flags apart (i, m).
type Pattern struct {
	Re     string   `json:"re"`
	Flags  string   `json:"flags"`
	Shells []string `json:"shells"`
}

// A RiskReason is one reason of the device risk list: the words of the question and the patterns that meet it.
type RiskReason struct {
	ID       string    `json:"id"`
	Text     string    `json:"text"`
	Patterns []Pattern `json:"patterns"`
}

type RiskList struct {
	Reasons []RiskReason `json:"reasons"`
}

// RunsAnythingList: programs that run whatever they are given (refuse, per shell family, and by the patterns their
// names match: RefusePatterns), how the words after each are read to find what it runs (wrappers), programs that run
// others through their options or files (warn, with the Terms page's text, and Aliases: other names of them), the
// programs a grant may name for 30 days (Alone, per shell family: they start no other program and write nothing but
// their output), the texts and the examples of the refusal.
type RunsAnythingList struct {
	Refuse         map[string][]string `json:"refuse"`
	RefusePatterns map[string][]string `json:"refusePatterns"`
	Wrappers       map[string]Wrapper  `json:"wrappers"`
	Warn           map[string]string   `json:"warn"`
	Aliases        map[string]string   `json:"aliases"`
	Alone          map[string][]string `json:"alone"`
	Texts          map[string]string   `json:"texts"`
	Examples       map[string]string   `json:"examples"`
}

// A Wrapper says where what a program of the refuse list runs stands among its words (PROTOCOL.md, Prefixes): after its
// options (Values take the next word too, Flags do not, after one of Runs comes what it runs) and Operands more words.
// A program that Permutes takes options anywhere, so only a word after one of Runs is what it runs; one with
// Subcommands counts only a program of runs-anything.json's lists there. Where the program stands, a word that holds =
// is the program, but one that Assigns (env, sudo) sets a variable with it, and one that Evaluates (eval, watch) gives
// what follows to a shell, which sets a variable with a word as NAME=value. A program with Clusters reads a word of
// short options run together (-oL) letter by letter, "getopt" or "shell" (PROTOCOL.md, Prefixes); one with Numbers
// reads -10 as an option without a value (nice).
type Wrapper struct {
	Subcommands bool     `json:"subcommands"`
	Permutes    bool     `json:"permutes"`
	Assigns     bool     `json:"assigns"`
	Evaluates   bool     `json:"evaluates"`
	Clusters    string   `json:"clusters"`
	Numbers     bool     `json:"numbers"`
	Operands    int      `json:"operands"`
	Runs        []string `json:"runs"`
	Values      []string `json:"values"`
	Flags       []string `json:"flags"`
}

type RedactPattern struct {
	What  string `json:"what"`
	Re    string `json:"re"`
	Flags string `json:"flags"`
	Keep  int    `json:"keep"`
}

type RedactList struct {
	Marker   string          `json:"marker"`
	Patterns []RedactPattern `json:"patterns"`
}

// A Terminal is a program that runs what is typed into it, by what the platform calls its window (WM_CLASS on X11).
type Terminal struct {
	Match string `json:"match"`
	Name  string `json:"name"`
	// Dialog: only the program's dialogs (Windows' window class #32770) count, as Task Manager's Create new task.
	Dialog bool `json:"dialog"`
	// Typing: only typing and keys there count, not a click, as File Explorer, whose address bar runs what is typed.
	Typing bool `json:"typing"`
}

func read(name string, into any) {
	b, err := Files.ReadFile(name)
	if err == nil {
		err = json.Unmarshal(b, into)
	}
	if err != nil {
		panic("the built-in " + name + " cannot be read: " + err.Error())
	}
}

func Risk() (l RiskList)                 { read("risk.json", &l); return }
func RunsAnything() (l RunsAnythingList) { read("runs-anything.json", &l); return }
func Redact() (l RedactList)             { read("redact.json", &l); return }

// Terminals per OS: linux, windows, macos, android.
func Terminals() map[string][]Terminal {
	raw := map[string]json.RawMessage{}
	read("terminals.json", &raw)
	out := map[string][]Terminal{}
	for os, v := range raw {
		var list []Terminal
		if json.Unmarshal(v, &list) == nil {
			out[os] = list
		}
	}
	return out
}

// A DenyRule is one rule of files-deny.json: where Files never writes, by a part's start, its name, its ending or its
// place under the home folder, on the OSes it names, and why, in the words the device gives with its refusal.
type DenyRule struct {
	ID     string   `json:"id"`
	OS     []string `json:"os"`
	Kind   string   `json:"kind"`  // start, name, ext or place
	Parts  string   `json:"parts"` // any or last
	Starts []string `json:"starts"`
	Names  []string `json:"names"`
	Exts   []string `json:"exts"`
	Places []string `json:"places"`
	Except []string `json:"except"`
	By     string   `json:"by"`
	Why    string   `json:"why"`
}

// A DenyList is files-deny.json: the letters a disk folds to a plain one, and the rules in their order.
type DenyList struct {
	Fold struct {
		More map[string]string `json:"more"`
	} `json:"fold"`
	Rules []DenyRule `json:"rules"`
}

func FilesDeny() (l DenyList) { read("files-deny.json", &l); return }
