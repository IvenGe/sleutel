// The socket of the Windows client (DESIGN device-control §2.8, §6.3): a Unix socket (Windows 10 1803 and later) in
// %LOCALAPPDATA%\Sleutel client, a folder of the person's alone, whose other end must be a process of this same user
// (its process id from SIO_AF_UNIX_GETPEERPID, then that process's token).
package main

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// sioAFUnixGetPeerPID is _WSAIOR(IOC_VENDOR, 256): the process id at the other end of a Unix socket.
const sioAFUnixGetPeerPID = 0x58000100

// It gives what ends the listening and removes the socket, for the end of the run.
func listen(ctx context.Context, path string, handle func(ctx context.Context, r request, line func(string)) (string, error)) (func(), error) {
	if path == "" {
		return nil, errors.New("the client's folder in LOCALAPPDATA is not known")
	}
	os.MkdirAll(filepath.Dir(path), 0o700)
	if c, err := net.DialTimeout("unix", path, time.Second); err == nil {
		c.Close()
		return nil, errors.New("another Sleutel client answers at " + path)
	}
	os.Remove(path)
	l, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	var once sync.Once
	end := func() { once.Do(func() { l.Close(); os.Remove(path) }) }
	go func() { <-ctx.Done(); end() }()
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go serveOne(ctx, c.(*net.UnixConn), handle)
		}
	}()
	return end, nil
}

// userOf is the SID of a process's user, as a string.
func userOf(pid uint32) (string, error) {
	p, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(p)
	var t windows.Token
	if err := windows.OpenProcessToken(p, windows.TOKEN_QUERY, &t); err != nil {
		return "", err
	}
	defer t.Close()
	u, err := t.GetTokenUser()
	if err != nil {
		return "", err
	}
	return u.User.Sid.String(), nil
}

// sameUser says whether the other end of the socket is a process of this user; one whose user cannot be read is not.
func sameUser(c *net.UnixConn) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	own, err := userOf(windows.GetCurrentProcessId())
	if err != nil {
		return false
	}
	ok := false
	raw.Control(func(fd uintptr) {
		var pid, n uint32
		if windows.WSAIoctl(windows.Handle(fd), sioAFUnixGetPeerPID, nil, 0, (*byte)(unsafe.Pointer(&pid)), 4, &n, nil, 0) != nil || pid == 0 {
			return
		}
		peer, err := userOf(pid)
		ok = err == nil && peer == own
	})
	return ok
}
