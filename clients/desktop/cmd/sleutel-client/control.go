//go:build linux

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

// The running client listens on a socket that only this user can reach, for a second start (show the window) and for
// the command line, which can only narrow there too.
type request struct {
	Do   string   `json:"do"`
	Args []string `json:"args,omitempty"`
}

type reply struct {
	Line  string `json:"line,omitempty"` // a line of progress (pairing)
	Done  bool   `json:"done,omitempty"`
	Text  string `json:"text,omitempty"`
	Error string `json:"error,omitempty"`
}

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
		cred, err := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
		ok = err == nil && int(cred.Uid) == os.Getuid()
	})
	return ok
}

func serveOne(ctx context.Context, c *net.UnixConn, handle func(ctx context.Context, r request, line func(string)) (string, error)) {
	defer c.Close()
	if !sameUser(c) {
		return
	}
	var r request
	if json.NewDecoder(bufio.NewReader(c)).Decode(&r) != nil {
		return
	}
	enc := json.NewEncoder(c)
	text, err := handle(ctx, r, func(s string) { enc.Encode(reply{Line: s}) })
	out := reply{Done: true, Text: text}
	if err != nil {
		out.Error = err.Error()
	}
	enc.Encode(out)
}

var errNotRunning = errors.New("not running")

// call asks the running client; lines of progress go to line.
func call(path string, r request, line func(string)) (string, error) {
	c, err := net.DialTimeout("unix", path, 2*time.Second)
	if err != nil {
		return "", errNotRunning
	}
	defer c.Close()
	if err := json.NewEncoder(c).Encode(r); err != nil {
		return "", err
	}
	dec := json.NewDecoder(c)
	for {
		var out reply
		if err := dec.Decode(&out); err != nil {
			return "", errors.New("the running Sleutel client did not answer")
		}
		if out.Line != "" && line != nil {
			line(out.Line)
		}
		if out.Done {
			if out.Error != "" {
				return out.Text, errors.New(out.Error)
			}
			return out.Text, nil
		}
	}
}
