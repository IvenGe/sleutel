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

// markOf gives the job a process carries in its environment (SLEUTEL_JOB), when its environment can be read.
func markOf(pid int) string {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
	if err != nil {
		return ""
	}
	for _, kv := range bytes.Split(b, []byte{0}) {
		if v, ok := bytes.CutPrefix(kv, []byte(markVar+"=")); ok {
			return string(v)
		}
	}
	return ""
}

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

// members gives the processes of jobs: among the client's own descendants (it is their subreaper, so a program that
// left its group or forked twice is still one), those in one of the process groups or that carry a job's mark that
// mine accepts; anywhere on the computer, those whose mark anywhere accepts (the jobs of an earlier run of the
// client); and every descendant of those. The client itself is never one, nor any program its commands did not start.
func members(mine func(mark string) bool, groups []int, anywhere func(mark string) bool) []int {
	self := os.Getpid()
	parent := map[int]int{}
	for _, pid := range pids() {
		if pid == self || pid == 1 {
			continue
		}
		ppid, _, _, st := stat(pid)
		if st == 0 || st == 'Z' || st == 'X' {
			continue
		}
		parent[pid] = ppid
	}
	ours := func(pid int) bool {
		for p, n := parent[pid], 0; n < 4096; p, n = parent[p], n+1 {
			if p == self {
				return true
			}
			if p <= 1 {
				return false
			}
		}
		return false
	}
	var seeds []int
	for pid := range parent {
		_, pgid, _, _ := stat(pid)
		mark := markOf(pid)
		inGroup := false
		for _, g := range groups {
			if g > 1 && pgid == g {
				inGroup = true
			}
		}
		if (ours(pid) && (inGroup || mine(mark))) || (anywhere != nil && mark != "" && anywhere(mark)) {
			seeds = append(seeds, pid)
		}
	}
	children := map[int][]int{}
	for pid, pp := range parent {
		children[pp] = append(children[pp], pid)
	}
	seen := map[int]bool{}
	var out []int
	for len(seeds) > 0 {
		p := seeds[0]
		seeds = seeds[1:]
		if seen[p] {
			continue
		}
		seen[p] = true
		out = append(out, p)
		seeds = append(seeds, children[p]...)
	}
	return out
}
