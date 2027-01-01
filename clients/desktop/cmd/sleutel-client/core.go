//go:build linux || windows || darwin

// The client's parts put together, the same on Linux and Windows (DESIGN device-control §3, §6): the store, the
// agent, the runner of commands, the poll loop, pairing, unpairing and removal. What differs per system (its name for
// the pairing, its start at sign-in, how its program is removed) is in os_linux.go and os_windows.go.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/input"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/localui"
	"sleutel/client/internal/update"
)

// core is the client's parts put together, for a run of the client and for the command line when none runs.
type core struct {
	p      store.Paths
	st     *store.Store
	a      *agent.Agent
	runner *shell.Runner
	desk   *desk
	asker  ui.Asker
	notify ui.Notifier
	page   *localui.Server // the Terms page, in a run of the client

	mu        sync.Mutex
	client    *proto.Client
	stopLoop  context.CancelFunc
	loopDone  chan struct{} // closed when the poll loop of client has ended
	holding   bool          // an unpair holds the poll loop
	paired    chan struct{}
	setUp     bool   // a run of the client: it keeps its .desktop and autostart files as the settings say
	pairLine  string // what a pairing from the Terms page says now
	quit      chan struct{}
	quitOnce  sync.Once
	stopKeyOK error
	noTray    bool
	endSocket func() // ends the socket of a run of the client
	up        updater
}

func newCore(d *desk) *core {
	p := store.Default()
	c := &core{p: p, desk: d, asker: d.asker, notify: d.notify, paired: make(chan struct{}, 1), quit: make(chan struct{})}
	c.st = store.Open(p, store.OpenKeyring(p.Config))
	c.runner = &shell.Runner{Home: p.Home}
	c.a = &agent.Agent{Store: c.st, Log: &logbook.Book{Path: p.Log(), Days: 30}, Runner: c.runner, Asker: d.asker, Notify: d.notify, Server: noServer{}, Screen: d.shooter,
		Windows: runtime.GOOS == "windows", Mac: runtime.GOOS == "darwin"}
	if d.frame != nil && d.shooter != nil {
		c.a.Frame = d.frame
		c.a.Input = d.hands
		c.a.Takeover = d.takeover
	} else if d.shooter != nil && d.hands != nil && d.takeover != nil {
		// A Wayland desktop: no frame of the client's own (the desktop shows its own sharing mark while Sleutel's
		// session lasts), the mouse and keyboard through its portal, whose restore token is kept with the terms.
		c.a.Input = d.hands
		c.a.Takeover = d.takeover
	}
	if w, ok := d.hands.(*input.Wayland); ok {
		w.Token, w.Keep = c.a.RestoreToken, c.a.KeepRestoreToken
		// Nothing of Sleutel's is sent while a window of the desk's own is open: those are the windows on the screen
		// that the desktop's own input reaches (§2.8), whichever asker the agent asks through.
		asker := d.asker
		w.Busy = func() bool { return ui.Showing(asker) }
	}
	c.a.NoInput = d.noInput
	// The lock goes with the screen, also where no frame can be drawn (a Wayland desktop): a locked screen is refused.
	if d.shooter != nil {
		c.a.Lock = d.lock
	}
	c.a.NoStopKey = d.noStopKey
	c.runner.OnEscape = c.a.Escaped
	c.osWire()
	c.a.Apply = func(s terms.Settings) {
		c.runner.Workdir, c.runner.Shell = s.Workdir, s.Shell
		c.mu.Lock()
		setUp := c.setUp
		c.mu.Unlock()
		if setUp {
			c.desktopFiles(s.StartAtSignIn)
		}
	}
	return c
}

// stop ends this run of the client.
func (c *core) stop() { c.quitOnce.Do(func() { close(c.quit) }) }

// noServer is the server of a client that is not paired.
type noServer struct{}

var errNoServer = errors.New("this computer is not paired")

func (noServer) Post(context.Context, proto.Result) ([]string, error)    { return nil, errNoServer }
func (noServer) State(context.Context, string, string) ([]string, error) { return nil, errNoServer }
func (noServer) Bye(context.Context) error                               { return errNoServer }

// connect makes the protocol's client from the pairing and the keys in the keyring.
func (c *core) connect() (*proto.Client, error) {
	pr := c.a.State().Pairing
	if pr == nil {
		return nil, errors.New(agent.NotPairedText)
	}
	b, err := c.st.Keyring.Get(store.DeviceKey)
	if err != nil {
		return nil, fmt.Errorf("the key of this computer cannot be read (%v); unpair it and pair it again", err)
	}
	cur, err := proto.ParseKey(b)
	if err != nil {
		return nil, err
	}
	var next *proto.Key
	if nb, err := c.st.Keyring.Get(store.DeviceKeyNew); err == nil {
		next, _ = proto.ParseKey(nb)
	}
	cl := proto.NewClient(pr.Origin, pr.Device, cur, next)
	cl.OnKeys = func(cur, next *proto.Key) error {
		if err := c.st.Keyring.Set(store.DeviceKey, cur.Marshal()); err != nil {
			return err
		}
		if next == nil {
			c.a.SetKeyAt(time.Now().UnixMilli())
			return c.st.Keyring.Delete(store.DeviceKeyNew)
		}
		return c.st.Keyring.Set(store.DeviceKeyNew, next.Marshal())
	}
	return cl, nil
}

// loop polls the server while the client is paired, rotates the key every 90 days, and says when a newer client exists.
func (c *core) loop(ctx context.Context) {
	for ctx.Err() == nil {
		c.mu.Lock()
		holding := c.holding
		c.mu.Unlock()
		if !c.a.Paired() || holding {
			select {
			case <-ctx.Done():
				return
			case <-c.paired:
			}
			continue
		}
		cl, err := c.connect()
		if err != nil {
			c.notify.Notify(err.Error())
			select {
			case <-ctx.Done():
				return
			case <-c.paired:
			}
			continue
		}
		lctx, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		c.mu.Lock()
		c.client, c.stopLoop, c.loopDone = cl, stop, done
		c.mu.Unlock()
		c.a.Server = cl
		go c.housekeeping(lctx, cl)
		(&proto.Loop{C: cl, H: c.a}).Run(lctx)
		stop()
		close(done)
	}
}

func (c *core) housekeeping(ctx context.Context, cl *proto.Client) {
	checker := &update.Checker{Current: app.Version, ServerBase: cl.Base, Target: target()}
	c.up.mu.Lock()
	c.up.checker = checker
	c.up.mu.Unlock()
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	first := time.After(10 * time.Minute)
	for {
		select {
		case <-ctx.Done():
			return
		case <-first:
		case <-tick.C:
		}
		if pr := c.a.State().Pairing; pr != nil && time.Since(time.UnixMilli(pr.KeyAt)) > 90*24*time.Hour {
			cl.Rotate(ctx)
		}
		if os.Getenv("SLEUTEL_CLIENT_NO_UPDATE_CHECK") == "" && checker.Due(time.Now()) {
			checker.Checked(time.Now())
			if n := checker.Check(ctx); n != nil {
				c.setNotice(n)
				if n.Update {
					c.notify.Notify(n.Text + " Update it from " + menuName + " or the Terms page.")
				} else {
					c.notify.Notify(n.Text + " " + update.OpenText + ": " + n.Link)
				}
			}
		}
	}
}

// pair pairs with a Sleutel: the client's own question first, then the new key with its proof, the check code, and
// the page's confirm. A pairing replaces the one before, and starts with everything off.
func (c *core) pair(ctx context.Context, args []string, line func(string)) (string, error) {
	var where, code, name string
	for i := 0; i < len(args); i++ {
		switch {
		case args[i] == "--name" && i+1 < len(args):
			name = args[i+1]
			i++
		case where == "":
			where = args[i]
		case code == "":
			code = args[i]
		}
	}
	origin, err := proto.OriginOf(where)
	if strings.Contains(where, "#pair=") {
		origin, code, err = proto.ParseLink(where)
	}
	if err != nil {
		return "", err
	}
	if code = proto.NormalCode(code); code == "" {
		return "", errors.New(proto.Text(proto.ErrCode, ""))
	}
	if name == "" {
		name, _ = os.Hostname()
	}
	host := proto.HostOf(origin)
	// A new pairing widens what can reach this computer: not while Sleutel works here (§2.8), before and after the window.
	if err := c.a.MayWidenNow(); err != nil {
		return "", err
	}
	title, text := agent.PairQuestion(agent.OneLine(host))
	if !c.asker.Confirm(ctx, ui.Confirmation{Title: title, Lines: []string{text}, Yes: "Pair", No: "Cancel"}) {
		return "", errors.New("Pairing was not confirmed on this computer, so nothing was paired.")
	}
	if err := c.a.MayWidenNow(); err != nil {
		return "", err
	}
	key, err := proto.NewKey()
	if err != nil {
		return "", err
	}
	got, err := proto.Pair(ctx, nil, origin, proto.Pairing{Code: code, Name: name, OS: osName, OSText: osText(), Client: app.Version, Can: []string{terms.Commands, terms.Files}}, key)
	if err != nil {
		return "", errors.New(proto.Text(err, host))
	}
	line(proto.WaitingText(got.Check))
	cl := proto.NewClient(got.Origin, got.Device, key, nil)
	if err := cl.WaitConfirm(ctx); err != nil {
		return "", errors.New(proto.Text(err, host))
	}
	if c.a.Paired() {
		c.unpair(ctx)
	}
	if err := c.st.Keyring.Set(store.DeviceKey, key.Marshal()); err != nil {
		return "", err
	}
	now := time.Now().UnixMilli()
	c.a.SetPairing(store.Pairing{Origin: got.Origin, Device: got.Device, Name: name, Paired: now, KeyAt: now})
	c.desktopFiles(c.a.State().Terms.Settings.StartAtSignIn)
	select {
	case c.paired <- struct{}{}:
	default:
	}
	return proto.PairedText(host), nil
}

func (c *core) unpair(ctx context.Context) string {
	c.mu.Lock()
	c.holding = true
	cl, stop, done := c.client, c.stopLoop, c.loopDone
	c.mu.Unlock()
	defer func() { c.mu.Lock(); c.holding = false; c.mu.Unlock() }()
	// The poll loop ends first: a poll still open would hear the server's revoked after bye, and write in a log that an
	// uninstall is about to remove.
	if stop != nil {
		stop()
		if done != nil {
			select {
			case <-done:
			case <-time.After(15 * time.Second):
			}
		}
	}
	if cl == nil {
		cl, _ = c.connect()
	}
	if cl != nil {
		c.a.Server = cl
	}
	bctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	text := c.a.Unpair(bctx)
	c.a.Server = noServer{}
	if text == "" {
		text = "This computer is unpaired. Its key and its terms are deleted."
	}
	return text
}

// uninstall unpairs, then removes everything the client keeps, and says what it could not remove.
func (c *core) uninstall(ctx context.Context) string {
	var lines []string
	if c.a.Paired() {
		if t := c.unpair(ctx); strings.HasPrefix(t, "Sleutel could not be reached") {
			lines = append(lines, t)
		}
	}
	// Nothing writes in the log from now on (a command that ends now, a server that answers late): it is removed.
	c.a.Log.Close()
	// The socket of a running client is a file in its state folder on Windows, which cannot be removed while it listens.
	c.mu.Lock()
	end := c.endSocket
	c.mu.Unlock()
	if end != nil {
		end()
	}
	left := c.st.Remove()
	later, notRemoved := c.removeProgram()
	left = append(left, notRemoved...)
	lines = append(lines, "Sleutel client is removed: its key, its terms, its log and its start at sign-in.")
	lines = append(lines, later...)
	if len(left) > 0 {
		lines = append(lines, "What it could not remove:")
		for _, l := range left {
			lines = append(lines, "  · "+l)
		}
	}
	return strings.Join(lines, "\n")
}
