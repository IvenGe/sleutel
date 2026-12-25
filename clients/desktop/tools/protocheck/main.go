// Command protocheck drives the client's protocol package for test/client/proto.test.js, so that the server's side
// checks what the Go client signs and sends. It is a tool of the tests and is never released.
//
//	protocheck sign <canonical.json>   the texts of the vectors, each signed with a key made now
//	protocheck run <url> <code>        pair, wait for the confirm, answer every job, make a new key once, end when unpaired
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sync"

	"sleutel/client/internal/app"
	"sleutel/client/internal/proto"
)

func main() {
	if len(os.Args) < 3 {
		fmt.Fprintln(os.Stderr, "protocheck sign <canonical.json> | run <url> <code>")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "sign":
		sign(os.Args[2])
	case "run":
		run(os.Args[2], os.Args[3])
	}
}

func sign(file string) {
	var v struct {
		Request []struct {
			Name, Origin, Device, Method, Path, Nonce, Run, Body string
			Time                                                 int64
		}
		Pair   []struct{ Name, Origin, Code string }
		Rotate []struct{ Name, Origin, Device string }
	}
	b, err := os.ReadFile(file)
	must(err)
	must(json.Unmarshal(b, &v))
	type out struct{ Name, Text, Key, Sig, Check string }
	var all []out
	add := func(name string, text func(key string) string) {
		k, err := proto.NewKey()
		must(err)
		t := text(k.Public())
		sig, err := k.Sign(t)
		must(err)
		check, _ := proto.CheckCode(k.Public())
		all = append(all, out{name, t, k.Public(), sig, check})
	}
	for _, r := range v.Request {
		add(r.Name, func(string) string {
			return proto.RequestText(r.Origin, r.Device, r.Method, r.Path, r.Time, r.Nonce, r.Run, proto.BodySha([]byte(r.Body)))
		})
	}
	for _, p := range v.Pair {
		add(p.Name, func(key string) string { return proto.PairText(p.Origin, p.Code, key) })
	}
	for _, r := range v.Rotate {
		add(r.Name, func(key string) string { return proto.RotateText(r.Origin, r.Device, key) })
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	type js struct {
		Name  string `json:"name"`
		Text  string `json:"text"`
		Key   string `json:"key"`
		Sig   string `json:"sig"`
		Check string `json:"check"`
	}
	var list []js
	for _, a := range all {
		list = append(list, js(a))
	}
	must(enc.Encode(list))
}

type handler struct {
	c       *proto.Client
	once    sync.Once
	ctx     context.Context
	running sync.WaitGroup
}

func (h *handler) Report() any {
	return map[string]any{"terms": map[string]string{"commands": "ask", "input": "off", "files": "off", "screen": "off"}, "shell": "bash", "workdir": "~/Sleutel", "can": []string{"commands"}}
}
func (h *handler) Cancel([]string)       {}
func (h *handler) Restarted(string)      {}
func (h *handler) Revoked()              { fmt.Println("revoked") }
func (h *handler) Cloned()               { fmt.Println("cloned") }
func (h *handler) Connected(bool, error) {}
func (h *handler) Jobs(jobs []proto.Job) {
	for _, j := range jobs {
		once := "once"
		_, err := h.c.Post(h.ctx, proto.Result{Job: j.ID, Status: "done", Decision: &once, Output: &proto.Output{Text: "go: " + j.Act.Command, Exit: 0, Ms: 1}})
		if err != nil {
			fmt.Fprintln(os.Stderr, "result:", err)
		}
		h.once.Do(func() {
			if err := h.c.Rotate(h.ctx); err != nil {
				fmt.Fprintln(os.Stderr, "rotate:", err)
				return
			}
			fmt.Println("rotated")
		})
	}
}

func run(url, code string) {
	ctx := context.Background()
	k, err := proto.NewKey()
	must(err)
	p, err := proto.Pair(ctx, nil, url, proto.Pairing{Code: code, Name: "Laptop", OS: "linux", OSText: "Linux", Client: app.Version, Can: []string{"commands"}}, k)
	if err != nil {
		fmt.Fprintln(os.Stderr, proto.Text(err, url))
		os.Exit(1)
	}
	first, _ := json.Marshal(map[string]any{"id": p.Device, "check": p.Check, "now": p.Now})
	fmt.Println(string(first))
	c := proto.NewClient(p.Origin, p.Device, k, nil)
	c.Base = url
	must(c.WaitConfirm(ctx))
	fmt.Println("paired")
	h := &handler{c: c, ctx: ctx}
	l := &proto.Loop{C: c, H: h}
	if err := l.Run(ctx); err != proto.ErrRevoked {
		fmt.Fprintln(os.Stderr, "the loop ended:", err)
		os.Exit(1)
	}
}

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
