//go:build linux || windows || darwin

// The update notice in a run of the client (DESIGN device-control §6.6, P12): the tray menu (the menu bar's on a Mac)
// and the Terms page show "Sleutel client 0.5.0 is available." with Update where the client offers it, Open the
// release page and Not now. Update asks the client's own window first, then downloads and checks the release
// (internal/update), waits while Sleutel asks the person something or works here, holds the poll loop so that no new
// job starts, puts the new version in place and ends this run; run() then starts the new one. Nothing is installed
// without the person's Update and its question, and a refusal is said while the client runs on as it was.
package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"sleutel/client/internal/app"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/update"
)

// installable is an update that passed every check and waits to be put in place.
type installable interface{ Put() (string, error) }

// updater is the notice and the update under way of one run of the client.
type updater struct {
	mu      sync.Mutex
	checker *update.Checker
	notice  *update.Notice
	line    string // what the update under way says now, or why the last one installed nothing
	busyNow bool   // an update is under way
	next    string // the program to start once this run has ended

	// fetch downloads and checks a version; busy says whether Sleutel asks the person something or works here; every
	// is how often the wait looks again. The tests set them; a run of the client has its own (installer, the agent).
	fetch func(ctx context.Context, version string) (installable, error)
	busy  func() bool
	every time.Duration
}

// target is what an update of this run replaces, or nil where the client cannot be updated in place (a Mac program
// outside its bundle).
func target() *update.Target {
	exe, err := os.Executable()
	if err != nil {
		return nil
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	t, ok := update.TargetOf(runtime.GOOS, exe)
	if !ok {
		return nil
	}
	return &t
}

// setNotice keeps the notice the daily check gave; nil takes it away.
func (c *core) setNotice(n *update.Notice) {
	c.up.mu.Lock()
	if n == nil || c.up.notice == nil || c.up.notice.Version != n.Version {
		c.up.line = ""
	}
	c.up.notice = n
	c.up.mu.Unlock()
}

func (c *core) say(s string) {
	c.up.mu.Lock()
	c.up.line = s
	c.up.mu.Unlock()
	c.notify.Notify(s)
}

// updating says whether an update is under way.
func (c *core) updating() bool { c.up.mu.Lock(); defer c.up.mu.Unlock(); return c.up.busyNow }

// startAfter is the program to start once this run has ended: the new version an update put in place.
func (c *core) startAfter() string { c.up.mu.Lock(); defer c.up.mu.Unlock(); return c.up.next }

// notNow hides the notice of this version until a newer one comes.
func (c *core) notNow() {
	c.up.mu.Lock()
	n, ch := c.up.notice, c.up.checker
	c.up.notice, c.up.line = nil, ""
	c.up.mu.Unlock()
	if n != nil && ch != nil {
		ch.NotNow(n.Version)
	}
}

func (c *core) openRelease() {
	c.up.mu.Lock()
	n := c.up.notice
	c.up.mu.Unlock()
	if n == nil {
		return
	}
	if err := c.desk.open(n.Link); err != nil {
		c.notify.Notify("The release page could not be opened: " + err.Error() + " It is " + n.Link)
	}
}

// noticeItems is the notice in the tray's menu: its text, with Update (or why there is none), Open the release page,
// Not now, and what an update under way says.
func (c *core) noticeItems() []ui.MenuItem {
	c.up.mu.Lock()
	n, line, busy := c.up.notice, c.up.line, c.up.busyNow
	c.up.mu.Unlock()
	if n == nil {
		return nil
	}
	var kids []ui.MenuItem
	switch {
	case n.Update && !busy:
		kids = append(kids, ui.MenuItem{Label: update.UpdateText, On: func() { c.updateNow(context.Background()) }})
	case n.Why != "":
		kids = append(kids, ui.MenuItem{Label: n.Why})
	}
	kids = append(kids, ui.MenuItem{Label: update.OpenText, On: c.openRelease}, ui.MenuItem{Label: update.NotNowText, On: c.notNow})
	if line != "" {
		kids = append(kids, ui.MenuItem{Label: line})
	}
	return []ui.MenuItem{{Label: n.Text, Children: kids}}
}

// updateView is the notice as the Terms page shows it.
func (c *core) updateView() *localui.UpdateView {
	c.up.mu.Lock()
	defer c.up.mu.Unlock()
	n := c.up.notice
	if n == nil {
		return nil
	}
	return &localui.UpdateView{Version: n.Version, Text: n.Text, Link: n.Link, Update: n.Update && !c.up.busyNow, Why: n.Why, Line: c.up.line}
}

// updateQuestion is the client's own window before an update: what it does, and what stays.
func updateQuestion(version string) ui.Confirmation {
	lines := []string{"It downloads version " + version + " from the project's releases on GitHub and installs it only when Sleutel's release key signed it. Then the client starts again. Your terms, your pairing and your log stay as they are."}
	if runtime.GOOS == "darwin" {
		lines = append(lines, "macOS may then ask you once whether Sleutel client may use its items in your keychain, and a client not signed with a Developer ID needs the Screen Recording and Accessibility permissions again.")
	}
	return ui.Confirmation{Title: "Update Sleutel client to " + version + "?", Lines: lines, Yes: update.UpdateText, No: update.NotNowText}
}

var errNoUpdate = errors.New("There is no update to install.")

// updateNow starts the update of the notice's version, from the tray or the Terms page, and says what happens next.
func (c *core) updateNow(ctx context.Context) (string, error) {
	c.up.mu.Lock()
	n := c.up.notice
	switch {
	case n == nil || !n.Update:
		c.up.mu.Unlock()
		return "", errNoUpdate
	case c.up.busyNow:
		c.up.mu.Unlock()
		return "The update is under way.", nil
	}
	c.up.busyNow = true
	c.up.mu.Unlock()
	go c.runUpdate(n.Version)
	return "Asking you in the client's own window first.", nil
}

func (c *core) runUpdate(version string) {
	restarting := false
	defer func() {
		if !restarting {
			c.up.mu.Lock()
			c.up.busyNow = false
			c.up.mu.Unlock()
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	ok := c.asker.Confirm(ctx, updateQuestion(version))
	cancel()
	if !ok {
		return
	}
	fetch, busy, every := c.up.fetch, c.up.busy, c.up.every
	if fetch == nil {
		fetch = c.fetchRelease
	}
	if busy == nil {
		busy = func() bool { return !c.a.Idle() }
	}
	c.say("Downloading Sleutel client " + version + " from GitHub…")
	wctx, wcancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer wcancel()
	r, err := fetch(wctx, version)
	if err != nil {
		c.say(err.Error())
		return
	}
	// Nothing is installed while Sleutel asks the person something or works here; then the poll loop is held, so that
	// no new job starts, and the wait is looked at again for a job that came in meanwhile.
	if err := update.WaitIdle(wctx, busy, c.say, every); err != nil {
		c.say(update.NoDownloadText)
		return
	}
	release := c.holdLoop()
	if err := update.WaitIdle(wctx, busy, c.say, every); err != nil {
		release()
		c.say(update.NoDownloadText)
		return
	}
	next, err := r.Put()
	if err != nil {
		release()
		c.say("The new version could not be put in place, so nothing changed: " + err.Error())
		return
	}
	restarting = true
	c.up.mu.Lock()
	c.up.next = next
	c.up.mu.Unlock()
	c.say("Sleutel client " + version + " is installed. It starts again now.")
	c.stop()
}

// fetchRelease downloads and checks a version for this computer.
func (c *core) fetchRelease(ctx context.Context, version string) (installable, error) {
	t := target()
	if t == nil {
		return nil, errNoUpdate
	}
	in := &update.Installer{Current: app.Version, OS: runtime.GOOS, Arch: runtime.GOARCH, Target: *t}
	return in.Fetch(ctx, version)
}

// holdLoop ends the poll loop and keeps it from starting again until the release it gives is called.
func (c *core) holdLoop() (release func()) {
	c.mu.Lock()
	c.holding = true
	stop, done := c.stopLoop, c.loopDone
	c.mu.Unlock()
	if stop != nil {
		stop()
		if done != nil {
			select {
			case <-done:
			case <-time.After(15 * time.Second):
			}
		}
	}
	return func() {
		c.mu.Lock()
		c.holding = false
		c.mu.Unlock()
		select {
		case c.paired <- struct{}{}:
		default:
		}
	}
}
