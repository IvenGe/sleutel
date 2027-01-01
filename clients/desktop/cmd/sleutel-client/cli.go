//go:build linux || windows || darwin

package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"sleutel/client/internal/logbook"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
)

const termsUsage = `To narrow the terms here: sleutel-client terms <commands|input|files|screen> <off|ask>, terms <kind> until <HH:MM|now>,
terms commands remove <prefix>, terms files remove <folder>, terms question <seconds>, terms chat <minutes>, terms hide on.
Widen the terms in the client's window.`

var kindWords = map[string]string{"commands": terms.Commands, "input": terms.Input, "mouse": terms.Input, "files": terms.Files, "screen": terms.Screen}

// termsChange reads the arguments of sleutel-client terms as a change of the terms. Whether it widens is decided by
// the agent, which refuses every widening from the command line.
func termsChange(cur terms.File, args []string, now int64) (terms.File, error) {
	next := cur.Clone()
	bad := errors.New(termsUsage)
	if len(args) < 2 {
		return next, bad
	}
	if kind, ok := kindWords[args[0]]; ok {
		g := next.Terms.Of(kind)
		switch args[1] {
		case "off":
			g = terms.Grant{Scope: terms.Off}
		case "ask":
			g = terms.Grant{Scope: terms.Ask}
		case "until":
			if len(args) != 3 {
				return next, bad
			}
			until, err := clock(args[2], now)
			if err != nil {
				return next, err
			}
			g.Until = until
		case "remove":
			p := strings.Join(args[2:], " ")
			if kind == terms.Files && p != "" {
				// A folder goes by the name the client gave it, as the terms and the page name it, never by its path.
				n := len(next.Settings.Folders)
				next.Settings.Folders = slices.DeleteFunc(next.Settings.Folders, func(f terms.Folder) bool { return f.Name == p })
				if len(next.Settings.Folders) == n {
					return next, errors.New("“" + p + "” is not a folder of Files here.")
				}
				return next, nil
			}
			if kind != terms.Commands || !slices.Contains(g.Prefixes, p) {
				return next, errors.New("“" + p + "” is not a prefix of Run commands here.")
			}
			g.Prefixes = slices.DeleteFunc(slices.Clone(g.Prefixes), func(x string) bool { return x == p })
			if len(g.Prefixes) == 0 {
				g = terms.Grant{Scope: terms.Ask} // no prefix left would mean any command: that is wider, so it asks instead
			}
		default:
			return next, bad
		}
		next.Terms.Set(kind, g)
		return next, nil
	}
	n, err := strconv.Atoi(args[1])
	switch {
	case args[0] == "question" && err == nil:
		next.Settings.QuestionSeconds = n
	case args[0] == "chat" && err == nil:
		next.Settings.ChatMinutes = n
	case args[0] == "hide" && (args[1] == "on" || args[1] == "off"):
		next.Settings.HideSecrets = args[1] == "on"
	default:
		return next, bad
	}
	return next, nil
}

// clock reads HH:MM (today, on this computer's clock) or now.
func clock(s string, now int64) (int64, error) {
	if s == "now" {
		return now, nil
	}
	t, err := time.ParseInLocation("15:04", s, terms.Zone)
	if err != nil {
		return 0, errors.New("Give the end as HH:MM, as 17:30, or as now.")
	}
	n := time.UnixMilli(now).In(terms.Zone)
	return time.Date(n.Year(), n.Month(), n.Day(), t.Hour(), t.Minute(), 0, 0, terms.Zone).UnixMilli(), nil
}

func (c *core) termsChange(ctx context.Context, args []string) (string, error) {
	next, err := termsChange(c.a.State().Terms, args, time.Now().UnixMilli())
	if err != nil {
		return "", err
	}
	if err := c.a.ChangeTerms(ctx, next, terms.CommandLine); err != nil {
		return "", err
	}
	return c.termsText(), nil
}

// termsText shows the terms as the command line does.
func (c *core) termsText() string {
	st := c.a.State()
	now := time.Now().UnixMilli()
	var b strings.Builder
	b.WriteString("What Sleutel may do on this computer\n")
	for _, k := range terms.Kinds {
		fmt.Fprintf(&b, "%-29s%s\n", terms.KindName(k), terms.ScopeText(k, st.Terms.Terms.Of(k), now))
	}
	s := st.Terms.Settings
	fmt.Fprintf(&b, "When nobody answers a question within %d seconds, the answer is No.\n“Allow this chat” lasts %d minutes.\n", s.QuestionSeconds, s.ChatMinutes)
	fmt.Fprintf(&b, "Hide what looks like private keys and tokens in command output: %s\n", map[bool]string{true: "on", false: "off"}[s.HideSecrets])
	if len(s.Folders) == 0 {
		b.WriteString("Folders of Files: none. Add one in the client's window.\n")
	}
	for _, f := range s.Folders {
		fmt.Fprintf(&b, "Folder of Files: “%s” (%s)\n", f.Name, f.Path)
	}
	if st.Terms.Terms.Paused {
		b.WriteString("Sleutel is paused on this computer.\n")
	}
	if st.Pairing != nil {
		fmt.Fprintf(&b, "Paired with %s as “%s”.\n", strings.TrimPrefix(strings.TrimPrefix(st.Pairing.Origin, "https://"), "http://"), st.Pairing.Name)
	} else {
		b.WriteString("Not paired.\n")
	}
	if t := store.KeyringText(c.st.Keyring); t != "" {
		b.WriteString(t + "\n")
	}
	b.WriteString("A command that Sleutel runs can do anything you can, also change these terms and leave programs running after it ends.\n")
	b.WriteString(termsUsage)
	return b.String()
}

func termsCommand(args []string) error {
	if len(args) == 0 {
		return either(request{Do: "terms-show"}, func(c *core) (string, error) { return c.termsText(), nil })
	}
	return either(request{Do: "terms", Args: args}, func(c *core) (string, error) { return c.termsChange(context.Background(), args) })
}

func logCommand(args []string) error {
	if len(args) > 0 {
		return errors.New("Clear the log in the client's window: it is your record of what Sleutel did here.")
	}
	p := store.Default()
	b := &logbook.Book{Path: p.Log()}
	es, err := b.Read()
	if err != nil {
		return err
	}
	if len(es) == 0 {
		fmt.Println("Sleutel did nothing here yet.")
	}
	now := time.Now()
	for _, e := range es {
		fmt.Println(logbook.Line(e, now, time.Local))
	}
	return nil
}
