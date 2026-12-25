//go:build linux

package shell

import (
	"bytes"
	"os"
	"strconv"
	"strings"
)

// stat reads a process's parent, process group, session and state from /proc. A process that is gone reads as 0.
func stat(pid int) (ppid, pgid, sid int, state byte) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return
	}
	s := string(b)
	i := strings.LastIndex(s, ")")
	if i < 0 {
		return
	}
	f := strings.Fields(s[i+1:])
	if len(f) < 5 {
		return
	}
	state = f[0][0]
	ppid, _ = strconv.Atoi(f[1])
	pgid, _ = strconv.Atoi(f[2])
	sid, _ = strconv.Atoi(f[3])
	return
}

func nameOf(pid int) string {
	b, _ := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/comm")
	return strings.TrimSpace(string(b))
}

// marksOf gives the job and the owner a process carries in its environment (SLEUTEL_JOB, SLEUTEL_OWNER), when its
// environment can be read. A mark is only a hint: a program can drop it, or make its environment unreadable.
func marksOf(pid int) (job, owner string) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
	if err != nil {
		return "", ""
	}
	for _, kv := range bytes.Split(b, []byte{0}) {
		if v, ok := bytes.CutPrefix(kv, []byte(markVar+"=")); ok {
			job = string(v)
		} else if v, ok := bytes.CutPrefix(kv, []byte(ownerVar+"=")); ok {
			owner = string(v)
		}
	}
	return job, owner
}

// markOf gives the job a process carries in its environment.
func markOf(pid int) string { j, _ := marksOf(pid); return j }

func pids() []int {
	ents, _ := os.ReadDir("/proc")
	var out []int
	for _, e := range ents {
		if pid, err := strconv.Atoi(e.Name()); err == nil {
			out = append(out, pid)
		}
	}
	return out
}

// alive says whether a process runs (a zombie does not).
func alive(pid int) bool {
	_, _, _, st := stat(pid)
	return st != 0 && st != 'Z' && st != 'X'
}

// uidOf gives the user a process runs as (its real uid, from /proc/<pid>/status: the owner of /proc/<pid> is root for
// a program that is not dumpable), or -1.
func uidOf(pid int) int {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/status")
	if err != nil {
		return -1
	}
	for _, line := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(line, "Uid:"); ok {
			if f := strings.Fields(v); len(f) > 0 {
				if n, err := strconv.Atoi(f[0]); err == nil {
					return n
				}
			}
		}
	}
	return -1
}

// A table is one look at the processes that run: each one's parent, and its children.
type table struct {
	parent map[int]int
	kids   map[int][]int
}

func scan() table {
	t := table{parent: map[int]int{}, kids: map[int][]int{}}
	for _, pid := range pids() {
		ppid, _, _, st := stat(pid)
		if st == 0 || st == 'Z' || st == 'X' {
			continue
		}
		t.parent[pid] = ppid
		t.kids[ppid] = append(t.kids[ppid], pid)
	}
	return t
}

func (t table) runs(pid int) bool { _, ok := t.parent[pid]; return ok }

// below gives every descendant of root that runs (not root itself), leaving out the subtrees of skip.
func (t table) below(root int, skip map[int]bool) []int {
	var out []int
	next := append([]int(nil), t.kids[root]...)
	seen := map[int]bool{root: true}
	for len(next) > 0 {
		p := next[0]
		next = next[1:]
		if seen[p] || skip[p] {
			continue
		}
		seen[p] = true
		out = append(out, p)
		next = append(next, t.kids[p]...)
	}
	return out
}
