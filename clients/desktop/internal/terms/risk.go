package terms

import (
	"regexp"
	"slices"
	"strings"

	"sleutel/client/internal/protocol"
)

// A Risk is one reason of the device risk list that a command meets.
type Risk struct {
	ID   string
	Text string
}

type riskRule struct {
	Risk
	patterns []struct {
		re     *regexp.Regexp
		shells []string
	}
}

var riskRules = compileRisks(protocol.Risk())

func flagged(re, flags string) *regexp.Regexp {
	if flags != "" {
		re = "(?" + flags + ")" + re
	}
	return regexp.MustCompile(re)
}

func compileRisks(l protocol.RiskList) []riskRule {
	var out []riskRule
	for _, r := range l.Reasons {
		rule := riskRule{Risk: Risk{ID: r.ID, Text: r.Text}}
		for _, p := range r.Patterns {
			rule.patterns = append(rule.patterns, struct {
				re     *regexp.Regexp
				shells []string
			}{flagged(p.Re, p.Flags), p.Shells})
		}
		out = append(out, rule)
	}
	return out
}

// The shells a command can start, each with the family of its patterns (risk.json's shells). Of cmd's switches before
// /c it reads eight at most, as the list's patterns read at most eight options in a row (and as the page reads them).
var shellCalls = []struct {
	re  *regexp.Regexp
	fam string
}{
	{regexp.MustCompile(`(?i)(^|[^A-Za-z0-9_.-])((ba|z|da|k|mk|fi|c|tc|a)?sh|wsl)(\.exe)?\s`), "posix"},
	{regexp.MustCompile(`(?i)(^|[^A-Za-z0-9_.-])(powershell|pwsh)(\.exe)?\s`), "powershell"},
	{regexp.MustCompile(`(?i)(^|[^A-Za-z0-9_.-])cmd(\.exe)?\s+(/\S+\s+){0,8}/[ckr]\b`), "cmd"},
}

// riskText is the text the patterns read (risk.json's about): a carriage return, a vertical tab and every Unicode space
// but the plain one become a plain space, the long s an s and the Kelvin sign a k. RE2's \s is only [\t\n\f\r ] where
// JavaScript's is every Unicode space, and RE2's (?i) folds those two letters into s and k where JavaScript's does not:
// so the client and the page (web/app/paired/risk.js riskText) ask about the same commands.
func riskText(command string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r == '\v' || r == '\r' || r == 0x85 || r == 0xa0 || r == 0x1680 || (r >= 0x2000 && r <= 0x200a) ||
			r == 0x2028 || r == 0x2029 || r == 0x202f || r == 0x205f || r == 0x3000 || r == 0xfeff:
			return ' '
		case r == 0x17f:
			return 's'
		case r == 0x212a:
			return 'k'
		}
		return r
	}, command)
}

// RisksOf gives the reasons of the device risk list (risk.json) that a command meets, in the list's order. It counts
// whatever the device's network: the risk list only adds questions.
func RisksOf(command, shell string) []Risk {
	command = riskText(command)
	// A command can start another shell (bash -c, wsl, pwsh -c, powershell -Command, cmd /c): what it hands that shell is
	// read with that shell's patterns too, as the page reads it (web/app/paired/risk.js), or Before risky commands would
	// not ask about bash -c "rm -rf ~" in PowerShell.
	fams := []string{family(shell)}
	for _, c := range shellCalls {
		if c.re.MatchString(command) && !slices.Contains(fams, c.fam) {
			fams = append(fams, c.fam)
		}
	}
	var out []Risk
	for _, r := range riskRules {
		for _, p := range r.patterns {
			if (len(p.shells) == 0 || slices.ContainsFunc(p.shells, func(s string) bool { return slices.Contains(fams, s) })) && p.re.MatchString(command) {
				out = append(out, r.Risk)
				break
			}
		}
	}
	return out
}

// RiskLine is the line of the question when the risk list flagged a command (§1.6).
func RiskLine(risks []Risk) string {
	if len(risks) == 0 {
		return ""
	}
	var texts []string
	for _, r := range risks {
		texts = append(texts, r.Text)
	}
	return "Sleutel asks although you allowed commands, because this command " + joinAnd(texts) + "."
}

func joinAnd(xs []string) string {
	switch len(xs) {
	case 0:
		return ""
	case 1:
		return xs[0]
	}
	return strings.Join(xs[:len(xs)-1], ", ") + " and " + xs[len(xs)-1]
}
