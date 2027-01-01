//go:build linux

// The Linux client on a Wayland desktop (DESIGN device-control §2.7, §6.2, step P9): on GNOME and KDE, and on Sway and
// Hyprland, it sees the screen through the desktop's Screenshot portal, which asks the person itself the first time;
// on GNOME and KDE it uses the mouse and keyboard through the RemoteDesktop portal, a session for each batch after the
// desktop's own dialog, and binds its stop key through the GlobalShortcuts portal where the desktop has one. Before it
// asks the portal anything it writes its .desktop file and registers its app id with the host app registry, on a
// connection of its own, so that the desktop keeps the person's choice; where the portal is older and has no registry,
// it starts itself in a systemd scope named for its app id, which such a portal reads. Every other Wayland desktop
// keeps what the client did before: commands only.
package main

import (
	"context"
	"errors"
	"os"
	"sync/atomic"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/app"
	"sleutel/client/internal/input"
	"sleutel/client/internal/portal"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/store"
)

// A waylandDesk is what the client found on a Wayland desktop: the desktop, the screen where it sees one, the lock of
// the session, the mouse and keyboard where the desktop gives them with its own dialog, the Terms page's lines (notes,
// as they were found; lines, as they are now), why there is no mouse and keyboard, the stop key's binding, and what
// closes it all.
type waylandDesk struct {
	desktop portal.Desktop
	shooter *screen.Shooter
	lock    screen.Lock
	hands   *input.Wayland
	notes   []string
	extra   []string // the notes besides the desktop's own lines
	noInput string
	// bindStop binds the stop key through the desktop's GlobalShortcuts portal; nil where it has none.
	bindStop func(stop func()) bool
	bound    atomic.Bool
	close    func()
}

// lines are the Terms page's lines now: the desktop's, with the stop key bound or not, and the others.
func (w *waylandDesk) lines() []string {
	d := w.desktop
	d.Bound = w.bound.Load()
	return append(d.Lines(), w.extra...)
}

// remoteOf is a RemoteDesktop session of the portal as the mouse and keyboard use it.
type remoteOf struct{ *portal.Remote }

func (r remoteOf) Streams() []input.Stream {
	var out []input.Stream
	for _, s := range r.Remote.Streams() {
		out = append(out, input.Stream{ID: s.ID, X: s.X, Y: s.Y, W: s.W, H: s.H})
	}
	return out
}

// scopeWait is how long the client waits for the user manager to put it in its scope.
var scopeWait = 2 * time.Second

// The Terms page's lines of a portal that took no app id, or an older one where the client found no scope of its own.
const (
	registerFailedText = "Your desktop's portal did not accept Sleutel client, so Sleutel does not see the screen here: "
	noScopeText        = "Your desktop's portal is older than 1.19 and Sleutel client could not start in a scope of its own, so your desktop may ask again each time and keep none of your choices."
)

// openWayland finds what a Wayland desktop offers: dial makes a connection of the client's own to the session bus,
// desktopFile writes the client's .desktop file, hide takes the client's own windows away for the moment of a capture
// (nil where it has none). It asks the bus for its names (no portal call), then the portal, Register first.
func openWayland(env portal.Env, dial func() (*dbus.Conn, error), desktopFile func() error, hide func() func()) *waylandDesk {
	w := &waylandDesk{close: func() {}}
	kind, _ := portal.KindOf(env)
	if kind != portal.GNOME && kind != portal.KDE && kind != portal.WLRoots {
		w.desktop = portal.Decide(env, nil, nil)
		w.notes = w.desktop.Lines()
		return w
	}
	names := busNames(dial)
	w.desktop = portal.Decide(env, names, nil)
	if !w.desktop.Portal {
		w.notes = w.desktop.Lines()
		return w
	}
	var notes []string
	if err := desktopFile(); err != nil {
		notes = append(notes, "Sleutel client could not write its .desktop file, so your desktop may not keep your choices: "+err.Error())
	}
	p, err := openPortal(dial)
	if err == nil && !p.Registered {
		// An older portal reads the app id from the client's scope, when it first sees the connection: the client
		// moves into its scope, then asks on a connection the portal has not seen yet.
		p.Close()
		if err = moveToScope(dial); err != nil {
			notes = append(notes, noScopeText)
		}
		p, err = openPortal(dial)
	}
	if err != nil {
		w.notes = append(notes, registerFailedText+err.Error())
		w.desktop.Screen, w.desktop.Input = false, false
		return w
	}
	w.desktop = portal.Decide(env, names, p.Versions())
	w.extra = notes
	w.notes = w.lines()
	if !w.desktop.Screen {
		p.Close()
		return w
	}
	lock := screen.OpenLock()
	still := &screen.Wayland{Shot: p.Shot}
	w.shooter = &screen.Shooter{Src: still, Hide: hide}
	w.lock = lock
	// Closing the portal closes every session still open with it: a quit in the middle of a batch leaves the desktop
	// no sharing that the client did not end.
	w.close = func() { lock.Close(); p.Close() }
	switch {
	case w.desktop.Input:
		w.hands = &input.Wayland{Picture: still.Bounds, Start: func(ctx context.Context, token string) (input.Remote, string, error) {
			r, next, err := p.StartRemote(ctx, token)
			if err != nil {
				return nil, next, err
			}
			return remoteOf{r}, next, nil
		}}
	case w.desktop.Kind == portal.WLRoots:
		w.noInput = portal.WLRootsText
	default:
		w.noInput = portal.NoRemoteText
	}
	if w.desktop.StopKey {
		w.bindStop = func(stop func()) bool {
			_, _, err := p.BindStop(context.Background(), portal.StopShortcut, stop)
			w.bound.Store(err == nil)
			return err == nil
		}
	}
	return w
}

// openPortal opens the portal on a fresh connection, its app id registered first.
func openPortal(dial func() (*dbus.Conn, error)) (*portal.Portal, error) {
	c, err := dial()
	if err != nil {
		return nil, err
	}
	p, err := portal.Open(c, app.AppID)
	if err != nil {
		c.Close()
	}
	return p, err
}

// moveToScope starts the client in a scope named for its app id (portal.ScopeUnit) unless it runs in one already.
func moveToScope(dial func() (*dbus.Conn, error)) error {
	c, err := dial()
	if err != nil {
		return err
	}
	defer c.Close()
	return portal.EnsureAppScope(c, app.AppID, portal.SelfCgroup, scopeWait)
}

// busNames are the names on the session bus and those it starts on demand (the portal is one of these until its first
// call): a question to the bus itself, not to the portal.
func busNames(dial func() (*dbus.Conn, error)) []string {
	c, err := dial()
	if err != nil {
		return nil
	}
	defer c.Close()
	var names, more []string
	c.BusObject().Call("org.freedesktop.DBus.ListNames", 0).Store(&names)
	c.BusObject().Call("org.freedesktop.DBus.ListActivatableNames", 0).Store(&more)
	return append(names, more...)
}

// sessionDial makes a connection of the client's own to the session bus, where there is one (none is ever started).
func sessionDial() (*dbus.Conn, error) {
	if os.Getenv("DBUS_SESSION_BUS_ADDRESS") == "" && os.Getenv("XDG_RUNTIME_DIR") == "" {
		return nil, errors.New("no session bus")
	}
	return store.SessionBus()
}

// ownDesktopFile writes the client's .desktop file, named by its app id.
func ownDesktopFile() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return store.WriteDesktopFile(store.Default(), exe)
}
