package shell

import (
	"reflect"
	"slices"
	"strings"
	"testing"
)

// On a Mac a command runs in /bin/zsh, the shell macOS gives every account, or in the shell the terms name when that is
// a whole path to a program (DESIGN device-control §6.4); never in a shell looked up by name, and never in one that
// cannot run.
func TestTheShellOfACommandOnAMacIsZshOrTheOneTheTermsName(t *testing.T) {
	ok := func(p string) bool { return p == "/bin/zsh" || p == "/bin/bash" || p == "/opt/homebrew/bin/fish" }
	for setting, want := range map[string]string{
		"":                       "/bin/zsh",
		"/bin/bash":              "/bin/bash",
		"/opt/homebrew/bin/fish": "/opt/homebrew/bin/fish",
		"bash":                   "/bin/zsh",
		"/usr/local/bin/nope":    "/bin/zsh",
		"/bin/../bin/bash":       "/bin/bash",
	} {
		if got := MacShellPath(setting, ok); got != want {
			t.Errorf("MacShellPath(%q) = %q, want %q", setting, got, want)
		}
	}
}

// A command on a Mac runs without the shell's start-up files, as on Linux (zsh -f: no ~/.zshenv, ~/.zprofile or
// ~/.zshrc), so that a file one command writes in the home folder is not read by the commands after it; the shell is
// still told it is a login shell's command line by the PATH macOS's own login shells get (MacPath).
func TestACommandOnAMacRunsInItsShellWithoutStartUpFiles(t *testing.T) {
	for sh, want := range map[string][]string{
		"/bin/zsh":               {"/bin/zsh", "-f", "-c", "ls ~"},
		"/bin/bash":              {"/bin/bash", "--noprofile", "--norc", "-c", "ls ~"},
		"/opt/homebrew/bin/fish": {"/opt/homebrew/bin/fish", "--no-config", "-c", "ls ~"},
		"/bin/sh":                {"/bin/sh", "-c", "ls ~"},
		"/bin/tcsh":              {"/bin/tcsh", "-f", "-c", "ls ~"},
	} {
		if got := shellArgs(sh, "ls ~"); !reflect.DeepEqual(got, want) {
			t.Errorf("shellArgs(%q) = %q, want %q", sh, got, want)
		}
	}
}

// The PATH of a command on a Mac is the one macOS's login shells get from path_helper: the folders of /etc/paths, then
// those of each file in /etc/paths.d in the order of their names, then the folders of the PATH the client started with
// that are not there yet (a program started by launchd gets only /usr/bin:/bin:/usr/sbin:/sbin). These files are
// root's; the person's ~/.zprofile is not read (above).
func TestTheCommandsOfAMacGetThePathMacOSGivesItsLoginShells(t *testing.T) {
	etc := "/usr/local/bin\n/System/Cryptexes/App/usr/bin\n/usr/bin\n/bin\n/usr/sbin\n/sbin\n"
	d := map[string]string{"40-XQuartz": "/opt/X11/bin\n", "10-cryptex": "/var/run/com.apple.security.cryptexd/codex.system/bootstrap/usr/local/bin\n\n", "100-go": "/usr/local/go/bin\n/usr/bin\n"}
	got := MacPath(etc, d, "/usr/bin:/bin:/usr/sbin:/sbin:/Users/you/bin")
	want := "/usr/local/bin:/System/Cryptexes/App/usr/bin:/usr/bin:/bin:/usr/sbin:/sbin:" +
		"/var/run/com.apple.security.cryptexd/codex.system/bootstrap/usr/local/bin:/usr/local/go/bin:/opt/X11/bin:/Users/you/bin"
	if got != want {
		t.Errorf("MacPath =\n%s\nwant\n%s", got, want)
	}
	if got := MacPath("", nil, ""); got != "/usr/bin:/bin:/usr/sbin:/sbin" {
		t.Errorf("without /etc/paths and without a PATH: %q", got)
	}
	if got := MacPath("  /usr/bin  \n relative/bin\n/bin\n", nil, "/bin::."); got != "/usr/bin:/bin" {
		t.Errorf("a folder that is not a whole path is never in the PATH: %q", got)
	}
}

// A command's environment on a Mac: the client's own, without the files a shell reads before the command (BASH_ENV,
// ENV, ZDOTDIR) and without the client's own marks of an earlier job, with the PATH above, Sleutel's marks, no colours
// and a dumb terminal; and a UTF-8 character set when launchd gave the client none, so that names with é and 😀 come
// back as they are.
func TestTheEnvironmentOfACommandOnAMac(t *testing.T) {
	env := []string{"HOME=/Users/you", "PATH=/usr/bin:/bin", "BASH_ENV=/tmp/x", "ENV=/tmp/y", "ZDOTDIR=/tmp/z", "TERM=xterm-256color",
		"SLEUTEL_JOB=j-old", "SLEUTEL_OWNER=o", "SLEUTEL=0", "NO_COLOR=", "TMPDIR=/var/folders/xy/T/", "USER=you"}
	got := macEnvironment(env, "j-3f9k2m8q", "abcd", "/usr/local/bin:/usr/bin:/bin")
	want := []string{"HOME=/Users/you", "TMPDIR=/var/folders/xy/T/", "USER=you", "PATH=/usr/local/bin:/usr/bin:/bin", "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb",
		"SLEUTEL_JOB=j-3f9k2m8q", "SLEUTEL_OWNER=abcd", "LC_CTYPE=UTF-8"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("macEnvironment =\n%q\nwant\n%q", got, want)
	}
	for _, kept := range []string{"LANG=nl_NL.UTF-8", "LC_ALL=en_US.UTF-8", "LC_CTYPE=en_US.UTF-8"} {
		got := macEnvironment([]string{kept}, "j-abcd", "o", "/usr/bin")
		if !slices.Contains(got, kept) || slices.Contains(got, "LC_CTYPE=UTF-8") {
			t.Errorf("a character set the person has is kept as it is: %q", got)
		}
	}
}

func procs(lines ...string) []Proc {
	var out []Proc
	for _, l := range lines {
		var p Proc
		f := strings.Fields(l) // pid ppid pgid start uid name
		p.Pid, p.Ppid, p.Pgid, p.Start, p.Uid, p.Name = atoi(f[0]), atoi(f[1]), atoi(f[2]), int64(atoi(f[3])), atoi(f[4]), f[5]
		out = append(out, p)
	}
	return out
}

func atoi(s string) int {
	n := 0
	for _, c := range s {
		n = n*10 + int(c-'0')
	}
	return n
}

func pidsOf(m map[ProcID]Proc) []int {
	var out []int
	for id := range m {
		out = append(out, id.Pid)
	}
	slices.Sort(out)
	return out
}

// The programs of a command on a Mac, read from one look at the process table (sysctl kern.proc): its shell, every
// program in its process group, every descendant of the shell or of a program seen before, and every program seen
// before that still runs, also one that left the group and whose parent ended (it now belongs to launchd, pid 1).
// A pid used again by another program (another start time), another person's program, the client and launchd are never
// the command's.
func TestTheProgramsOfACommandAreFoundInTheProcessTable(t *testing.T) {
	const me = 501
	shell := ProcID{Pid: 900, Start: 100}
	table := procs(
		"1 0 1 1 0 launchd",
		"800 1 800 50 501 sleutel-client",
		"900 800 900 100 501 zsh",
		"901 900 900 101 501 sleep",      // in the group
		"902 900 902 102 501 setsid-ed",  // left the group, still the shell's child
		"903 902 903 103 501 grandchild", // below it
		"904 1 900 104 501 orphan",       // in the group, parent ended
		"905 1 905 105 501 daemon",       // left and orphaned: only seen before counts
		"906 1 906 106 501 unrelated",    // another program of the person
		"907 900 900 107 502 other-user", // another person's, even in the group
		"908 1 908 300 501 reused",       // the pid of a program seen before, started later
	)
	f := Followed{Shell: shell, Pgid: 900, Uid: me, Skip: map[int]bool{800: true, 1: true},
		Seen: map[ProcID]Proc{{Pid: 905, Start: 105}: {Pid: 905, Start: 105}, {Pid: 908, Start: 108}: {Pid: 908, Start: 108}}}
	got, gone := Follow(table, f)
	if want := []int{900, 901, 902, 903, 904, 905}; !reflect.DeepEqual(pidsOf(got), want) || gone {
		t.Errorf("Follow = %v (group gone %v), want %v", pidsOf(got), gone, want)
	}
	// The shell ended and nothing is left in its group: from now on its group's id is no longer read (an id that is no
	// group any more can be given to another program's).
	after := procs("1 0 1 1 0 launchd", "905 1 905 105 501 daemon", "900 1 900 400 501 new-leader", "910 900 900 401 501 its-child")
	got, gone = Follow(after, Followed{Shell: shell, Pgid: 900, Uid: me, Skip: map[int]bool{1: true}, Seen: map[ProcID]Proc{{Pid: 905, Start: 105}: {}}})
	if want := []int{905}; !reflect.DeepEqual(pidsOf(got), want) || !gone {
		t.Errorf("after the group emptied: %v (gone %v), want %v and gone", pidsOf(got), gone, want)
	}
	got, _ = Follow(after, Followed{Shell: shell, Pgid: 900, Uid: me, GroupGone: true, Skip: map[int]bool{1: true}})
	if len(got) != 0 {
		t.Errorf("a group read as gone is not read again: %v", pidsOf(got))
	}
	// A shell that runs but has not yet joined the group it leads (the moment between fork and setpgid) keeps it.
	early := procs("1 0 1 1 0 launchd", "800 1 800 50 501 sleutel-client", "900 800 800 100 501 zsh")
	got, gone = Follow(early, Followed{Shell: shell, Pgid: 900, Uid: me, Skip: map[int]bool{800: true, 1: true}})
	if want := []int{900}; !reflect.DeepEqual(pidsOf(got), want) || gone {
		t.Errorf("a shell not yet in its group: %v (gone %v)", pidsOf(got), gone)
	}
	// A shell that ended before the first look and is not yet reaped holds its group for what it started: it is no
	// program that runs.
	zombie := append(procs("1 0 1 1 0 launchd"), Proc{Pid: 900, Ppid: 800, Pgid: 900, Start: 100, Uid: me, Name: "zsh", Zombie: true})
	got, gone = Follow(zombie, Followed{Shell: shell, Pgid: 900, Uid: me, Skip: map[int]bool{1: true}})
	if len(got) != 0 || gone {
		t.Errorf("a shell that ended, not yet reaped: %v (gone %v)", pidsOf(got), gone)
	}
	// A program in the group whose shell has ended keeps the group: it is still the command's.
	left := procs("1 0 1 1 0 launchd", "901 1 900 101 501 sleep")
	got, gone = Follow(left, Followed{Shell: shell, Pgid: 900, Uid: me, Skip: map[int]bool{1: true}})
	if want := []int{901}; !reflect.DeepEqual(pidsOf(got), want) || gone {
		t.Errorf("a program left in the group: %v (gone %v)", pidsOf(got), gone)
	}
}

// The Terms page and the client's own line say whether macOS asks for a command's own rights (§1.9, §6.4): a command
// spawned with its responsibility disclaimed gets macOS's own question; where the client could not spawn it so, the
// page says commands can use the client's rights.
func TestTheMacLineOfRunCommandsSaysWhoMacOSAsks(t *testing.T) {
	if MacRightsLine(true) != "When a command wants the screen or the keyboard, macOS asks you." {
		t.Errorf("disclaimed: %q", MacRightsLine(true))
	}
	if MacRightsLine(false) != "On this Mac, commands can use the screen and keyboard rights you gave Sleutel client." {
		t.Errorf("not disclaimed: %q", MacRightsLine(false))
	}
}

// A Mac reads a program's environment from sysctl kern.procargs2: the count of its arguments, the path it was started
// from, padding, its arguments, then its environment up to an empty string, then macOS's own strings. The marks are
// read from the environment alone: an argument that looks like one is not a mark.
func TestTheMarksOfAProgramAreReadFromItsArgumentsBlock(t *testing.T) {
	block := func(argc uint32, parts ...string) []byte {
		b := []byte{byte(argc), byte(argc >> 8), byte(argc >> 16), byte(argc >> 24)}
		for _, p := range parts {
			b = append(b, p...)
			b = append(b, 0)
		}
		return b
	}
	cases := []struct {
		name       string
		b          []byte
		job, owner string
		ok         bool
	}{
		{"marked", block(2, "/bin/zsh", "", "", "zsh", "-c", "HOME=/Users/x", "SLEUTEL_JOB=j-1", "SLEUTEL_OWNER=0123456789abcdef", "", "executable_path=/bin/zsh"),
			"j-1", "0123456789abcdef", true},
		{"an argument that looks like a mark", block(3, "/usr/bin/env", "env", "SLEUTEL_JOB=j-1", "sleep", "PATH=/usr/bin", "", "ptr_munge="), "", "", true},
		{"no environment", block(1, "/bin/sleep", "sleep"), "", "", true},
		{"macOS's own strings after the environment are not read", block(1, "/x", "x", "", "SLEUTEL_JOB=j-9"), "", "", true},
		{"too short", []byte{1, 0}, "", "", false},
		{"more arguments than the block holds", block(9, "/bin/zsh", "zsh"), "", "", false},
	}
	for _, c := range cases {
		job, owner, ok := ProcArgsMarks(c.b)
		if job != c.job || owner != c.owner || ok != c.ok {
			t.Errorf("%s: %q %q %v, want %q %q %v", c.name, job, owner, ok, c.job, c.owner, c.ok)
		}
	}
}

// Commands count as disclaimed only while macOS shows it: after each start the client asks macOS which program is
// responsible for the command (responsibility_get_pid_responsible_for_pid). The command itself keeps the Terms page's
// line; another program (a macOS that took the call and ignored it) turns it to the line of the client's rights from
// then on, and that is logged once; where macOS cannot say, nothing changes.
func TestADisclaimMacOSIgnoredTurnsTheTermsLineToTheClientsRights(t *testing.T) {
	lost := 0
	d := NewDisclaim(true, func() { lost++ })
	d.Saw(501, 501)
	d.Saw(502, -1) // macOS could not say (the command already ended)
	if !d.On() || lost != 0 || MacRightsLine(d.On()) != "When a command wants the screen or the keyboard, macOS asks you." {
		t.Fatalf("a command responsible for itself: on %v, lost %d", d.On(), lost)
	}
	d.Saw(503, 77) // the client, or its own responsible program, is answerable for the command
	d.Saw(504, 504)
	d.Saw(505, 77)
	if d.On() || lost != 1 || MacRightsLine(d.On()) != "On this Mac, commands can use the screen and keyboard rights you gave Sleutel client." {
		t.Errorf("after a command macOS did not let answer for itself: on %v, lost %d", d.On(), lost)
	}
	if off := NewDisclaim(false, func() { lost++ }); off.On() {
		t.Error("a Mac without the call starts with the client's rights")
	} else if off.Saw(9, 77); lost != 1 {
		t.Error("a Mac that never disclaimed has nothing to lose")
	}
	if DisclaimLostText != "macOS did not let a command answer for itself, so on this Mac commands can use the screen and keyboard rights you gave Sleutel client." {
		t.Errorf("the log's text: %q", DisclaimLostText)
	}
}
