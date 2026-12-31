// The Windows client's command decisions as pure functions (DESIGN device-control §6.3), so that they are tested on
// every system: which shell runs a command and with which command line, what a command's job object allows, what its
// environment holds, which of its programs count as left running, and which file a command's first word runs.
// run_windows.go and program_windows.go put them to work.
package shell

import (
	"slices"
	"strings"
)

// UTF8Prefix goes in front of every PowerShell command, so that what it prints reaches the client as UTF-8 (the
// console's own code page would turn every other character into a question mark).
const UTF8Prefix = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"

// winBase is the last part of a Windows path, after \ or /, in lower case and without .exe.
func winBase(path string) string {
	b := path[strings.LastIndexAny(path, `\/`)+1:]
	return strings.TrimSuffix(strings.ToLower(b), ".exe")
}

// winAbs says whether a Windows path is whole: a drive and a backslash, or a share.
func winAbs(p string) bool {
	if strings.HasPrefix(p, `\\`) {
		return len(p) > 2
	}
	return len(p) >= 3 && p[1] == ':' && (p[2] == '\\' || p[2] == '/') && (p[0]|0x20 >= 'a' && p[0]|0x20 <= 'z')
}

// WindowsShellPath is the shell a command runs in, by the setting Commands run in: PowerShell by default, or pwsh, or
// cmd, each in its own place under the system's folders, or one of those three at a whole path the person chose. A
// name without a whole path is never looked up: CreateProcess would look in the working folder first, where another
// command can put a program of that name.
func WindowsShellPath(setting string, env func(string) string) string {
	root := env("SystemRoot")
	if !winAbs(root) {
		root = env("windir")
	}
	if !winAbs(root) {
		root = `C:\Windows`
	}
	root = strings.TrimRight(root, `\`)
	powershell := root + `\System32\WindowsPowerShell\v1.0\powershell.exe`
	switch s := strings.TrimSpace(setting); {
	case s == "" || strings.EqualFold(s, "powershell") || strings.EqualFold(s, "powershell.exe"):
		return powershell
	case strings.EqualFold(s, "pwsh") || strings.EqualFold(s, "pwsh.exe"):
		pf := env("ProgramFiles")
		if !winAbs(pf) {
			pf = `C:\Program Files`
		}
		return strings.TrimRight(pf, `\`) + `\PowerShell\7\pwsh.exe`
	case strings.EqualFold(s, "cmd") || strings.EqualFold(s, "cmd.exe"):
		return root + `\System32\cmd.exe`
	case winAbs(s) && slices.Contains([]string{"powershell", "pwsh", "cmd"}, winBase(s)):
		return s
	}
	return powershell
}

// WindowsFamily is a Windows shell as the shared rules name it: cmd, or powershell for Windows PowerShell and pwsh.
func WindowsFamily(path string) string {
	if winBase(path) == "cmd" {
		return "cmd"
	}
	return "powershell"
}

// DisplayName is a shell's family as the client's question names it (§1.6: "PowerShell, in C:\Users\you\Sleutel:").
func DisplayName(family string) string {
	if family == "powershell" {
		return "PowerShell"
	}
	return family
}

// escapeArg quotes an argument as the C runtime and CommandLineToArgvW read it back (the rule of syscall.EscapeArg,
// written here so that it is tested on every system): in quotes when it is empty or holds a space, a tab or a quote;
// a quote and the backslashes before it, and the backslashes before the closing quote, doubled.
func escapeArg(s string) string {
	if s == "" {
		return `""`
	}
	if !strings.ContainsAny(s, " \t\n\v\"") {
		return s
	}
	var b strings.Builder
	b.WriteByte('"')
	slashes := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '\\':
			slashes++
		case '"':
			b.WriteString(strings.Repeat(`\`, slashes+1))
			slashes = 0
		default:
			slashes = 0
		}
		b.WriteByte(c)
	}
	b.WriteString(strings.Repeat(`\`, slashes))
	b.WriteByte('"')
	return b.String()
}

// WindowsCommandLine is the whole command line a command runs with (§6.3). PowerShell and pwsh run it with
// -NoLogo -NoProfile -NonInteractive -Command, with UTF8Prefix in front: no profile, so that a file another command
// wrote is not read by the commands after it, and never with -ExecutionPolicy Bypass, so that the person's policy
// holds. cmd runs it with /d /s /c and the command in quotes: /d leaves out the AutoRun commands of the registry (the
// profile of cmd), and /s makes cmd take away only the first and the last quote and run the rest as it is written.
func WindowsCommandLine(shellPath, command string) string {
	exe := `"` + shellPath + `"`
	if WindowsFamily(shellPath) == "cmd" {
		return exe + ` /d /s /c "` + command + `"`
	}
	return exe + " -NoLogo -NoProfile -NonInteractive -Command " + escapeArg(UTF8Prefix+command)
}

// The limits of a job object (JOB_OBJECT_LIMIT_* in winnt.h).
const (
	jobDieOnUnhandledException = 0x0400
	jobBreakawayOK             = 0x0800
	jobSilentBreakawayOK       = 0x1000
	jobKillOnJobClose          = 0x2000
)

// jobLimitFlags are the limits of a command's job object: closing the job ends every program in it, and no program
// may leave it (no breakaway, silent or asked for), so that every program a command starts stays in the job. A program
// that crashes ends instead of waiting for an error dialog nobody sees.
func jobLimitFlags() uint32 { return jobKillOnJobClose | jobDieOnUnhandledException }

// leftOf counts the programs left running of a job, by their image names: a console host (conhost.exe) is no program
// of the command's own, it only hosts the console of one, and lives as long as that program does.
func leftOf(images []string) int {
	n := 0
	for _, im := range images {
		if winBase(im) != "conhost" {
			n++
		}
	}
	return n
}

// windowsEnvironment is what a command runs with on Windows: the client's own environment (names in any case, as
// Windows reads them) with SLEUTEL=1, NO_COLOR=1 and TERM=dumb instead of what it held of these.
func windowsEnvironment(env []string) []string {
	var out []string
	for _, kv := range env {
		k, _, _ := strings.Cut(kv, "=")
		if k != "" && slices.ContainsFunc([]string{"SLEUTEL", "NO_COLOR", "TERM"}, func(n string) bool { return strings.EqualFold(k, n) }) {
			continue
		}
		out = append(out, kv)
	}
	return append(out, "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb")
}

// winJoin joins a Windows folder and a name.
func winJoin(dir, name string) string { return strings.TrimRight(dir, `\/`) + `\` + name }

// lookWindows is the file a command's first word runs, as its shell finds it: a word with a folder (\, / or a drive)
// names its file, from the working folder when it is not whole; any other is looked up folder by folder, in the
// working folder first for cmd only (PowerShell never looks there), as the word itself when it ends in one of the
// extensions, else with each extension of PATHEXT in turn, and for PowerShell also as a script (.ps1). "" when there
// is none: the shell then runs a command of its own (Get-ChildItem, dir), or nothing.
func lookWindows(word, dir string, path, pathext []string, family string, isFile func(string) bool) string {
	if strings.ContainsAny(word, `\/:`) {
		if winAbs(word) {
			return word
		}
		return winJoin(dir, strings.TrimPrefix(strings.TrimPrefix(word, `.\`), `./`))
	}
	exts := slices.Clone(pathext)
	if family == "powershell" {
		exts = append(exts, ".PS1")
	}
	folders := path
	if family == "cmd" {
		folders = append([]string{dir}, path...)
	}
	hasExt := slices.ContainsFunc(exts, func(e string) bool { return strings.HasSuffix(strings.ToLower(word), strings.ToLower(e)) })
	for _, f := range folders {
		if f == "" {
			continue
		}
		if hasExt {
			if p := winJoin(f, word); isFile(p) {
				return p
			}
			continue
		}
		for _, e := range exts {
			if p := winJoin(f, word+strings.ToLower(e)); isFile(p) {
				return p
			}
		}
	}
	return ""
}

// under says whether a Windows path is a folder or in it, in any case and with either slash.
func under(p, folder string) bool {
	norm := func(s string) string { return strings.TrimRight(strings.ToLower(strings.ReplaceAll(s, "/", `\`)), `\`) }
	p, folder = norm(p), norm(folder)
	return folder != "" && (p == folder || strings.HasPrefix(p, folder+`\`))
}

// changeableWindows says whether commands can change the file a word runs: it is in the home folder or the working
// folder, or the person can write it or a folder above it (canWrite asks Windows, as the person).
func changeableWindows(path, home, dir string, canWrite func(string) bool) bool {
	if under(path, home) || under(path, dir) {
		return true
	}
	for q := path; ; {
		if canWrite(q) {
			return true
		}
		i := strings.LastIndexAny(q, `\/`)
		if i <= 0 || winAbs(q) && len(q) <= 3 {
			return false
		}
		next := q[:i]
		if len(next) == 2 && next[1] == ':' {
			next += `\`
		}
		if next == q {
			return false
		}
		q = next
	}
}
