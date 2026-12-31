//go:build linux

// The lock of the session on Linux (DESIGN device-control §6.2): logind's LockedHint of this session over the system
// bus, and org.freedesktop.ScreenSaver's GetActive over the session bus. Either saying locked (or the screen saver
// running) is a lock; neither answering is an unknown lock. Nothing is started for it: no bus, no service.
package screen

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

// A SessionLock reads the lock of this session from logind and the screen saver, on connections of its own, made at
// the first question and made again after a bus went away.
type SessionLock struct {
	// Timeout is how long one question to a bus may take; 0 for one second.
	Timeout time.Duration

	mu      sync.Mutex
	system  *dbus.Conn
	session *dbus.Conn
	addrs   [2]string // the addresses the connections were made to
}

// OpenLock gives the lock of this session; it connects when it is first asked.
func OpenLock() *SessionLock { return &SessionLock{} }

// systemAddress is the system bus: DBUS_SYSTEM_BUS_ADDRESS, else its usual socket.
func systemAddress() string {
	if a := os.Getenv("DBUS_SYSTEM_BUS_ADDRESS"); a != "" {
		return a
	}
	return "unix:path=/var/run/dbus/system_bus_socket"
}

// sessionAddress is the session bus of this desktop: DBUS_SESSION_BUS_ADDRESS, else the bus of XDG_RUNTIME_DIR; none
// where there is neither (a bus is never started for it).
func sessionAddress() string {
	if a := os.Getenv("DBUS_SESSION_BUS_ADDRESS"); a != "" {
		return a
	}
	if d := os.Getenv("XDG_RUNTIME_DIR"); d != "" {
		if _, err := os.Stat(filepath.Join(d, "bus")); err == nil {
			return "unix:path=" + filepath.Join(d, "bus")
		}
	}
	return ""
}

func dial(addr string) (*dbus.Conn, error) {
	c, err := dbus.Dial(addr)
	if err != nil {
		return nil, err
	}
	if err := c.Auth(nil); err != nil {
		c.Close()
		return nil, err
	}
	if err := c.Hello(); err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

// conn gives the connection to a bus, made when there is none or when its address changed.
func (l *SessionLock) conn(c **dbus.Conn, which int, addr string) *dbus.Conn {
	if addr == "" {
		return nil
	}
	if *c != nil && l.addrs[which] == addr {
		return *c
	}
	if *c != nil {
		(*c).Close()
	}
	*c, l.addrs[which] = nil, addr
	if nc, err := dial(addr); err == nil {
		*c = nc
	}
	return *c
}

// drop forgets a connection whose bus did not answer at all; an error the other side sent keeps it.
func drop(c **dbus.Conn, err error) {
	var remote dbus.Error
	if *c != nil && !errors.As(err, &remote) {
		(*c).Close()
		*c = nil
	}
}

const login1 = "org.freedesktop.login1"

// logind asks logind whether this session is locked: the session XDG_SESSION_ID names, else the caller's own (auto).
func (l *SessionLock) logind(ctx context.Context) (locked, known bool) {
	c := l.conn(&l.system, 0, systemAddress())
	if c == nil {
		return false, false
	}
	path := dbus.ObjectPath("/org/freedesktop/login1/session/auto")
	if id := os.Getenv("XDG_SESSION_ID"); id != "" {
		var p dbus.ObjectPath
		if err := c.Object(login1, "/org/freedesktop/login1").CallWithContext(ctx, login1+".Manager.GetSession", dbus.FlagNoAutoStart, id).Store(&p); err != nil {
			drop(&l.system, err)
			return false, false
		}
		path = p
	}
	var v dbus.Variant
	if err := c.Object(login1, path).CallWithContext(ctx, "org.freedesktop.DBus.Properties.Get", dbus.FlagNoAutoStart, login1+".Session", "LockedHint").Store(&v); err != nil {
		drop(&l.system, err)
		return false, false
	}
	b, ok := v.Value().(bool)
	return b, ok
}

// saver asks the screen saver of the session whether it runs.
func (l *SessionLock) saver(ctx context.Context) (active, known bool) {
	c := l.conn(&l.session, 1, sessionAddress())
	if c == nil {
		return false, false
	}
	for _, p := range []dbus.ObjectPath{"/org/freedesktop/ScreenSaver", "/ScreenSaver"} {
		var on bool
		err := c.Object("org.freedesktop.ScreenSaver", p).CallWithContext(ctx, "org.freedesktop.ScreenSaver.GetActive", dbus.FlagNoAutoStart).Store(&on)
		if err == nil {
			return on, true
		}
		var remote dbus.Error
		if !errors.As(err, &remote) || remote.Name == "org.freedesktop.DBus.Error.ServiceUnknown" {
			drop(&l.session, err)
			return false, false
		}
	}
	return false, false
}

// State asks logind and the screen saver now.
func (l *SessionLock) State() LockState {
	l.mu.Lock()
	defer l.mu.Unlock()
	timeout := l.Timeout
	if timeout <= 0 {
		timeout = time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	a, knowsA := l.logind(ctx)
	b, knowsB := l.saver(ctx)
	switch {
	case (knowsA && a) || (knowsB && b):
		return Locked
	case knowsA || knowsB:
		return Unlocked
	}
	return LockUnknown
}

// Close ends the connections.
func (l *SessionLock) Close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, c := range []**dbus.Conn{&l.system, &l.session} {
		if *c != nil {
			(*c).Close()
			*c = nil
		}
	}
}
