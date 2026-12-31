// Commands on Windows (DESIGN device-control §6.3): PowerShell by default, or pwsh, or cmd /c (winshell.go), each in a
// job object of its own that ends every program in it when it is closed and lets none leave it. The command starts
// suspended and runs only once it is in its job, so that no program of it starts outside. At the limit, at Stop and
// when ctx ends, the job is closed; when the command ends, what still runs in its job is counted (left), followed,
// and ended by End them and the stop key, or when the client ends (the job's last handle closes with it).
package shell

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// A Runner runs the commands of jobs.
type Runner struct {
	Shell   string // the setting Commands run in: "" or powershell, pwsh, cmd, or one of these at a whole path
	Workdir string // where commands start; empty: %USERPROFILE%\Sleutel
	Home    string // empty: the person's home folder
	// OnEscape is never told on Windows: no program can leave its command's job.
	OnEscape func(job string)

	mu      sync.Mutex
	running map[string]*winJob // the jobs whose command runs now
	left    map[string]*winJob // the jobs whose command ended while programs still ran in them
}

type winJob struct {
	id   string
	h    windows.Handle // the job object; closed, it ends what is in it
	stop chan struct{}
	once sync.Once
}

var (
	ntdll           = windows.NewLazySystemDLL("ntdll.dll")
	ntResumeProcess = ntdll.NewProc("NtResumeProcess")
)

func (r *Runner) home() string {
	if r.Home != "" {
		return r.Home
	}
	h, _ := os.UserHomeDir()
	return h
}

// ShellPath is the shell commands run in.
func (r *Runner) ShellPath() string { return WindowsShellPath(r.Shell, os.Getenv) }

// Dir is the working folder, ~ written out.
func (r *Runner) Dir() string {
	w := r.Workdir
	if w == "" {
		w = "~/Sleutel"
	}
	if w == "~" || strings.HasPrefix(w, "~/") || strings.HasPrefix(w, `~\`) {
		w = filepath.Join(r.home(), w[1:])
	}
	return filepath.Clean(w)
}

// newJob makes a job object with jobLimitFlags.
func newJob() (windows.Handle, error) {
	h, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	info.BasicLimitInformation.LimitFlags = jobLimitFlags()
	if _, err := windows.SetInformationJobObject(h, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(h)
		return 0, err
	}
	return h, nil
}

// members gives the processes in a job now, by pid.
func members(h windows.Handle) []uint32 {
	const max = 1024
	buf := make([]uintptr, 2+max)
	if err := windows.QueryInformationJobObject(h, windows.JobObjectBasicProcessIdList, uintptr(unsafe.Pointer(&buf[0])), uint32(len(buf))*uint32(unsafe.Sizeof(buf[0])), nil); err != nil {
		return nil
	}
	// JOBOBJECT_BASIC_PROCESS_ID_LIST: two ULONGs (assigned, in the list), then the ids as ULONG_PTRs.
	head := (*[2]uint32)(unsafe.Pointer(&buf[0]))
	n := min(int(head[1]), max)
	ids := unsafe.Slice((*uintptr)(unsafe.Add(unsafe.Pointer(&buf[0]), 8)), n)
	out := make([]uint32, 0, n)
	for _, id := range ids {
		out = append(out, uint32(id))
	}
	return out
}

// imageOf is a process's program, by its whole path; "" when it cannot be read.
func imageOf(pid uint32) string {
	p, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(p)
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n := uint32(len(buf))
	if windows.QueryFullProcessImageName(p, 0, &buf[0], &n) != nil {
		return ""
	}
	return windows.UTF16ToString(buf[:n])
}

// programs gives the programs of a job that count as left running: every member but its console hosts (leftOf).
func programs(id string, h windows.Handle) []Program {
	var out []Program
	for _, pid := range members(h) {
		im := imageOf(pid)
		if leftOf([]string{im}) == 0 && im != "" {
			continue
		}
		out = append(out, Program{Pid: int(pid), Job: id, Name: strings.TrimSuffix(filepath.Base(im), ".exe")})
	}
	return out
}

// Run runs a command and gives its result. It ends at its limit, at Stop, or when ctx ends, with every program it
// started.
func (r *Runner) Run(ctx context.Context, s Spec) Result {
	t0 := time.Now()
	dir := r.Dir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Result{Text: "The working folder " + dir + " could not be made: " + err.Error(), Exit: -1}
	}
	jh, err := newJob()
	if err != nil {
		return Result{Text: "The command could not start: no job object for it (" + err.Error() + "), so it was not run.", Exit: -1}
	}
	sh := r.ShellPath()
	cmd := exec.Command(sh)
	cmd.Dir = dir
	cmd.Env = windowsEnvironment(os.Environ())
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: WindowsCommandLine(sh, s.Command), CreationFlags: windows.CREATE_SUSPENDED | windows.CREATE_NO_WINDOW, HideWindow: true}
	pr, pw, err := os.Pipe()
	if err != nil {
		windows.CloseHandle(jh)
		return Result{Text: err.Error(), Exit: -1}
	}
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		pr.Close()
		pw.Close()
		windows.CloseHandle(jh)
		return Result{Text: "The command could not start: " + err.Error(), Exit: -1}
	}
	pw.Close()
	// Into its job before it runs a single instruction; a command that cannot be put there is ended unrun.
	if err := enter(jh, uint32(cmd.Process.Pid)); err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		pr.Close()
		windows.CloseHandle(jh)
		return Result{Text: "The command could not start in a job of its own (" + err.Error() + "), so it was not run.", Exit: -1}
	}
	j := &winJob{id: s.Job, h: jh, stop: make(chan struct{})}
	r.mu.Lock()
	if r.running == nil {
		r.running, r.left = map[string]*winJob{}, map[string]*winJob{}
	}
	r.running[s.Job] = j
	r.mu.Unlock()
	defer func() { r.mu.Lock(); delete(r.running, s.Job); r.mu.Unlock() }()

	col := &collector{}
	var colMu sync.Mutex
	eof := make(chan struct{})
	go func() {
		buf := make([]byte, 32<<10)
		for {
			n, err := pr.Read(buf)
			if n > 0 {
				colMu.Lock()
				col.Write(buf[:n])
				colMu.Unlock()
			}
			if err != nil {
				break
			}
		}
		close(eof)
	}()
	exited := make(chan int, 1)
	go func() { cmd.Wait(); exited <- cmd.ProcessState.ExitCode() }()

	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	res := Result{}
	select {
	case res.Exit = <-exited:
	case <-timer.C:
		res.TimedOut = true
	case <-j.stop:
		res.Stopped = true
	case <-ctx.Done():
		res.Stopped = true
	}
	if res.TimedOut || res.Stopped {
		windows.TerminateJobObject(jh, 1)
		select {
		case res.Exit = <-exited:
		case <-time.After(2 * time.Second):
			res.Exit = -1
		}
	}
	res.Ms = max(time.Since(t0).Milliseconds(), 1)
	select {
	case <-eof:
	case <-time.After(150 * time.Millisecond): // a program left running holds the output open
	}
	pr.Close()
	<-eof
	colMu.Lock()
	res.Text, res.Clipped, res.Binary, res.Hidden = col.result(s.Hide, s.HideTail)
	colMu.Unlock()
	if res.TimedOut || res.Stopped {
		windows.CloseHandle(jh)
		return res
	}
	// What still runs in the job is left running: counted, and followed until it ends or is ended.
	time.Sleep(50 * time.Millisecond) // the console host of the shell ends just after it
	res.Left = len(programs(s.Job, jh))
	r.mu.Lock()
	if res.Left > 0 {
		r.left[s.Job] = j
	} else {
		windows.CloseHandle(jh)
	}
	r.mu.Unlock()
	return res
}

// enter puts a suspended process in its job, then lets it run.
func enter(job windows.Handle, pid uint32) error {
	p, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|windows.PROCESS_SUSPEND_RESUME|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(p)
	if err := windows.AssignProcessToJobObject(job, p); err != nil {
		return err
	}
	if st, _, _ := ntResumeProcess.Call(uintptr(p)); st != 0 {
		return errors.New("the command could not be resumed")
	}
	return nil
}

// Stop ends a running job (the page's Stop). It says whether that job was running.
func (r *Runner) Stop(id string) bool {
	r.mu.Lock()
	j := r.running[id]
	r.mu.Unlock()
	if j == nil {
		return false
	}
	j.once.Do(func() { close(j.stop) })
	return true
}

// Running says whether a job runs now.
func (r *Runner) Running() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.running) > 0
}

// Left lists the programs that commands left running and that still run; a job with none left is closed.
func (r *Runner) Left() []Program {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Program
	for id, j := range r.left {
		ps := programs(id, j.h)
		if len(ps) == 0 {
			windows.CloseHandle(j.h)
			delete(r.left, id)
			continue
		}
		out = append(out, ps...)
	}
	sort.Slice(out, func(a, b int) bool { return out[a].Pid < out[b].Pid })
	return out
}

// EndLeft ends every program that commands left running (End them, in the tray): their jobs are closed. It gives how
// many it ended.
func (r *Runner) EndLeft() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for id, j := range r.left {
		n += len(programs(id, j.h))
		windows.TerminateJobObject(j.h, 1)
		windows.CloseHandle(j.h)
		delete(r.left, id)
	}
	return n
}

// StopAll is the stop key's part here: it ends every running command and every program that commands left running.
// It gives how many programs it ended.
func (r *Runner) StopAll() int {
	r.mu.Lock()
	n := 0
	for id, j := range r.running {
		n += len(programs(id, j.h))
		windows.TerminateJobObject(j.h, 1)
		j.once.Do(func() { close(j.stop) })
	}
	r.mu.Unlock()
	return n + r.EndLeft()
}

// Adopt and AdoptLeft take on nothing on Windows: the programs of an earlier run's commands ended with it, when the
// last handle of their jobs closed.
func (r *Runner) Adopt(string)   {}
func (r *Runner) AdoptLeft() int { return 0 }

// Program is the file a command's first word runs, as its shell finds it (lookWindows), and whether commands can
// change that file (changeableWindows, asking Windows as the person whether they may write it or a folder above it).
func (r *Runner) Program(word string) (path string, changeable bool) {
	fam := WindowsFamily(r.ShellPath())
	ext := strings.Split(os.Getenv("PATHEXT"), ";")
	if os.Getenv("PATHEXT") == "" {
		ext = []string{".COM", ".EXE", ".BAT", ".CMD"}
	}
	isFile := func(p string) bool { fi, err := os.Stat(p); return err == nil && fi.Mode().IsRegular() }
	path = lookWindows(word, r.Dir(), filepath.SplitList(os.Getenv("PATH")), ext, fam, isFile)
	if path == "" {
		return "", false
	}
	return path, changeableWindows(path, r.home(), r.Dir(), mayWrite)
}

// mayWrite asks Windows whether this process, as the person, may change a file (write or delete it) or put a file in a
// folder: it opens it for that right alone, without changing anything. A file in use counts as one it may change.
func mayWrite(p string) bool {
	fi, err := os.Stat(p)
	if err != nil {
		return false
	}
	name, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return false
	}
	rights := []uint32{windows.FILE_WRITE_DATA, windows.DELETE}
	flags := uint32(0)
	if fi.IsDir() {
		rights = []uint32{0x2 /* FILE_ADD_FILE */, 0x4 /* FILE_ADD_SUBDIRECTORY */, 0x40 /* FILE_DELETE_CHILD */}
		flags = windows.FILE_FLAG_BACKUP_SEMANTICS
	}
	for _, right := range rights {
		h, err := windows.CreateFile(name, right, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, flags, 0)
		if err == nil {
			windows.CloseHandle(h)
			return true
		}
		if errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
			return true
		}
	}
	return false
}

// Init and HideMemory are the Linux client's sentinel of a command and its hidden memory; the job object does the
// sentinel's work here.
func Init() error       { return nil }
func HideMemory() error { return nil }
