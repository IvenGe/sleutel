// The Windows client's command decisions, pure, tested here (DESIGN device-control §6.3): which shell runs a command
// and with which command line, what the job object of a command allows, what its environment holds, which programs
// count as left running, and which file a command's first word runs.
package shell

import (
	"slices"
	"strings"
	"testing"
)

var winEnv = map[string]string{"SystemRoot": `C:\Windows`, "ProgramFiles": `C:\Program Files`}

func envOf(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestTheShellOfACommandOnWindowsIsPowerShellPwshOrCmdByTheirOwnPlaces(t *testing.T) {
	ps := `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`
	cases := map[string]string{
		"":                       ps,
		"powershell":             ps,
		"PowerShell.exe":         ps,
		"pwsh":                   `C:\Program Files\PowerShell\7\pwsh.exe`,
		"cmd":                    `C:\Windows\System32\cmd.exe`,
		`D:\tools\pwsh.exe`:      `D:\tools\pwsh.exe`,
		`D:\Tools\CMD.EXE`:       `D:\Tools\CMD.EXE`,
		`tools\pwsh.exe`:         ps, // a folder of its own: CreateProcess would look in the working folder first
		`D:\tools\bash.exe`:      ps, // only the three shells the client knows how to run
		`\\server\share\cmd.exe`: `\\server\share\cmd.exe`,
	}
	for setting, want := range cases {
		if got := WindowsShellPath(setting, envOf(winEnv)); got != want {
			t.Errorf("WindowsShellPath(%q) = %q, want %q", setting, got, want)
		}
	}
	if got := WindowsShellPath("", envOf(map[string]string{"windir": `E:\Win`})); got != `E:\Win\System32\WindowsPowerShell\v1.0\powershell.exe` {
		t.Errorf("without SystemRoot: %q", got)
	}
	if got := WindowsShellPath("cmd", envOf(map[string]string{})); got != `C:\Windows\System32\cmd.exe` {
		t.Errorf("with no variables: %q", got)
	}
}

func TestTheFamilyOfAWindowsShellIsTheOneTheSharedRulesRead(t *testing.T) {
	for path, want := range map[string]string{
		`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`: "powershell",
		`C:\Program Files\PowerShell\7\PWSH.EXE`:                    "powershell",
		`C:/tools/pwsh`:                                             "powershell",
		`C:\Windows\System32\cmd.exe`:                               "cmd",
		`cmd`:                                                       "cmd",
	} {
		if got := WindowsFamily(path); got != want {
			t.Errorf("WindowsFamily(%q) = %q, want %q", path, got, want)
		}
	}
	if DisplayName("powershell") != "PowerShell" || DisplayName("cmd") != "cmd" || DisplayName("bash") != "bash" {
		t.Errorf("names shown: %q %q %q", DisplayName("powershell"), DisplayName("cmd"), DisplayName("bash"))
	}
}

// argv reads a command line as CommandLineToArgvW and the C runtime do: the program's name up to its closing quote,
// then words apart by spaces and tabs, where 2n backslashes before a quote are n and the quote opens or closes, and
// 2n+1 are n and a quote.
func argv(line string) []string {
	var out []string
	i := 0
	if strings.HasPrefix(line, `"`) {
		end := strings.Index(line[1:], `"`)
		out, i = append(out, line[1:1+end]), end+2
	} else {
		end := strings.IndexAny(line, " \t")
		if end < 0 {
			return []string{line}
		}
		out, i = append(out, line[:end]), end
	}
	var cur strings.Builder
	in, have := false, false
	for i < len(line) {
		c := line[i]
		switch {
		case c == '\\':
			n := 0
			for i < len(line) && line[i] == '\\' {
				n++
				i++
			}
			if i < len(line) && line[i] == '"' {
				cur.WriteString(strings.Repeat(`\`, n/2))
				if n%2 == 1 {
					cur.WriteByte('"')
					i++
				}
			} else {
				cur.WriteString(strings.Repeat(`\`, n))
			}
			have = true
			continue
		case c == '"':
			in, have = !in, true
		case (c == ' ' || c == '\t') && !in:
			if have {
				out = append(out, cur.String())
				cur.Reset()
				have = false
			}
		default:
			cur.WriteByte(c)
			have = true
		}
		i++
	}
	if have {
		out = append(out, cur.String())
	}
	return out
}

func TestPowerShellRunsTheCommandWithItsOutputInUTF8AndNoProfile(t *testing.T) {
	ps := `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`
	commands := []string{
		`Get-ChildItem $HOME\Downloads | Sort-Object Length -Descending | Select-Object -First 10`,
		`echo "hi there"`, `Write-Output 'héllo ✓ 😀'`, `dir C:\path\ with\`, `ls C:\x\`, `"`, `\"`, `a\\"b`, `x\\`,
		"first line\nsecond\tline", " leading and trailing ", "",
	}
	for _, shell := range []string{ps, `C:\Program Files\PowerShell\7\pwsh.exe`} {
		for _, c := range commands {
			line := WindowsCommandLine(shell, c)
			got := argv(line)
			want := []string{shell, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", UTF8Prefix + c}
			if !slices.Equal(got, want) {
				t.Errorf("WindowsCommandLine(%q, %q) = %s\nreads as %q\nwant     %q", shell, c, line, got, want)
			}
			if strings.Contains(strings.ToLower(line), "executionpolicy") || strings.Contains(strings.ToLower(line), "bypass") {
				t.Errorf("the command line sets the execution policy: %s", line)
			}
		}
	}
	if UTF8Prefix != "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" {
		t.Errorf("UTF8Prefix = %q", UTF8Prefix)
	}
}

func TestCmdRunsTheCommandAsWrittenWithoutItsAutoRunCommands(t *testing.T) {
	sh := `C:\Windows\System32\cmd.exe`
	for _, c := range []string{`dir /s`, `echo "a & b" & ver`, `type "C:\x y\z.txt"`} {
		line := WindowsCommandLine(sh, c)
		// cmd reads what follows /c itself: with /s it takes away the first and the last quote and runs the rest as it
		// is; /d leaves out the AutoRun commands of the registry, which another command could have set.
		if want := `"` + sh + `" /d /s /c "` + c + `"`; line != want {
			t.Errorf("WindowsCommandLine(cmd, %q) = %s, want %s", c, line, want)
		}
	}
}

func TestEveryProgramOfACommandStaysInItsJobObject(t *testing.T) {
	f := jobLimitFlags()
	if f&jobKillOnJobClose == 0 {
		t.Errorf("flags %#x: a closed job does not end its programs", f)
	}
	if f&(jobBreakawayOK|jobSilentBreakawayOK) != 0 {
		t.Errorf("flags %#x: a program may leave the job", f)
	}
	if jobKillOnJobClose != 0x2000 || jobBreakawayOK != 0x800 || jobSilentBreakawayOK != 0x1000 {
		t.Errorf("the JOB_OBJECT_LIMIT_* values are not Windows' own")
	}
}

func TestAConsoleHostIsNoProgramLeftRunning(t *testing.T) {
	if n := leftOf([]string{"conhost.exe", "notepad.exe", "CONHOST.EXE", "ping.exe", `C:\Windows\System32\conhost.exe`}); n != 2 {
		t.Errorf("leftOf = %d, want 2: conhost.exe only hosts the console of another program of the job", n)
	}
	if n := leftOf(nil); n != 0 {
		t.Errorf("leftOf(nil) = %d", n)
	}
}

func TestACommandOnWindowsRunsWithThePersonsEnvironmentAndSleutelsMarks(t *testing.T) {
	got := windowsEnvironment([]string{`Path=C:\Windows`, "sleutel=0", "No_Color=", "TERM=xterm", "USERPROFILE=C:\\Users\\you", "=C:=C:\\"})
	want := []string{`Path=C:\Windows`, "USERPROFILE=C:\\Users\\you", "=C:=C:\\", "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb"}
	if !slices.Equal(got, want) {
		t.Errorf("windowsEnvironment = %q, want %q", got, want)
	}
}

func TestTheFileAWordRunsOnWindowsIsFoundAsTheShellFindsIt(t *testing.T) {
	files := map[string]bool{
		`C:\Users\you\Sleutel\git.exe`:             true,
		`C:\Program Files\Git\cmd\git.exe`:         true,
		`C:\Users\you\AppData\Local\bin\tool.cmd`:  true,
		`C:\Users\you\AppData\Local\bin\tool.ps1`:  true,
		`C:\Users\you\AppData\Local\bin\tool2.ps1`: true,
	}
	isFile := func(p string) bool { return files[p] }
	path := []string{`C:\Program Files\Git\cmd`, `C:\Users\you\AppData\Local\bin`}
	ext := []string{".COM", ".EXE", ".BAT", ".CMD"}
	dir := `C:\Users\you\Sleutel`
	cases := []struct{ word, family, want string }{
		{"git", "powershell", `C:\Program Files\Git\cmd\git.exe`}, // PowerShell does not look in the working folder
		{"git", "cmd", `C:\Users\you\Sleutel\git.exe`},            // cmd looks there first
		{"git.exe", "powershell", `C:\Program Files\Git\cmd\git.exe`},
		{"tool", "powershell", `C:\Users\you\AppData\Local\bin\tool.cmd`},
		{"tool2", "powershell", `C:\Users\you\AppData\Local\bin\tool2.ps1`},
		{"tool2", "cmd", ""}, // cmd runs no PowerShell script
		{"Get-ChildItem", "powershell", ""},
		{`.\git.exe`, "powershell", `C:\Users\you\Sleutel\git.exe`},
		{`C:\Program Files\Git\cmd\git.exe`, "powershell", `C:\Program Files\Git\cmd\git.exe`},
	}
	for _, c := range cases {
		if got := lookWindows(c.word, dir, path, ext, c.family, isFile); got != c.want {
			t.Errorf("lookWindows(%q, %s) = %q, want %q", c.word, c.family, got, c.want)
		}
	}
}

func TestAFileUnderTheHomeFolderOrAWritableFolderIsOneCommandsCanChange(t *testing.T) {
	home, dir := `C:\Users\you`, `D:\work`
	writable := map[string]bool{`C:\Tools`: true}
	can := func(p string) bool { return writable[p] }
	for path, want := range map[string]bool{
		`C:\Users\you\AppData\Local\bin\git.exe`: true,
		`c:\users\YOU\x.exe`:                     true, // Windows names are the same in any case
		`D:\work\build.cmd`:                      true,
		`C:\Tools\sub\x.exe`:                     true, // a folder above it can be written
		`C:\Program Files\Git\cmd\git.exe`:       false,
		`C:\Users\yours\x.exe`:                   false, // another folder that starts the same
	} {
		if got := changeableWindows(path, home, dir, can); got != want {
			t.Errorf("changeableWindows(%q) = %v, want %v", path, got, want)
		}
	}
}
