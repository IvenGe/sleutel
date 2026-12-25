// Package redact hides what looks like private keys and tokens in the output of a command before it leaves the device
// (DESIGN device-control §5.4), when Hide what looks like private keys and tokens is on. The patterns are
// clients/protocol/redact.json, which every client shares. A help, not a guarantee: the Terms page says so.
package redact

import (
	"regexp"
	"strings"

	"sleutel/client/internal/protocol"
)

type rule struct {
	re     *regexp.Regexp
	marker string
	keep   int
}

var rules = func() []rule {
	l := protocol.Redact()
	var out []rule
	for _, p := range l.Patterns {
		re := p.Re
		if p.Flags != "" {
			re = "(?" + p.Flags + ")" + re
		}
		out = append(out, rule{re: regexp.MustCompile(re), marker: strings.ReplaceAll(l.Marker, "{what}", p.What), keep: p.Keep})
	}
	return out
}()

// Hide replaces, pattern by pattern in the list's order, every match with its marker (after the text of the group
// keep names, so the name of a KEY=value line stays), and counts the replacements.
func Hide(text string) (string, int) {
	hidden := 0
	for _, r := range rules {
		matches := r.re.FindAllStringSubmatchIndex(text, -1)
		if len(matches) == 0 {
			continue
		}
		var b strings.Builder
		last := 0
		for _, m := range matches {
			b.WriteString(text[last:m[0]])
			if r.keep > 0 && 2*r.keep+1 < len(m) && m[2*r.keep] >= 0 {
				b.WriteString(text[m[2*r.keep]:m[2*r.keep+1]])
			}
			b.WriteString(r.marker)
			last = m[1]
			hidden++
		}
		b.WriteString(text[last:])
		text = b.String()
	}
	return text, hidden
}

var (
	keyEnd   = regexp.MustCompile(`-----END [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----|Private-MAC:[ ]*[0-9a-fA-F]+`)
	keyBegin = regexp.MustCompile(`-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----|PuTTY-User-Key-File-[0-9]+:`)
	keyWhat  = strings.ReplaceAll(protocol.Redact().Marker, "{what}", "private key")
)

// HideTail hides as Hide does in the end of an output whose start was cut off: a private key whose beginning was cut
// off with it (the end of a key with no beginning before it) is hidden from the start of the text through the line
// that ends it.
func HideTail(text string) (string, int) {
	n := 0
	if e := keyEnd.FindStringIndex(text); e != nil {
		if b := keyBegin.FindStringIndex(text); b == nil || b[0] > e[0] {
			text, n = keyWhat+text[e[1]:], 1
		}
	}
	t, m := Hide(text)
	return t, n + m
}
