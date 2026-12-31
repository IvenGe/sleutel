// The Mac client's commands as pure parts, tested on every system (DESIGN device-control §6.4): the shell they run in
// (/bin/zsh, or the one the terms name), the PATH macOS's own login shells get, their environment, the programs of a
// command found in one look at the process table, and the Terms page's line on whose rights a command has. How a
// command is started (posix_spawn with its responsibility disclaimed) and how the table is read (sysctl kern.proc) are
// in run_darwin.go and spawn_darwin.go; what follows a command's programs while it runs is follow.go.
package shell

import (
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
)

// MacShell is the shell of commands on a Mac: the one macOS gives every account.
const MacShell = "/bin/zsh"

// MacShellPath is the shell a command runs in on a Mac: the one the terms name when that is a whole path to a program
// that can run (ok), else /bin/zsh. A shell is never looked up by name.
func MacShellPath(setting string, ok func(string) bool) string {
	if filepath.IsAbs(setting) {
		if p := filepath.Clean(setting); ok(p) {
			return p
		}
	}
	return MacShell
}

// launchdPath is the PATH launchd gives a program it starts, and the shell's own when there is none.
const launchdPath = "/usr/bin:/bin:/usr/sbin:/sbin"

// MacPath is the PATH of a command on a Mac, as path_helper makes it for macOS's login shells (/etc/zprofile): the
// folders of /etc/paths, then those of the files in /etc/paths.d in the order of their names, then the folders of the
// PATH the client has that are not there yet. These files are root's; the person's own ~/.zprofile, which a command can
// write, is not read (shellArgs). A folder that is not a whole path is left out, as is a folder named twice.
func MacPath(etcPaths string, pathsD map[string]string, current string) string {
	var out []string
	add := func(f string) {
		f = strings.TrimSpace(f)
		if filepath.IsAbs(f) && !slices.Contains(out, f) {
			out = append(out, f)
		}
	}
	for _, l := range strings.Split(etcPaths, "\n") {
		add(l)
	}
	names := make([]string, 0, len(pathsD))
	for n := range pathsD {
		names = append(names, n)
	}
	slices.Sort(names)
	for _, n := range names {
		for _, l := range strings.Split(pathsD[n], "\n") {
			add(l)
		}
	}
	for _, f := range filepath.SplitList(current) {
		add(f)
	}
	if len(out) == 0 {
		return launchdPath
	}
	return strings.Join(out, ":")
}

// macEnvironment is what a command runs with on a Mac: the client's own environment without the files a shell reads
// before the command (BASH_ENV, ENV, ZDOTDIR) and without the marks of an earlier job, with the PATH of MacPath,
// Sleutel's marks, no colours and a dumb terminal; and a UTF-8 character set when launchd gave the client none (it gives
// none to an app), so that names with é and 😀 come back as they are.
func macEnvironment(env []string, job, owner, path string) []string {
	var out []string
	charset := false
	for _, kv := range env {
		k, v, _ := strings.Cut(kv, "=")
		switch k {
		case markVar, ownerVar, "SLEUTEL", "NO_COLOR", "TERM", "BASH_ENV", "ENV", "ZDOTDIR", "PATH":
			continue
		case "LANG", "LC_ALL", "LC_CTYPE":
			charset = charset || v != ""
		}
		out = append(out, kv)
	}
	out = append(out, "PATH="+path, "SLEUTEL=1", "NO_COLOR=1", "TERM=dumb", markVar+"="+job, ownerVar+"="+owner)
	if !charset {
		out = append(out, "LC_CTYPE=UTF-8")
	}
	return out
}

// A Proc is one program in the process table, as the Mac client reads it (sysctl kern.proc): its pid, its parent, its
// process group, when it started (a pid that is used again is another program) and its user.
type Proc struct {
	Pid, Ppid, Pgid int
	Start           int64
	Uid             int
	Name            string
	Zombie          bool // it ended and was not yet reaped: it runs nothing, but still holds its pid and its group
}

// A ProcID is one program, by its pid and its start.
type ProcID struct {
	Pid   int
	Start int64
}

func (p Proc) id() ProcID { return ProcID{p.Pid, p.Start} }

// Followed is what the client knows of a command's programs: its shell, the shell's process group (the command's own:
// the shell is its leader), the person's user, the programs seen in earlier looks, whether the group's id is no longer
// read, and the programs never the command's (the client itself, launchd).
type Followed struct {
	Shell     ProcID
	Pgid      int
	Uid       int
	Seen      map[ProcID]Proc
	GroupGone bool
	Skip      map[int]bool
}

// Follow gives the programs of a command that run now, in one look at the table t (a program that ended and was not
// yet reaped runs nothing, but holds its group): its shell, every program seen
// before that still runs (same pid, same start: also one that left the group and whose parent ended, which now belongs
// to launchd), every program in its group, and every descendant of any of these; only the person's own. The group's id
// counts while the group lasts: a pid that is a group's id is not given to another program until that group is empty,
// so the group is gone once neither the shell nor any program is in it, or once its id is the pid of a program that
// started after the shell (gone, said back, so that it is not read again).
func Follow(t []Proc, f Followed) (map[ProcID]Proc, bool) {
	byPid := make(map[int]Proc, len(t))
	for _, p := range t {
		byPid[p.Pid] = p
	}
	ours := func(p Proc) bool { return p.Uid == f.Uid && !f.Skip[p.Pid] && !p.Zombie }
	out := map[ProcID]Proc{}
	add := func(p Proc) {
		if ours(p) {
			out[p.id()] = p
		}
	}
	shellRuns := false // the shell runs, or ended and was not yet reaped: its group is the command's
	if p, ok := byPid[f.Shell.Pid]; ok && p.Start == f.Shell.Start {
		shellRuns = true
		add(p)
	}
	for id := range f.Seen {
		if p, ok := byPid[id.Pid]; ok && p.Start == id.Start {
			add(p)
		}
	}
	gone := f.GroupGone || f.Pgid <= 0
	if lead, ok := byPid[f.Pgid]; !gone && ok && lead.Start != f.Shell.Start {
		gone = true // the group's id is another program's now
	}
	if !gone {
		n := 0
		for _, p := range t {
			if p.Pgid == f.Pgid {
				n++
				add(p)
			}
		}
		gone = n == 0 && !shellRuns // a shell that runs makes its group (it may not have joined it yet)
	}
	for grew := true; grew; {
		grew = false
		for _, p := range t {
			if _, in := out[p.id()]; in || !ours(p) {
				continue
			}
			if parent, ok := byPid[p.Ppid]; ok {
				if _, in := out[parent.id()]; in {
					out[p.id()] = p
					grew = true
				}
			}
		}
	}
	return out, gone
}

// MacRightsLine is the Terms page's line on whose rights a command has on a Mac (§1.9, §6.4): a command spawned with its
// responsibility disclaimed is asked about by macOS for itself; where the client could not spawn it so, commands can use
// the screen and keyboard rights of the client.
func MacRightsLine(disclaimed bool) string {
	if disclaimed {
		return "When a command wants the screen or the keyboard, macOS asks you."
	}
	return "On this Mac, commands can use the screen and keyboard rights you gave Sleutel client."
}

// ProcArgsMarks reads the marks of a job (SLEUTEL_JOB, SLEUTEL_OWNER) from a program's block of sysctl kern.procargs2:
// the count of its arguments (32 bits, little-endian on both of the Mac's processors), the path it was started from,
// the NUL padding after it, its arguments, then its environment up to an empty string. ok is false where the block is
// not whole. An argument that looks like a mark is not read as one.
func ProcArgsMarks(b []byte) (job, owner string, ok bool) {
	if len(b) < 4 {
		return "", "", false
	}
	argc := int(uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16 | uint32(b[3])<<24)
	rest := b[4:]
	next := func() (string, bool) { // the next NUL-ended string
		i := strings.IndexByte(string(rest), 0)
		if i < 0 {
			return "", false
		}
		s := string(rest[:i])
		rest = rest[i+1:]
		return s, true
	}
	if _, ok := next(); !ok { // the path it was started from
		return "", "", false
	}
	for len(rest) > 0 && rest[0] == 0 { // its padding
		rest = rest[1:]
	}
	for i := 0; i < argc; i++ {
		if _, ok := next(); !ok {
			return "", "", false
		}
	}
	for {
		kv, more := next()
		if !more || kv == "" {
			return job, owner, true
		}
		if v, found := strings.CutPrefix(kv, markVar+"="); found {
			job = v
		} else if v, found := strings.CutPrefix(kv, ownerVar+"="); found {
			owner = v
		}
	}
}

// DisclaimLostText is the local log's line when macOS made the client answerable for a command it started.
const DisclaimLostText = "macOS did not let a command answer for itself, so on this Mac commands can use the screen and keyboard rights you gave Sleutel client."

// A Disclaim is whether commands start with their responsibility disclaimed, as macOS last showed it: the call to
// disclaim can be there and take the attribute, and a later macOS could still ignore it. After each start the client
// asks macOS which program is responsible for the command (Saw); one that is not the command itself turns the Terms
// page's line to the client's rights for the rest of this run, and is logged once (OnLost).
type Disclaim struct {
	on     atomic.Bool
	once   sync.Once
	onLost func()
}

// NewDisclaim is the state of a Mac whose spawner disclaims (on) or not, with what to do when macOS shows otherwise.
func NewDisclaim(on bool, onLost func()) *Disclaim {
	d := &Disclaim{onLost: onLost}
	d.on.Store(on)
	return d
}

// On says whether commands start as programs that answer for themselves.
func (d *Disclaim) On() bool { return d != nil && d.on.Load() }

// Saw records what macOS said is responsible for a command just started (responsibility_get_pid_responsible_for_pid):
// the command itself, another program, or nothing it could say (0 or less).
func (d *Disclaim) Saw(pid, responsible int) {
	if d == nil || responsible <= 0 || responsible == pid || !d.on.Load() {
		return
	}
	d.on.Store(false)
	d.once.Do(func() {
		if d.onLost != nil {
			d.onLost()
		}
	})
}
