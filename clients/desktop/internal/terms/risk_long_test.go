package terms

import (
	"regexp"
	"strings"
	"testing"
	"time"

	"sleutel/client/internal/protocol"
)

// The page reads the same risk list with JavaScript's backtracking engine (web/app/paired/risk.js), so the patterns
// bound every run that could hold a start of the pattern (risk.json's about); test/unit/device-risk.test.js times the
// page on these commands. Here: every pattern compiles with the flags this client gives it, the bounded forms included,
// and the client reads the commands that were slow on the page in a time that grows with their length, not its square.
func TestTheRiskPatternsCompileAndReadALongCommandInLinearTime(t *testing.T) {
	for _, r := range protocol.Risk().Reasons {
		for i, p := range r.Patterns {
			re := p.Re
			if p.Flags != "" {
				re = "(?" + p.Flags + ")" + re
			}
			if _, err := regexp.Compile(re); err != nil {
				t.Errorf("%s, pattern %d: %v", r.ID, i, err)
			}
		}
	}
	// The startup patterns of a Mac on a start inside a value or a run of command words, and a pattern of each other
	// kind on a run two of its parts share or on many starts that each read the rest of the line.
	for _, c := range []struct{ name, head, unit, end string }{
		{"a=( after (", "(", " a=(", ""}, {"a=` after `", "`", " a=`", ""}, {"nice -( after (", "(", " nice -(", ""},
		{"find -exec nice", "", " -exec nice", ""}, {"osascript -s osascript", "osascript", " -s osascript", " -"},
		{"a=( in one word", "(", "a=(", ""}, {"a=( values of 66", "(", " " + strings.Repeat("a=(", 22), ""},
		{"backticks before nohup", "FO", "`", "\n"}, {"rm -r options", "rm", " -r", " x"},
		{"env a===", "| env a", "=", " x"}, {"git push and tabs", "git push ", "\t", "_"}, {"dd", "", " dd", ""},
		{"curl -", "", " curl -", "|"}, {"ii in a word", "", "/ii", ""},
	} {
		read := func(n int) time.Duration {
			command := c.head + strings.Repeat(c.unit, (n-len(c.head)-len(c.end))/len(c.unit)) + c.end
			best := time.Hour
			for k := 0; k < 2; k++ {
				t0 := time.Now()
				for _, rule := range riskRules {
					for _, p := range rule.patterns {
						p.re.MatchString(command)
					}
				}
				best = min(best, time.Since(t0))
			}
			return best
		}
		// Four times as long: about four times the time when linear, sixteen when it grows with the square.
		short, long := read(4000), read(16000)
		if long > 10*short {
			t.Errorf("%s: %v for 4,000 characters, %v for 16,000", c.name, short, long)
		}
	}
}
