//go:build linux || windows || darwin

// The running client listens on a socket that only this person can reach (DESIGN device-control §2.8): for a second
// start, which brings its window to the front, and for the command line, which can only narrow there too. How the
// socket is made and how its other end is checked is per system (control_linux.go, control_windows.go).
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"time"
)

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
