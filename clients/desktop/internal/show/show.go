// Package show writes a command or typed text as the client's question shows it (DESIGN device-control §1.6): plain
// text, never markup, with every character that is hard to see as a visible mark, long runs of empty lines counted,
// long runs of spaces and tabs in a line counted, the size of the text as it came, and the warnings in amber. The cases are clients/protocol/vectors/show.json.
package show

import (
	"fmt"
	"strings"
	"unicode"
)

// Shown is what the question shows: the text, its lines and characters (code points, as it came) and the warnings.
type Shown struct {
	Text     string
	Lines    int
	Chars    int
	Warnings []string
}

var assigned = []*unicode.RangeTable{unicode.L, unicode.M, unicode.N, unicode.P, unicode.S, unicode.Z, unicode.Cc, unicode.Cf, unicode.Co, unicode.Cs}

// hard says whether a character is hard to see: controls but newline and tab, format characters, private use,
// unassigned, surrogates, line and paragraph separators, every space but the plain one, variation selectors, the
// combining grapheme joiner, the Hangul fillers and the Mongolian free variation selectors.
func hard(r rune) bool {
	switch {
	case r == '\n' || r == '\t' || r == ' ':
		return false
	case unicode.In(r, unicode.Cc, unicode.Cf, unicode.Co, unicode.Cs, unicode.Zl, unicode.Zp, unicode.Zs):
		return true
	case !unicode.In(r, assigned...):
		return true
	case r == 0x034f, r == 0x115f, r == 0x1160, r >= 0x180b && r <= 0x180f, r == 0x3164, r >= 0xfe00 && r <= 0xfe0f, r == 0xffa0, r >= 0xe0100 && r <= 0xe01ef:
		return true
	}
	return false
}

func mark(r rune) string { return fmt.Sprintf("⟦U+%04X⟧", r) }

func plural(n int, one, many string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, one)
	}
	return fmt.Sprintf("%d %s", n, many)
}

func blank(line string) bool { return strings.Trim(line, " \t") == "" }

// RunMax is the longest run of spaces and tabs in a line that is shown as it is.
const RunMax = 8

// runs writes every run of more than RunMax spaces or tabs in a line as a mark of its length (⟦3000 spaces⟧, ⟦800
// tabs⟧, ⟦20 spaces and tabs⟧): such a run pushes what follows it out of sight, off to the right or rows down where
// the box wraps. It says whether it wrote one.
func runs(line string) (string, bool) {
	var b strings.Builder
	found := false
	for i := 0; i < len(line); {
		if line[i] != ' ' && line[i] != '\t' {
			b.WriteByte(line[i])
			i++
			continue
		}
		j, spaces := i, 0
		for j < len(line) && (line[j] == ' ' || line[j] == '\t') {
			if line[j] == ' ' {
				spaces++
			}
			j++
		}
		switch n := j - i; {
		case n <= RunMax:
			b.WriteString(line[i:j])
		case spaces == n:
			b.WriteString(fmt.Sprintf("⟦%d spaces⟧", n))
		case spaces == 0:
			b.WriteString(fmt.Sprintf("⟦%d tabs⟧", n))
		default:
			b.WriteString(fmt.Sprintf("⟦%d spaces and tabs⟧", n))
		}
		found = found || j-i > RunMax
		i = j
	}
	return b.String(), found
}

var scripts = []struct {
	name  string
	table *unicode.RangeTable
}{{"Latin", unicode.Latin}, {"Cyrillic", unicode.Cyrillic}, {"Greek", unicode.Greek}, {"Armenian", unicode.Armenian}, {"Georgian", unicode.Georgian},
	{"Cherokee", unicode.Cherokee}, {"Hebrew", unicode.Hebrew}, {"Arabic", unicode.Arabic}, {"Han", unicode.Han}, {"Hiragana", unicode.Hiragana},
	{"Katakana", unicode.Katakana}, {"Hangul", unicode.Hangul}, {"Thai", unicode.Thai}, {"Devanagari", unicode.Devanagari}}

// Show writes text as the question shows it.
func Show(text string) Shown {
	if text == "" {
		return Shown{Warnings: []string{}}
	}
	runes := []rune(text)
	var b strings.Builder
	hardCount := 0
	for _, r := range runes {
		if hard(r) {
			hardCount++
			b.WriteString(mark(r))
		} else {
			b.WriteRune(r)
		}
	}
	lines := strings.Split(b.String(), "\n")
	if len(lines) > 1 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1] // a final line break is no empty line
	}
	long := false
	for i, l := range lines {
		var found bool
		lines[i], found = runs(l)
		long = long || found
	}
	var out []string
	blanks := 0
	for i := 0; i < len(lines); i++ {
		if !blank(lines[i]) {
			out = append(out, lines[i])
			continue
		}
		j := i
		for j < len(lines) && blank(lines[j]) {
			j++
		}
		if n := j - i; i == 0 || j == len(lines) || n > 2 {
			out = append(out, "⟦"+plural(n, "empty line", "empty lines")+"⟧")
			blanks++
		} else {
			out = append(out, lines[i:j]...)
		}
		i = j - 1
	}
	warnings := []string{}
	if hardCount == 1 {
		warnings = append(warnings, "This text holds 1 character that is hard to see; it is shown as ⟦U+…⟧.")
	} else if hardCount > 1 {
		warnings = append(warnings, fmt.Sprintf("This text holds %d characters that are hard to see; they are shown as ⟦U+…⟧.", hardCount))
	}
	if blanks > 0 {
		warnings = append(warnings, "This text has empty lines at its start or end, or many in a row; they are shown as ⟦… empty lines⟧.")
	}
	if long {
		warnings = append(warnings, "This text has long runs of spaces or tabs; they are shown as ⟦… spaces⟧ or ⟦… tabs⟧.")
	}
	// A word: letters and their marks, none of them hard to see (those are marked already, and split words).
	seen := map[string]bool{}
	for _, word := range words(runes) {
		var mixed []string
		for _, s := range scripts {
			if strings.ContainsFunc(word, func(r rune) bool { return unicode.Is(s.table, r) }) {
				mixed = append(mixed, s.name)
			}
		}
		if len(mixed) > 1 && !seen[word] && len(seen) < 3 {
			seen[word] = true
			warnings = append(warnings, fmt.Sprintf("The word “%s” mixes %s and %s letters.", word, strings.Join(mixed[:len(mixed)-1], ", "), mixed[len(mixed)-1]))
		}
	}
	return Shown{Text: strings.Join(out, "\n"), Lines: len(lines), Chars: len(runes), Warnings: warnings}
}

func words(runes []rune) []string {
	var out []string
	var cur []rune
	for _, r := range runes {
		if !hard(r) && (unicode.IsLetter(r) || unicode.IsMark(r)) {
			cur = append(cur, r)
			continue
		}
		if len(cur) > 0 {
			out = append(out, string(cur))
			cur = nil
		}
	}
	if len(cur) > 0 {
		out = append(out, string(cur))
	}
	return out
}

// Size is the line under the box: "1 line, 86 characters".
func (s Shown) Size() string {
	return plural(s.Lines, "line", "lines") + ", " + plural(s.Chars, "character", "characters")
}
