//go:build linux

// Package testbus gives the tests a D-Bus of their own and the services of a desktop session on it: a private
// dbus-daemon (never the system bus or the person's session bus), a pretend logind that says whether the session is
// locked (LockedHint), and a pretend screen saver (org.freedesktop.ScreenSaver). It is used by the tests and by
// tools/fakelogind only, never by the client itself.
package testbus

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

// A Bus is a dbus-daemon of the test's own, in a folder of its own.
type Bus struct {
	Addr string
	cmd  *exec.Cmd
	dir  string
}

// ErrNoDaemon: there is no dbus-daemon on this computer (apt install dbus).
var ErrNoDaemon = errors.New("no dbus-daemon here")

// config is the bus's own: any user may connect, as the client runs as another user than a test that runs as root.
const config = `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:path=%s</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow user="*"/>
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`

// Start starts a dbus-daemon in a new folder of the temporary folder, whose name is short: the path of a socket may be
// 107 bytes at most, which a test's own temporary folder can pass. Every user may reach the socket.
func Start() (*Bus, error) {
	bin, err := exec.LookPath("dbus-daemon")
	if err != nil {
		return nil, ErrNoDaemon
	}
	dir, err := os.MkdirTemp("", "sbus-")
	if err != nil {
		return nil, err
	}
	os.Chmod(dir, 0o755)
	b, err := start(bin, dir)
	if err != nil {
		os.RemoveAll(dir)
	}
	return b, err
}

func start(bin, dir string) (*Bus, error) {
	sock := filepath.Join(dir, "bus")
	conf := filepath.Join(dir, "bus.conf")
	if err := os.WriteFile(conf, []byte(fmt.Sprintf(config, sock)), 0o644); err != nil {
		return nil, err
	}
	cmd := exec.Command(bin, "--config-file="+conf, "--nofork", "--print-address=1")
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	line := make(chan string, 1)
	go func() { l, _ := bufio.NewReader(out).ReadString('\n'); line <- l }()
	select {
	case l := <-line:
		if l = strings.TrimSpace(l); l != "" {
			os.Chmod(sock, 0o777) // the client's user connects too
			return &Bus{Addr: l, cmd: cmd, dir: dir}, nil
		}
	case <-time.After(10 * time.Second):
	}
	cmd.Process.Kill()
	cmd.Wait()
	return nil, errors.New("the dbus-daemon of the test did not start")
}

// Stop ends the bus, and with it every service on it, and removes its folder.
func (b *Bus) Stop() {
	b.cmd.Process.Kill()
	b.cmd.Wait()
	os.RemoveAll(b.dir)
}

func connect(addr string) (*dbus.Conn, error) {
	c, err := dbus.Connect(addr)
	if err != nil {
		return nil, err
	}
	return c, nil
}

// A Logind is a pretend org.freedesktop.login1 with one session: its id, and whether it is locked.
type Logind struct {
	conn   *dbus.Conn
	mu     sync.Mutex
	locked bool
	asked  int
}

const (
	loginName     = "org.freedesktop.login1"
	loginPath     = dbus.ObjectPath("/org/freedesktop/login1")
	loginManager  = "org.freedesktop.login1.Manager"
	loginSession  = "org.freedesktop.login1.Session"
	propsIface    = "org.freedesktop.DBus.Properties"
	sessionPrefix = "/org/freedesktop/login1/session/"
)

// The session's object answers the properties logind's session has that the client reads.
type session struct{ l *Logind }

func (s session) Get(iface, name string) (dbus.Variant, *dbus.Error) {
	if iface != loginSession {
		return dbus.Variant{}, dbus.NewError("org.freedesktop.DBus.Error.UnknownInterface", nil)
	}
	s.l.mu.Lock()
	defer s.l.mu.Unlock()
	s.l.asked++
	switch name {
	case "LockedHint":
		return dbus.MakeVariant(s.l.locked), nil
	case "Active":
		return dbus.MakeVariant(true), nil
	}
	return dbus.Variant{}, dbus.NewError("org.freedesktop.DBus.Error.UnknownProperty", nil)
}

func (s session) GetAll(iface string) (map[string]dbus.Variant, *dbus.Error) {
	s.l.mu.Lock()
	defer s.l.mu.Unlock()
	return map[string]dbus.Variant{"LockedHint": dbus.MakeVariant(s.l.locked), "Active": dbus.MakeVariant(true)}, nil
}

// The manager finds a session by its id, as logind's GetSession does.
type manager struct{ id string }

func (m manager) GetSession(id string) (dbus.ObjectPath, *dbus.Error) {
	if id != m.id {
		return "", dbus.NewError("org.freedesktop.login1.NoSuchSession", []any{"No session '" + id + "' known"})
	}
	return dbus.ObjectPath(sessionPrefix + id), nil
}

// ServeLogind serves a pretend logind on the bus at addr, with the session id (also as session/auto, the caller's own,
// as logind names it) and its lock.
func ServeLogind(addr, id string, locked bool) (*Logind, error) {
	c, err := connect(addr)
	if err != nil {
		return nil, err
	}
	l := &Logind{conn: c, locked: locked}
	for _, p := range []dbus.ObjectPath{dbus.ObjectPath(sessionPrefix + id), sessionPrefix + "auto"} {
		if err := c.Export(session{l}, p, propsIface); err != nil {
			c.Close()
			return nil, err
		}
	}
	if err := c.Export(manager{id}, loginPath, loginManager); err != nil {
		c.Close()
		return nil, err
	}
	if r, err := c.RequestName(loginName, dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		c.Close()
		return nil, fmt.Errorf("the pretend logind could not take its name: %v", err)
	}
	return l, nil
}

// SetLocked locks the session or unlocks it.
func (l *Logind) SetLocked(on bool) { l.mu.Lock(); l.locked = on; l.mu.Unlock() }

// Asked counts how often the session's properties were read.
func (l *Logind) Asked() int { l.mu.Lock(); defer l.mu.Unlock(); return l.asked }

// Close takes the pretend logind off the bus.
func (l *Logind) Close() { l.conn.Close() }

// A ScreenSaver is a pretend org.freedesktop.ScreenSaver: whether it is active.
type ScreenSaver struct {
	conn   *dbus.Conn
	mu     sync.Mutex
	active bool
}

type saver struct{ s *ScreenSaver }

func (v saver) GetActive() (bool, *dbus.Error) {
	v.s.mu.Lock()
	defer v.s.mu.Unlock()
	return v.s.active, nil
}

// ServeScreenSaver serves a pretend screen saver on the bus at addr, at /org/freedesktop/ScreenSaver.
func ServeScreenSaver(addr string, active bool) (*ScreenSaver, error) {
	c, err := connect(addr)
	if err != nil {
		return nil, err
	}
	s := &ScreenSaver{conn: c, active: active}
	if err := c.Export(saver{s}, "/org/freedesktop/ScreenSaver", "org.freedesktop.ScreenSaver"); err != nil {
		c.Close()
		return nil, err
	}
	if r, err := c.RequestName("org.freedesktop.ScreenSaver", dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		c.Close()
		return nil, fmt.Errorf("the pretend screen saver could not take its name: %v", err)
	}
	return s, nil
}

// SetActive starts the screen saver or ends it.
func (s *ScreenSaver) SetActive(on bool) { s.mu.Lock(); s.active = on; s.mu.Unlock() }

// Close takes the pretend screen saver off the bus.
func (s *ScreenSaver) Close() { s.conn.Close() }
