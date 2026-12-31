//go:build linux || darwin

// The socket of the Linux and Mac clients: a Unix socket made with no access for others (umask 0177), whose other end
// must be this user (peerUID: SO_PEERCRED on Linux, LOCAL_PEERCRED on macOS).
package main

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

// It gives what ends the listening and removes the socket, for the end of the run: done there, before the run
// returns, as a goroutine would not be once the process ends.
func listen(ctx context.Context, path string, handle func(ctx context.Context, r request, line func(string)) (string, error)) (func(), error) {
	os.MkdirAll(filepath.Dir(path), 0o700)
	if c, err := net.DialTimeout("unix", path, time.Second); err == nil {
		c.Close()
		return nil, errors.New("another Sleutel client answers at " + path)
	}
	os.Remove(path)
	old := unix.Umask(0o177)
	l, err := net.Listen("unix", path)
	unix.Umask(old)
	if err != nil {
		return nil, err
	}
	os.Chmod(path, 0o600)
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

// sameUser says whether the other end of the socket is this user.
func sameUser(c *net.UnixConn) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	ok := false
	raw.Control(func(fd uintptr) {
		uid, err := peerUID(int(fd))
		ok = err == nil && uid == os.Getuid()
	})
	return ok
}
