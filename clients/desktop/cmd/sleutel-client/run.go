//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/fallback"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/ui/tray"
)

// run runs the client. A second start shows the first one's window and ends.
func run() error { return runWith(nil) }

// afterStart is set by the test hook of a test build only.
var afterStart func(ctx context.Context, c *core)

// firstRunMark says the person went past the first-run screen once.
func firstRunMark(p store.Paths) string { return filepath.Join(p.State, "first-run-seen") }

func runWith(first func(ctx context.Context, c *core, line func(string))) error {
	p := store.Default()
	lock, err := store.Lock(p)
	if errors.Is(err, store.ErrRunning) {
		if _, err := call(p.Socket, request{Do: "show"}, nil); err != nil {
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
	d := newDesk(fallback.IsTerminal(os.Stdin))
	defer d.close()
	c := newCore(d)
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	// The first-run screen, before anything else (§1.2). Where the client can show no window at all, its text goes to
	// the terminal, and the screen comes at the first start that can show it.
	if _, err := os.Stat(firstRunMark(p)); err != nil && d.windows == "none" {
		title, lines := agent.FirstRun()
		fmt.Fprintln(os.Stderr, title+"\n"+strings.Join(lines, "\n"))
	} else if err != nil {
		title, lines := agent.FirstRun()
		if !c.asker.Confirm(ctx, ui.Confirmation{Title: title, Lines: lines, Yes: "Go on", No: "Quit"}) {
			return errors.New("Sleutel client was not started: Quit was chosen, or nobody answered its first window.")
		}
		os.MkdirAll(p.State, 0o700)
		os.WriteFile(firstRunMark(p), []byte(time.Now().Format(time.RFC3339)+"\n"), 0o600)
	}
	c.mu.Lock()
	c.setUp = true
	c.mu.Unlock()
	if err := c.a.Start(ctx); err != nil {
		return err
	}
	c.desktopFiles(c.a.State().Terms.Settings.StartAtSignIn)
	c.page = localui.New(c.a, c.asker, localui.Actions{Pair: c.pairFromPage, PairingLine: c.pairingLine, Unpair: c.unpair, Remove: c.removeNow,
		Rotate: c.rotate, Notes: c.notes()})
	if err := c.page.Listen(); err != nil {
		return err
	}
	defer c.page.Close()
	if d.stopKey != nil {
		if err := d.stopKey(c.a.StopKey); err != nil {
			c.stopKeyOK = err
			c.notify.Notify("The stop key Ctrl+Alt+Shift+Esc is taken by another program, so it does not stop Sleutel here. Stop Sleutel in the tray menu instead.")
		}
	}
	var tr *tray.Tray
	if d.tray != nil {
		tr, err = d.tray(c.menu, c.openTerms)
		c.noTray = err != nil
	} else {
		c.noTray = true
	}
	c.page.Do.Notes = c.notes()
	endSocket, err := listen(ctx, c.p.Socket, func(rctx context.Context, r request, line func(string)) (string, error) {
		return c.handle(rctx, r, line)
	})
	if err != nil {
		return err
	}
	defer endSocket()
	if !c.a.Paired() {
		c.notify.Notify(agent.NotPairedText)
	}
	go c.loop(ctx)
	go c.watchStatus(ctx, tr)
	if afterStart != nil {
		afterStart(ctx, c)
	}
	if first != nil {
		go first(ctx, c, func(s string) { fmt.Println(s) })
	} else if !c.a.Paired() {
		c.openTerms() // the Terms page pairs too
	}
	// The run ends as Quit ends it also when the X server of the session goes away: a client on a dead display can
	// neither ask nor see, and the next session's autostart must find no client running that answers for it.
	select {
	case <-ctx.Done():
	case <-c.quit:
	case <-d.gone:
	}
	c.a.Quit()
	return nil
}

// notes are the lines of this computer that the Terms page shows.
func (c *core) notes() []string {
	var out []string
	if c.desk.x11 {
		out = append(out, "This desktop (X11) lets any program see and type; only this client's terms protect you here.")
	}
	switch c.desk.windows {
	case "zenity":
		out = append(out, "This desktop has no X server for the client's own window, so its questions are asked with zenity.")
	case "terminal":
		out = append(out, "This computer has no window the client can draw, so its questions are asked in the terminal it runs in.")
	case "none":
		out = append(out, "This computer has no window the client can draw and no terminal it runs in, so every question is answered No. Start the client in a terminal, or on a desktop with an X server.")
	}
	if c.noTray {
		out = append(out, tray.ErrNoTray.Error())
	}
	if c.stopKeyOK != nil {
		out = append(out, "Another program holds Ctrl+Alt+Shift+Esc, so the stop key does not work here; stop Sleutel in the tray menu.")
	}
	if t := store.KeyringText(c.st.Keyring); t != "" {
		out = append(out, t)
	}
	return out
}

// openTerms opens the Terms page in the browser, with an address that works once.
func (c *core) openTerms() {
	if c.page == nil {
		return
	}
	if err := c.desk.open(c.page.NewAddress()); err != nil {
		c.notify.Notify("The Terms page could not be opened: " + err.Error())
	}
}

// stateOf reads the tray's line as the icon's state (§1.8).
func stateOf(status string) tray.State {
	switch {
	case strings.Contains(status, "paused"), strings.Contains(status, "not connected"):
		return tray.Off
	case strings.Contains(status, "asking"), strings.Contains(status, "still running"):
		return tray.Asking
	case strings.Contains(status, "running a command"):
		return tray.Acting
	}
	return tray.Idle
}

// watchStatus keeps the tray's line as the client is; with no tray, it says when the client connects (§1.8).
func (c *core) watchStatus(ctx context.Context, tr *tray.Tray) {
	last := ""
	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		s := c.a.Status()
		if s == last {
			continue
		}
		if tr != nil {
			tr.SetStatus(s, stateOf(s))
		} else if strings.HasPrefix(s, "Sleutel client: connected to ") && (last == "" || strings.Contains(last, "not connected")) {
			c.notify.Notify(s)
		}
		c.notify.Status(s)
		last = s
	}
}

// menu is the tray's menu as it is now (§1.8). Any program can click a menu, so Resume and Unpair ask the client's own
// window first; Stop and pause only narrows.
func (c *core) menu() []tray.Item {
	ctx := context.Background()
	st := c.a.State()
	var items []tray.Item
	if st.Terms.Terms.Paused {
		items = append(items, tray.Item{Label: "Resume…", On: func() {
			if err := c.a.Resume(ctx, terms.Tray); err != nil && !errors.Is(err, agent.ErrNotChanged) {
				c.notify.Notify(err.Error())
			}
		}})
	} else {
		items = append(items, tray.Item{Label: "Stop and pause", On: c.a.StopKey})
	}
	items = append(items, tray.Item{Label: "What Sleutel did", On: c.openTerms}, tray.Item{Label: "Terms…", On: c.openTerms})
	if st.Pairing != nil {
		items = append(items, tray.Item{Label: "Unpair…", On: func() {
			if c.confirmUnpair(ctx, false) {
				c.notify.Notify(c.unpair(ctx))
			}
		}})
	}
	items = append(items, tray.Item{Label: "Unpair and remove…", On: func() {
		if c.confirmUnpair(ctx, true) {
			c.notify.Notify(c.removeNow(ctx))
		}
	}}, tray.Item{Label: "Quit", On: c.stop})
	if n := c.a.LeftRunning(); n > 0 {
		label := "1 program from Sleutel commands is still running"
		if n > 1 {
			label = fmt.Sprintf("%d programs from Sleutel commands are still running", n)
		}
		items = append(items, tray.Item{Label: label, Children: []tray.Item{{Label: "End them", On: func() { c.a.EndLeft(terms.Tray) }}}})
	}
	return items
}

// confirmUnpair asks the client's own window before an unpair from the Terms page or the tray (§1.11).
func (c *core) confirmUnpair(ctx context.Context, remove bool) bool {
	host := "Sleutel"
	if st := c.a.State(); st.Pairing != nil {
		host = proto.HostOf(st.Pairing.Origin)
	}
	conf := ui.Confirmation{Title: "Unpair this computer from " + host + "?", Yes: "Unpair", No: "Cancel"}
	if remove {
		conf = ui.Confirmation{Title: "Unpair this computer and remove the Sleutel client?", Lines: []string{"Its key, its terms, its log and its start at sign-in are removed."}, Yes: "Unpair and remove", No: "Cancel"}
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	return c.asker.Confirm(ctx, conf)
}

// removeNow unpairs, removes everything the client keeps, and ends the client.
func (c *core) removeNow(ctx context.Context) string {
	text := c.uninstall(ctx)
	go func() { time.Sleep(500 * time.Millisecond); c.stop() }()
	return text
}

// pairFromPage starts a pairing the Terms page asked for: the client's own window asks first, and the page shows how
// it goes.
func (c *core) pairFromPage(ctx context.Context, address, code, name string) (string, error) {
	args := []string{address}
	if !strings.Contains(address, "#pair=") {
		args = append(args, code)
	}
	if name != "" {
		args = append(args, "--name", name)
	}
	c.setPairLine("Asking you in the client's own window first.")
	go func() {
		text, err := c.pair(context.Background(), args, c.setPairLine)
		if err != nil {
			text = err.Error()
		}
		c.setPairLine(text)
	}()
	return "Asking you in the client's own window first.", nil
}

func (c *core) setPairLine(s string) { c.mu.Lock(); c.pairLine = s; c.mu.Unlock() }
func (c *core) pairingLine() string  { c.mu.Lock(); defer c.mu.Unlock(); return c.pairLine }

func (c *core) rotate(ctx context.Context) error {
	c.mu.Lock()
	cl := c.client
	c.mu.Unlock()
	if cl == nil {
		return errors.New("Sleutel cannot be reached now; a new key is made once it can.")
	}
	return cl.Rotate(ctx)
}

// handle answers the command line and a second start.
func (c *core) handle(ctx context.Context, r request, line func(string)) (string, error) {
	switch r.Do {
	case "show":
		c.openTerms()
		c.notify.Notify("Sleutel client was started again; this is its window.")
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
		c.stop()
		return text, nil
	}
	return "", errors.New("unknown request")
}

// local runs a command-line request when no client runs: with the lock held, on the terms as they are kept.
func local(fn func(c *core) (string, error)) (string, error) {
	c := newCore(noDesk())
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
			c.stop()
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
