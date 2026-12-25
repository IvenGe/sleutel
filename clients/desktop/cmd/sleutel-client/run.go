//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
)

// run runs the client. A second start shows the first one's window and ends.
func run() error { return runWith(nil) }

func runWith(first func(ctx context.Context, c *core, line func(string))) error {
	c := newCore()
	lock, err := store.Lock(c.p)
	if errors.Is(err, store.ErrRunning) {
		if _, err := call(c.p.Socket, request{Do: "show"}, nil); err != nil {
			return errors.New("Sleutel client is already running, but it does not answer. End it, then start it again.")
		}
		fmt.Println("Sleutel client is already running. Its window was brought to the front.")
		return nil
	}
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := shell.Init(); err != nil {
		return err
	}
	shell.HideMemory()
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	if err := c.a.Start(ctx); err != nil {
		return err
	}
	quit := make(chan struct{})
	if err := listen(ctx, c.p.Socket, func(rctx context.Context, r request, line func(string)) (string, error) {
		return c.handle(rctx, r, line, quit)
	}); err != nil {
		return err
	}
	if !c.a.Paired() {
		c.notify.Notify(agent.NotPairedText)
	}
	go c.loop(ctx)
	if first != nil {
		go first(ctx, c, func(s string) { fmt.Println(s) })
	}
	select {
	case <-ctx.Done():
	case <-quit:
	}
	c.a.Quit()
	return nil
}

// handle answers the command line and a second start.
func (c *core) handle(ctx context.Context, r request, line func(string), quit chan struct{}) (string, error) {
	switch r.Do {
	case "show":
		c.window.Show()
		return "", nil
	case "terms":
		return c.termsChange(ctx, r.Args)
	case "terms-show":
		return c.termsText(), nil
	case "pause":
		return "Sleutel is paused on this computer. Resume it in the client's window.", c.a.Pause(terms.CommandLine)
	case "resume":
		return "", c.a.Resume(ctx, terms.CommandLine)
	case "pair":
		return c.pair(ctx, r.Args, line)
	case "unpair":
		return c.unpair(ctx), nil
	case "uninstall":
		text := c.uninstall(ctx)
		close(quit)
		return text, nil
	}
	return "", errors.New("unknown request")
}

// local runs a command-line request when no client runs: with the lock held, on the terms as they are kept.
func local(fn func(c *core) (string, error)) (string, error) {
	c := newCore()
	lock, err := store.Lock(c.p)
	if err != nil {
		return "", err
	}
	defer lock.Close()
	if err := c.a.Load(); err != nil {
		return "", err
	}
	return fn(c)
}

// either asks the running client, else does it here.
func either(r request, fn func(c *core) (string, error)) error {
	p := store.Default()
	text, err := call(p.Socket, r, func(s string) { fmt.Println(s) })
	if errors.Is(err, errNotRunning) {
		text, err = local(fn)
	}
	if text != "" {
		fmt.Println(text)
	}
	return err
}

func pairCommand(args []string) error {
	if len(args) == 0 {
		return errors.New("Usage: sleutel-client pair <the pairing link> [--name <a name for this computer>], or pair <address> <code> [--name <name>]")
	}
	p := store.Default()
	text, err := call(p.Socket, request{Do: "pair", Args: args}, func(s string) { fmt.Println(s) })
	if !errors.Is(err, errNotRunning) {
		if text != "" {
			fmt.Println(text)
		}
		return err
	}
	// No client runs: this one pairs, and then runs as the client.
	failed := make(chan error, 1)
	err = runWith(func(ctx context.Context, c *core, line func(string)) {
		text, err := c.pair(ctx, args, line)
		if err != nil {
			failed <- err
			syscall.Kill(os.Getpid(), syscall.SIGTERM)
			return
		}
		line(text)
	})
	select {
	case e := <-failed:
		return e
	default:
	}
	return err
}

func pauseCommand() error {
	return either(request{Do: "pause"}, func(c *core) (string, error) {
		return "Sleutel is paused on this computer. Resume it in the client's window.", c.a.Pause(terms.CommandLine)
	})
}

func resumeCommand() error {
	return either(request{Do: "resume"}, func(c *core) (string, error) { return "", c.a.Resume(context.Background(), terms.CommandLine) })
}

func unpairCommand() error {
	return either(request{Do: "unpair"}, func(c *core) (string, error) { return c.unpair(context.Background()), nil })
}

func uninstallCommand() error {
	return either(request{Do: "uninstall"}, func(c *core) (string, error) { return c.uninstall(context.Background()), nil })
}
