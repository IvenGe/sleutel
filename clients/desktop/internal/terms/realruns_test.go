package terms

import (
	"strings"
	"testing"
)

// The programs the checkers of run 1c ran for real, as an unprivileged user, behind a grant of their first word (or
// their first words): each one ran the program it was given, or a program named in a file the AI can write, without a
// question. At a2ad75f the closed rule took every one of them as "the program itself": a grant of 30 days of
// "debconf", "logsave", "lldb-18" or "bash-static" ran any command placed after it, and one of "rg TODO", "sort
// big.txt" or "gcc -E" any program that an option added after it names.

// startersRanForReal start the program that follows them (or that an option names) and were on no list, or were known
// only under another name: the closed rule now refuses them whatever follows.
var startersRanForReal = []string{
	"logsave LOG", "debconf", "debconf-apt-progress", "dpkg-architecture -c", "gpg-agent --daemon", "valgrind.bin", "lldb -b -o run --",
	"lldb-18", "gp-collect-app", "gprofng collect app", "scan-build-18", "scan-build-py-18", "intercept-build-18", "analyze-build",
	"nodemon --exec", "rdbg -n -c --", "pg_virtualenv", "gtester", "fstab-decode", "gio-launch-desktop", "/usr/libexec/docker/docker-init",
	"tini", "uxterm", "lxterm", "sensible-terminal -e", "rbash", "perl5.38-x86_64-linux-gnu", "bash-static", "zsh-static", "mksh-static", "yash",
	"posh", "lksh", "oksh", "sash", "python3.12-dbg", "python3-dbg", "ipython3", "micropython", "jruby", "php-cgi", "php-cgi8.3", "phpdbg",
	"phpdbg8.3", "gdb-multiarch", "gdbtui", "R", "flatpak-spawn", "toolbox", "distrobox-enter", "schroot", "nsjail", "minijail0",
	"mispipe", "zrun", "fakeroot-sysv", "fakeroot-tcp", "systemd-socket-activate", "terminator", "tilix", "urxvt", "st", "foot", "wezterm",
	"ghostty", "mate-terminal", "lxterminal", "qterminal", "terminology", "guake", "npx", "npx /bin/touch", "npx -c", "pnpx", "bunx",
	"x86_64-linux-gnu-gdb", "aarch64-linux-gnu-gdb", "gdb-16", "python3.12-static", "busybox.static", "perl.real",
	// Python's debugger and the JVM run whatever code they are given, as python does.
	"pdb3 -c continue", "java X.java", "jshell", "run0", "sudo-rs",
}

func TestProgramsThatRanWhatFollowedThemForRealAreRefused(t *testing.T) {
	var cases []verdictCase
	for _, p := range startersRanForReal {
		cases = append(cases, verdictCase{"bash", p, "refuse", false})
	}
	checkVerdicts(t, cases)
	// npx runs any program path it is given (npx /bin/touch) and any command (npx -c); before, its text said only that it
	// runs a package by its name.
	if _, warned := runsAnything.Warn["npx"]; warned {
		t.Error("npx is still under warn")
	}
}

// A grant of 30 days is for a program the client knows to start no other program and to write nothing but its output
// (alone in runs-anything.json). Any other program can lead to any command through an option or a file the AI can
// write, which the client cannot read for every program there is: such a prefix is warned of, with what the client
// knows of it, and lasts 24 hours at most.
func TestOnlyAProgramKnownToStartNothingMayBeGrantedFor30Days(t *testing.T) {
	checkVerdicts(t, []verdictCase{
		{"bash", "ls -la", "ok", true}, {"bash", "cat", "ok", true}, {"bash", "grep TODO", "ok", true}, {"bash", "du -sh", "ok", true},
		{"bash", "df -h", "ok", true}, {"bash", "wc -l", "ok", true}, {"bash", "head", "ok", true}, {"bash", "tail -n 50", "ok", true},
		{"zsh", "ls", "ok", true}, {"fish", "uptime", "ok", true}, {"powershell", "Get-ChildItem -Force", "ok", true}, {"cmd", "dir /s", "ok", true},
		// Programs that ran a program for real through an option or a file, and programs the client does not know.
		{"bash", "rg TODO", "warn", false}, {"bash", "sort big.txt", "warn", false}, {"bash", "gcc -E", "warn", false}, {"bash", "split -l 500", "warn", false},
		{"bash", "install -D", "warn", false}, {"bash", "sdiff", "warn", false}, {"bash", "diff3", "warn", false}, {"bash", "wget", "warn", false},
		{"bash", "pandoc", "warn", false}, {"bash", "google-chrome --headless", "warn", false}, {"bash", "cmake --build build", "warn", false},
		{"bash", "ctest", "warn", false}, {"bash", "mawk -f x.awk", "warn", false}, {"bash", "nawk", "warn", false}, {"bash", "ex", "warn", false},
		{"bash", "view", "warn", false}, {"bash", "vimdiff", "warn", false}, {"bash", "vim.basic", "warn", false}, {"bash", "gmake -f x.mk", "warn", false},
		{"bash", "yarnpkg run x", "warn", false}, {"bash", "composer run x", "warn", false}, {"bash", "rake", "warn", false}, {"bash", "erb x.erb", "warn", false},
		{"bash", "prove x.t", "warn", false}, {"bash", "pydoc3", "warn", false},
		{"bash", "uvicorn", "warn", false}, {"bash", "x86_64-linux-gnu-gcc", "warn", false}, {"bash", "g++-13", "warn", false}, {"bash", "clang-18", "warn", false},
		{"bash", "ldd ./a.out", "warn", false}, {"bash", "ld -o a a.o", "warn", false}, {"bash", "curl -s", "warn", false}, {"bash", "black .", "warn", false},
		{"bash", "/usr/bin/ls -l", "warn", false}, {"bash", "./build.sh", "warn", false}, {"bash", "./manage.py check", "warn", false},
		{"bash", "ls2", "warn", false}, {"bash", "ls.exe", "warn", false}, {"bash", "LS", "warn", false}, {"powershell", "cat.ps1", "warn", false},
		{"cmd", "dir.exe", "warn", false}, {"cmd", "dir.", "warn", false}, {"powershell", "GET-CHILDITEM", "ok", true}, {"cmd", "DIR /s", "ok", true},
	})
	for prefix, want := range map[string]string{
		"gcc -E": "-wrapper", "x86_64-linux-gnu-gcc": "-wrapper", "rg TODO": "--pre", "sort big.txt": "--compress-program", "split -l 500": "--filter",
		"install -D": "--strip-program", "sdiff": "--diff-program", "diff3": "--diff-program", "wget": "--use-askpass", "pandoc": "--filter",
		"google-chrome --headless": "--renderer-cmd-prefix", "cmake --build build": "-E env", "ctest": "-S", "mawk -f x.awk": "system()",
		"vimdiff": "(:!)", "gmake -f x.mk": "SHELL", "make test": "SHELL", "yarnpkg run x": "package.json", "rake": "Rakefile",
		"black .": "the client does not know whether black can run other programs", "./build.sh": "the file ./build.sh",
		"/usr/bin/ls -l": "as “ls -l”, to allow it for up to 30 days",
	} {
		if v := VerdictOf(prefix, "bash"); !strings.Contains(v.Text, want) {
			t.Errorf("%q: %q, want it to say %q", prefix, v.Text, want)
		}
	}
	// What the Terms page says when such a grant is set for longer: the program's own text.
	if err := grantFor("rg TODO", "bash", 720); err == nil || !strings.Contains(err.Error(), "--pre") || !strings.HasSuffix(err.Error(), "At most 24 hours.") {
		t.Errorf("a grant of 30 days of rg TODO: %v", err)
	}
}

// In PowerShell only the last part of a path names the program, and in cmd what cmd reads as the program: the text
// before the first / or , (after a drive's :) and the last part of the path, never a folder in between. At a2ad75f a
// Windows path with a folder called python, cmd, node, env, start, sh or time was refused with the text that the
// client cannot tell what it runs; Git for Windows' own place, C:/Program-Files/Git/cmd/git.exe, was one.
func TestAWindowsPathIsReadByItsProgramNotItsFolders(t *testing.T) {
	var cases []verdictCase
	for _, shell := range []string{"powershell", "cmd"} {
		for _, p := range []string{"C:/Python312/Scripts/black.exe", "C:/tools/python/black.exe", "C:/Users/me/AppData/Local/Programs/Python/Python312/Scripts/pytest.exe",
			"C:/Program-Files/Git/cmd/git.exe status", "./node/build.cmd", "C:/tools/env/check.exe", "./scripts/sh/lint.ps1", "D:/time/report.exe"} {
			cases = append(cases, verdictCase{shell, p, "warn", false})
		}
		for _, p := range []string{"C:/Windows/System32/cmd.exe /c dir", "C:cmd /c dir", "./tools/python.exe x.py"} {
			cases = append(cases, verdictCase{shell, p, "refuse", false})
		}
	}
	cases = append(cases, verdictCase{"cmd", "cmd/c dir", "refuse", false}, verdictCase{"cmd", "cmd,/c dir", "refuse", false})
	checkVerdicts(t, cases)
	if v := VerdictOf("C:/Program-Files/Git/cmd/git.exe status", "powershell"); !strings.Contains(v.Text, "Git's settings") {
		t.Errorf("git for Windows is warned of as git: %q", v.Text)
	}
}

// A script run through a shell or an interpreter (a name that ends in .sh, .py, .js, .pl, .rb …) is named as a file of
// the working folder, which is what can run it on its own (a bare manage.py is no program in the PATH: listed, it ran
// nothing). A program that runs others as
// administrator has nothing to list instead: the risk list asks before every such command, whatever the terms say.
func TestTheRefusalNamesAScriptAsAFileAndSaysNothingRunsAsAdministratorWithoutAQuestion(t *testing.T) {
	checkRead(t, []readCase{
		{"bash", "python manage.py check", "./manage.py check"}, {"bash", "python3 manage.py check", "./manage.py check"},
		{"bash", "bash build.sh", "./build.sh"}, {"bash", "sh build.sh", "./build.sh"}, {"bash", "node server.js", "./server.js"},
		{"bash", "perl script.pl", "./script.pl"}, {"bash", "ruby x.rb", "./x.rb"}, {"bash", "python3.12-dbg manage.py check", "./manage.py check"},
		{"bash", "python ./manage.py check", "./manage.py check"}, {"bash", "bash scripts/build.sh", "scripts/build.sh"},
		{"bash", "python -m pip install", "pip install"}, {"bash", "bash -c make", "make"}, {"bash", "bash -lc make", "make"}, {"bash", "nice make", "make"},
		{"bash", "nice ./a=b/sh x", "x"}, {"bash", "bash -oe pipefail build.sh", "./build.sh"},
	})
	if v := VerdictOf("python manage.py check", "bash"); v.Text != "“python manage.py check” starts manage.py through python, which can start any program. List the program itself, as “./manage.py check”, if it can run on its own, not what starts it." {
		t.Errorf("the refusal of python manage.py check: %q", v.Text)
	}
	if v := VerdictOf("env sh", "bash"); !strings.Contains(v.Text, "for example “./build.sh”") {
		t.Errorf("the refusal of env sh: %q", v.Text)
	}
	for _, p := range []string{"sudo apt update", "sudo", "doas make", "pkexec make", "sudo -u root"} {
		v := VerdictOf(p, "bash")
		if v.Verdict != "refuse" || v.Text != "“"+p+"” runs a program as administrator. Sleutel asks before every command that does, whatever the terms say, so it cannot be listed." {
			t.Errorf("%q: %+v", p, v)
		}
	}
}
