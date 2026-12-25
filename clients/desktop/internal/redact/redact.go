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
