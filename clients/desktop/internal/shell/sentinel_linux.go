//go:build linux

package shell

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// Every command runs under a sentinel of its own: the client's own program, started again as
//
//	sleutel-client __job <job> <owner> -- <shell> -c <command>   (with the words that keep the shell from its start-up files)
//
// It is the subreaper of the command (prctl PR_SET_CHILD_SUBREAPER), so that every program the command starts stays
// its descendant, whatever that program does to its group, its session, its environment or its memory (a double
// fork, setsid, env -i, a daemon that is not dumpable). The client finds a command's programs by that ancestry, ends
// them all at the time limit, at Stop and with the stop key, and counts what a command left running. The sentinel
// tells the client on its status pipe (fd 3) the shell's pid, before any of the command runs (startHeld), and, when
// the shell ends, how it ended; it stays while
// anything the command started still runs, and then ends by itself. A later run of the client finds the sentinels an
// earlier run left (by their arguments and owner) and takes their programs on. owner names the client's home, so
// that the clients of other homes (the tests of other packages) never take each other's programs.
const sentinelArg = "__job"

// heldArg starts a command's shell held: this program again, which becomes the shell once its sentinel lets it go.
const heldArg = "__held"

// tellHook, set only by the tests of this package, runs in the sentinel after the shell's process started and before
// the sentinel tells the client its pid.
var tellHook func(shell int)

// serveSentinel serves as a command's sentinel, or as its shell while held, when this process was started as one, and
// then ends the process (a held shell becomes the shell).
func serveSentinel() {
	if len(os.Args) >= 5 && os.Args[1] == heldArg && os.Args[3] == "--" {
		os.Exit(held(os.Args[2], os.Args[4:]))
	}
	if len(os.Args) < 7 || os.Args[1] != sentinelArg || os.Args[4] != "--" {
		return
	}
	os.Exit(sentinel(os.Args[5:]))
}

// startHeld starts a command's shell held: this program again (sleutel-client __held <path> -- <shell> -c ...), which
// waits on its gate (fd 3) and then becomes the shell, the same process. A byte on let lets it go; let closed without one
// (the sentinel ended first) and it ends without running anything. The shell's pid is known, and can be told, before
// any of the command runs: before, a command that ended its sentinel before the sentinel told that pid (kill $PPID as
// its first line) was taken as ended at once, while it still ran.
func startHeld(command []string) (cmd *exec.Cmd, let *os.File, err error) {
	path, err := exec.LookPath(command[0])
	if err != nil {
		return nil, nil, err
	}
	gate, let, err := os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	defer gate.Close()
	cmd = exec.Command("/proc/self/exe", append([]string{heldArg, path, "--"}, command...)...)
	cmd.Stdout, cmd.Stderr, cmd.ExtraFiles = os.Stdout, os.Stderr, []*os.File{gate}
	if err := cmd.Start(); err != nil {
		let.Close()
		return nil, nil, err
	}
	return cmd, let, nil
}

// held is a command's shell until its sentinel lets it go: then it becomes the shell (path, with the arguments command).
func held(path string, command []string) int {
	gate := os.NewFile(3, "gate")
	var b [1]byte
	n, _ := gate.Read(b[:])
	gate.Close()
	if n != 1 {
		return 1 // the sentinel ended before it told the client of this shell: nothing runs
	}
	err := syscall.Exec(path, command, os.Environ())
	fmt.Fprintln(os.Stderr, "The command could not start: "+err.Error())
	return 126
}

func sentinel(command []string) int {
	syscall.CloseOnExec(3) // the status pipe is the sentinel's alone: the command never holds it
	status := os.NewFile(3, "status")
	if status == nil {
		return 2
	}
	unix.Prctl(unix.PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
	// Caught, not ignored: the shell starts with the usual handlers. The client ends the sentinel with SIGKILL, once
	// the programs of the command are gone.
	signal.Notify(make(chan os.Signal, 8), syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP, syscall.SIGQUIT)
	// The shell starts held, and runs only once the client was told its pid: a command that ends its sentinel at once
	// is still followed until its shell ends.
	cmd, let, err := startHeld(command)
	if err != nil {
		fmt.Fprintln(os.Stderr, "The command could not start: "+err.Error())
		fmt.Fprintln(status, "exit -1")
		return 1
	}
	if tellHook != nil {
		tellHook(cmd.Process.Pid)
	}
	fmt.Fprintf(status, "pid %d\n", cmd.Process.Pid)
	let.Write([]byte{1})
	let.Close()
	// The output is the command's from now on: the sentinel lets go of it, so that it ends when the command's programs
	// let go of it.
	if null, err := os.OpenFile(os.DevNull, os.O_RDWR, 0); err == nil {
		unix.Dup2(int(null.Fd()), 1)
		unix.Dup2(int(null.Fd()), 2)
		null.Close()
	}
	for {
		var ws unix.WaitStatus
		pid, err := unix.Wait4(-1, &ws, 0, nil)
		if err == unix.EINTR {
			continue
		}
		if err != nil {
			return 0 // nothing the command started runs any more
		}
		if pid == cmd.Process.Pid {
			code := ws.ExitStatus()
			if ws.Signaled() {
				code = 128 + int(ws.Signal())
			}
			fmt.Fprintf(status, "exit %d\n", code)
			status.Close()
		}
	}
}

// sentinelOf gives the job and the owner of a process that is the sentinel of a command, read from its arguments; ""
// when it is none.
func sentinelOf(pid int) (job, owner string) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return "", ""
	}
	a := strings.Split(string(b), "\x00")
	if len(a) < 6 || a[1] != sentinelArg || a[4] != "--" || !jobMark.MatchString(a[2]) {
		return "", ""
	}
	return a[2], a[3]
}
