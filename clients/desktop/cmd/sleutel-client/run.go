//go:build linux || windows || darwin

// A run of the client, the same on Linux and Windows (DESIGN device-control §1.2, §1.8): the first start's screens,
// the agent, the Terms page, the stop key, the tray and its menu, the socket for a second start and the command line,
// and the poll loop; and the command-line requests when no client runs.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/update"
)

// run runs the client. A second start shows the first one's window and ends. After an update it starts the new
// version, once this run has let go of its lock, its socket and its windows.
func run() error {
	if err := runWith(nil); err != nil {
		return err
	}
	if restartWith != "" {
		return startAgain(restartWith)
	}
	return nil
}

// afterStart is set by the test hook of a test build only.
var afterStart func(ctx context.Context, c *core)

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
	var once sync.Once
	release := func() { once.Do(func() { lock.Close() }) }
	defer release()
	if err := shell.Init(); err != nil {
		return err
	}
	shell.HideMemory()
	// What an update left beside the program: on Windows the old program, which ends a moment after the new one starts.
	if t := target(); t != nil {
		go update.RemoveLeftover(*t, 500*time.Millisecond)
	}
	d := newDesk(isTerminal())
	defer d.close()
	c := newCore(d)
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	exe, _ := os.Executable()
	_, seen := os.Stat(firstRunMark(p))
	_, hinted := os.Stat(trayHintMark(p))
	plan := planStart(runtime.GOOS, seen == nil, hinted == nil, exe, p)
	// The first-run screen, before anything else (§1.2). Where the client can show no window at all, its text goes to
	// the terminal, and the screen comes at the first start that can show it.
	if plan.firstRun && d.windows == "none" {
		title, lines := agent.FirstRunWith(stopKeyName)
		fmt.Fprintln(os.Stderr, title+"\n"+strings.Join(lines, "\n"))
	} else if plan.firstRun {
		title, lines := agent.FirstRunWith(stopKeyName)
		if !c.asker.Confirm(ctx, ui.Confirmation{Title: title, Lines: lines, Yes: "Go on", No: "Quit"}) {
			return errors.New("Sleutel client was not started: Quit was chosen, or nobody answered its first window.")
		}
		mark(firstRunMark(p))
	}
	// On Windows, the question before it installs itself (§1.2); not in a run that pairs from the command line, whose
	// pairing would be lost in the restart. Install starts the installed program, and this one ends.
	installNote := ""
	if plan.askInstall && first == nil && d.windows == "own" && c.asker.Confirm(ctx, ui.InstallQuestion()) {
		if err := c.installSelf(exe); err != nil {
			installNote = "Sleutel client was not installed: " + err.Error() + " It runs once now." // said once the tray is up
		} else {
			release()
			if err := startInstalled(p); err != nil {
				return errors.New("Sleutel client was installed, but it could not be started: " + err.Error() + " It starts the next time you sign in.")
			}
			return nil
		}
	}
	c.mu.Lock()
	c.setUp = true
	c.mu.Unlock()
	if err := c.a.Start(ctx); err != nil {
		return err
	}
	c.desktopFiles(c.a.State().Terms.Settings.StartAtSignIn)
	c.page = localui.New(c.a, c.asker, localui.Actions{Pair: c.pairFromPage, PairingLine: c.pairingLine, Unpair: c.unpair, Remove: c.removeNow,
		Rotate: c.rotate, Notes: c.notes(), NotesOf: c.notes, StopKey: stopKeyName, Update: c.updateView, DoUpdate: c.updateNow, NotNow: c.notNow})
	if d.stopKeyNow != nil {
		c.page.Do.StopKeyOf = func() string { name, _ := d.stopKeyNow(); return name }
	}
	c.page.Do.Grants, c.page.Do.Grant = c.grants()
	if err := c.page.Listen(); err != nil {
		return err
	}
	defer c.page.Close()
	c.bindStopKey()
	var tr trayLine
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
	c.mu.Lock()
	c.endSocket = endSocket
	c.mu.Unlock()
	defer endSocket()
	if installNote != "" {
		c.notify.Notify(installNote)
	}
	// Windows hides a new tray icon: the first run says how to keep it shown, with a button that opens that page of
	// Settings (§1.2). It asks nothing, so it does not hold the run up.
	if plan.trayHint && tr != nil && d.windows == "own" {
		mark(trayHintMark(p))
		go func() {
			if c.asker.Confirm(ctx, ui.TrayHintWindow()) && d.openSystem != nil {
				d.openSystem(ui.TraySettings)
			}
		}()
	}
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
	restartWith = c.startAfter()
	return nil
}

// restartWith is the program an update put in place, started by run once this run has let go of everything.
var restartWith string

// bindStopKey binds the stop key: an X key grab, a Windows or Mac hot key, or a shortcut the desktop binds after its
// own dialog (Wayland's GlobalShortcuts). Where the desktop bound it, the tray line names the key again.
func (c *core) bindStopKey() {
	d := c.desk
	if d.stopKey == nil {
		return
	}
	if err := d.stopKey(c.a.StopKey); err != nil {
		c.stopKeyOK = err
		c.notify.Notify("The stop key " + stopKeyName + " is taken by another program, so it does not stop Sleutel here. Stop Sleutel in " + menuName + " instead.")
	}
	if d.stopKeyNow != nil {
		c.a.StopKeyOf = d.stopKeyNow
	}
}

// mark writes a mark of the client's in its state folder.
func mark(path string) {
	os.MkdirAll(filepath.Dir(path), 0o700)
	os.WriteFile(path, []byte(time.Now().Format(time.RFC3339)+"\n"), 0o600)
}

// notes are the lines of this computer that the Terms page shows.
func (c *core) notes() []string {
	var out []string
	if c.desk.x11 {
		out = append(out, "This desktop (X11) lets any program see and type; only this client's terms protect you here.")
	}
	if c.desk.notesOf != nil {
		out = append(out, c.desk.notesOf()...)
	} else {
		out = append(out, c.desk.notes...)
	}
	switch c.desk.windows {
	case "zenity":
		out = append(out, "This desktop has no X server for the client's own window, so its questions are asked with zenity.")
	case "terminal":
		out = append(out, "This computer has no window the client can draw, so its questions are asked in the terminal it runs in.")
	case "none":
		out = append(out, noWindowsText)
	}
	if c.noTray {
		out = append(out, noTrayText)
	}
	if c.stopKeyOK != nil {
		out = append(out, "Another program holds "+stopKeyName+", so the stop key does not work here; stop Sleutel in "+menuName+".")
	}
	if t := store.KeyringText(c.st.Keyring); t != "" {
		out = append(out, t)
	}
	return append(out, c.osNotes()...)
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

// watchStatus keeps the tray's line as the client is; with no tray, it says when the client connects (§1.8).
func (c *core) watchStatus(ctx context.Context, tr trayLine) {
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
			tr.SetStatus(s, ui.TrayStateOf(s))
		} else if strings.HasPrefix(s, "Sleutel client: connected to ") && (last == "" || strings.Contains(last, "not connected")) {
			c.notify.Notify(s)
		}
		c.notify.Status(s)
		last = s
	}
}

// menu is the tray's menu as it is now (§1.8). Any program can click a menu, so Resume and Unpair ask the client's own
// window first; Stop and pause only narrows.
func (c *core) menu() []ui.MenuItem {
	ctx := context.Background()
	st := c.a.State()
	var items []ui.MenuItem
	if st.Terms.Terms.Paused {
		items = append(items, ui.MenuItem{Label: "Resume…", On: func() {
			if err := c.a.Resume(ctx, terms.Tray); err != nil && !errors.Is(err, agent.ErrNotChanged) {
				c.notify.Notify(err.Error())
			}
		}})
	} else {
		items = append(items, ui.MenuItem{Label: "Stop and pause", On: c.a.StopKey})
	}
	items = append(items, c.noticeItems()...)
	items = append(items, ui.MenuItem{Label: "What Sleutel did", On: c.openTerms}, ui.MenuItem{Label: "Terms…", On: c.openTerms})
	if st.Pairing != nil {
		items = append(items, ui.MenuItem{Label: "Unpair…", On: func() {
			if c.confirmUnpair(ctx, false) {
				c.notify.Notify(c.unpair(ctx))
			}
		}})
	}
	items = append(items, ui.MenuItem{Label: "Unpair and remove…", On: func() {
		if c.confirmUnpair(ctx, true) {
			c.notify.Notify(c.removeNow(ctx))
		}
	}}, ui.MenuItem{Label: "Quit", On: c.stop})
	if n := c.a.LeftRunning(); n > 0 {
		label := "1 program from Sleutel commands is still running"
		if n > 1 {
			label = fmt.Sprintf("%d programs from Sleutel commands are still running", n)
		}
		items = append(items, ui.MenuItem{Label: label, Children: []ui.MenuItem{{Label: "End them", On: func() { c.a.EndLeft(terms.Tray) }}}})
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
	if err == nil && restartWith != "" {
		return startAgain(restartWith)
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
