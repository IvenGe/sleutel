//go:build darwin

// How the Mac client starts a command's shell (DESIGN device-control §6.4): posix_spawn, through purego, as the leader
// of a process group of its own, with its signals set back to their defaults, nothing to read and its output on the
// client's pipe, and with its responsibility disclaimed (responsibility_spawnattrs_setdisclaim): macOS then counts the
// command, not Sleutel client, as the program that asks for the screen, the keyboard or a folder, and asks the person
// about it for itself. That the call took is not taken on trust: once at the start (a short program) and after every
// command's start the client asks macOS which program is responsible for it (responsibility_get_pid_responsible_for_pid),
// and a command that is not responsible for itself turns the Terms page's line to the client's rights (Disclaim). Where
// this macOS has no such call, the shell starts with fork and exec, in a group of its own, and the Terms page says
// commands can use the client's rights.
package shell

import (
	"errors"
	"os"
	"runtime"
	"strings"
	"syscall"

	"github.com/ebitengine/purego"
)

// The flags of posix_spawnattr_setflags (spawn.h).
const (
	posixSpawnSetPgroup      = 0x0002
	posixSpawnSetSigdef      = 0x0004
	posixSpawnSetSigmask     = 0x0008
	posixSpawnCloexecDefault = 0x4000
)

type spawnCalls struct {
	attrInit, attrDestroy func(attr *uintptr) int32
	attrSetflags          func(attr *uintptr, flags int16) int32
	attrSetpgroup         func(attr *uintptr, pgroup int32) int32
	attrSetsigmask        func(attr *uintptr, mask *uint32) int32
	attrSetsigdefault     func(attr *uintptr, mask *uint32) int32
	faInit, faDestroy     func(fa *uintptr) int32
	faAdddup2             func(fa *uintptr, fd, newfd int32) int32
	faAddopen             func(fa *uintptr, fd int32, path string, oflag int32, mode uint16) int32
	faAddchdir            func(fa *uintptr, path string) int32
	spawn                 func(pid *int32, path string, fa *uintptr, attr *uintptr, argv **byte, envp **byte) int32
	disclaim              func(attr *uintptr, disclaim int32) int32
	responsible           func(pid int32) int32 // nil where this macOS cannot say which program answers for another
}

// A spawner starts shells, and says whether it disclaims their responsibility.
type spawner struct {
	spawn    func(path string, argv, env []string, dir string, out *os.File) (int, error)
	disclaim *Disclaim
}

// newSpawner starts shells with posix_spawn and their responsibility disclaimed where macOS can, else with fork and
// exec; onLost is told once when macOS shows that a command does not answer for itself.
func newSpawner(onLost func()) spawner {
	c, err := loadSpawn()
	if err != nil {
		return spawner{spawn: forkSpawn, disclaim: NewDisclaim(false, nil)}
	}
	d := NewDisclaim(true, onLost)
	checked := func(path string, argv, env []string, dir string, out *os.File) (int, error) {
		pid, err := c.posixSpawn(path, argv, env, dir, out)
		if err == nil && c.responsible != nil {
			d.Saw(pid, int(c.responsible(int32(pid))))
		}
		return pid, err
	}
	c.probe(checked)
	return spawner{spawn: checked, disclaim: d}
}

// probe starts a short program the way commands start, so that the Terms page's line is right before the first
// command; it ends it at once.
func (c *spawnCalls) probe(spawn func(path string, argv, env []string, dir string, out *os.File) (int, error)) {
	null, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
	if err != nil {
		return
	}
	defer null.Close()
	pid, err := spawn("/bin/sleep", []string{"sleep", "5"}, []string{"PATH=/usr/bin:/bin"}, "/", null)
	if err != nil {
		return
	}
	syscall.Kill(pid, syscall.SIGKILL)
	var ws syscall.WaitStatus
	syscall.Wait4(pid, &ws, 0, nil)
}

// loadSpawn finds posix_spawn and responsibility_spawnattrs_setdisclaim in libSystem, and proves the second takes an
// attribute before it is relied on.
func loadSpawn() (*spawnCalls, error) {
	lib, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return nil, err
	}
	c := &spawnCalls{}
	for name, fn := range map[string]any{
		"posix_spawnattr_init": &c.attrInit, "posix_spawnattr_destroy": &c.attrDestroy, "posix_spawnattr_setflags": &c.attrSetflags,
		"posix_spawnattr_setpgroup": &c.attrSetpgroup, "posix_spawnattr_setsigmask": &c.attrSetsigmask,
		"posix_spawnattr_setsigdefault": &c.attrSetsigdefault, "posix_spawn_file_actions_init": &c.faInit,
		"posix_spawn_file_actions_destroy": &c.faDestroy, "posix_spawn_file_actions_adddup2": &c.faAdddup2,
		"posix_spawn_file_actions_addopen": &c.faAddopen, "posix_spawn_file_actions_addchdir_np": &c.faAddchdir,
		"posix_spawn": &c.spawn, "responsibility_spawnattrs_setdisclaim": &c.disclaim,
	} {
		sym, err := purego.Dlsym(lib, name)
		if err != nil || sym == 0 {
			return nil, errors.New(name + " is not in this macOS")
		}
		purego.RegisterFunc(fn, sym)
	}
	if sym, err := purego.Dlsym(lib, "responsibility_get_pid_responsible_for_pid"); err == nil && sym != 0 {
		purego.RegisterFunc(&c.responsible, sym)
	}
	var attr uintptr
	if rc := c.attrInit(&attr); rc != 0 {
		return nil, syscall.Errno(rc)
	}
	defer c.attrDestroy(&attr)
	if rc := c.disclaim(&attr, 1); rc != 0 {
		return nil, syscall.Errno(rc)
	}
	return c, nil
}

// cstrings are NUL-ended copies of ss and the list of them that ends in nil, as argv and envp are.
func cstrings(ss []string) ([]*byte, [][]byte, error) {
	bufs := make([][]byte, len(ss))
	ptrs := make([]*byte, len(ss)+1)
	for i, s := range ss {
		if strings.IndexByte(s, 0) >= 0 {
			return nil, nil, errors.New("a NUL character in an argument or the environment")
		}
		bufs[i] = append([]byte(s), 0)
		ptrs[i] = &bufs[i][0]
	}
	return ptrs, bufs, nil
}

func (c *spawnCalls) posixSpawn(path string, argv, env []string, dir string, out *os.File) (int, error) {
	argp, argb, err := cstrings(argv)
	if err != nil {
		return 0, err
	}
	envp, envb, err := cstrings(env)
	if err != nil {
		return 0, err
	}
	var attr, fa uintptr
	if rc := c.attrInit(&attr); rc != 0 {
		return 0, syscall.Errno(rc)
	}
	defer c.attrDestroy(&attr)
	if rc := c.faInit(&fa); rc != 0 {
		return 0, syscall.Errno(rc)
	}
	defer c.faDestroy(&fa)
	none, all := uint32(0), ^uint32(0)
	fd := int32(out.Fd())
	for _, rc := range []int32{
		c.attrSetflags(&attr, posixSpawnSetPgroup|posixSpawnSetSigdef|posixSpawnSetSigmask|posixSpawnCloexecDefault),
		c.attrSetpgroup(&attr, 0), // a group of its own, led by the shell
		c.attrSetsigmask(&attr, &none),
		c.attrSetsigdefault(&attr, &all),
		c.disclaim(&attr, 1),
		c.faAddopen(&fa, 0, os.DevNull, syscall.O_RDONLY, 0),
		c.faAdddup2(&fa, fd, 1),
		c.faAdddup2(&fa, fd, 2),
		c.faAddchdir(&fa, dir),
	} {
		if rc != 0 {
			return 0, syscall.Errno(rc)
		}
	}
	var pid int32
	rc := c.spawn(&pid, path, &fa, &attr, &argp[0], &envp[0])
	runtime.KeepAlive(argb)
	runtime.KeepAlive(envb)
	runtime.KeepAlive(out)
	if rc != 0 {
		return 0, syscall.Errno(rc)
	}
	return int(pid), nil
}

// forkSpawn starts the shell with fork and exec, in a group of its own: where macOS has no way to disclaim.
func forkSpawn(path string, argv, env []string, dir string, out *os.File) (int, error) {
	null, err := os.Open(os.DevNull)
	if err != nil {
		return 0, err
	}
	defer null.Close()
	return syscall.ForkExec(path, argv, &syscall.ProcAttr{Dir: dir, Env: env, Files: []uintptr{null.Fd(), out.Fd(), out.Fd()},
		Sys: &syscall.SysProcAttr{Setpgid: true}})
}
