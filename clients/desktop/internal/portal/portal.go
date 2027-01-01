//go:build linux

// The portal on the session bus (DESIGN device-control §6.2): a connection of the client's own that registers its app
// id before any other call, requests made the way the portal documentation asks (a handle_token of the client's, the
// Response signal subscribed to before the call, a time limit, the request closed when it passes), and sessions that
// end when either side closes them. Only signals from the portal's own connection count: any program on the bus can
// send a signal with any path.
package portal

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

// OpenTimeout is how long each question that opens the portal may take (Register, its owner, the versions): the client
// opens it as it starts, and a portal that hangs must not hold the start.
var OpenTimeout = 10 * time.Second

// A Portal is the client's connection to xdg-desktop-portal, with its app id registered when the portal has the host
// app registry (Registered).
type Portal struct {
	Registered bool
	// Timeout is how long a request waits for the desktop's answer; 0 for DefaultTimeout.
	Timeout time.Duration

	bus   *dbus.Conn
	obj   dbus.BusObject // the portal at its owner's unique name, once Register went through: a new process never gets a call
	me    string         // the connection's unique name
	owner string         // the portal's unique name: only its signals count
	sigs  chan *dbus.Signal
	gone  chan struct{} // closed when the owner left the bus
	lose  sync.Once

	mu       sync.Mutex
	waits    map[dbus.ObjectPath]chan *dbus.Signal
	sessions map[dbus.ObjectPath]*Session
	pressed  map[shortcutKey]func()       // the shortcuts bound, by their session and id (remote.go)
	changed  map[shortcutKey]func(string) // told of the key the desktop binds a shortcut to now (remote.go)
	closed   bool
}

// Open makes the portal of a connection that has asked the portal nothing yet: Register with the app id comes first,
// for the portal ties a connection to an app id at its first call (an unsandboxed program that asks anything before has
// an empty one, whose choices the desktop keeps nowhere). A portal without the registry (older than 1.19) is used
// unregistered: the caller then starts the client in a scope named for its app id (EnsureAppScope) before it opens
// a connection. The Portal owns the connection and closes it.
func Open(bus *dbus.Conn, appID string) (*Portal, error) {
	names := bus.Names()
	if len(names) == 0 {
		return nil, errors.New("the connection to the session bus has no name")
	}
	p := &Portal{bus: bus, obj: bus.Object(Name, Path), me: names[0], sigs: make(chan *dbus.Signal, 64), gone: make(chan struct{}),
		waits: map[dbus.ObjectPath]chan *dbus.Signal{}, sessions: map[dbus.ObjectPath]*Session{}}
	bus.Signal(p.sigs)
	go p.route()
	ctx, cancel := context.WithTimeout(context.Background(), OpenTimeout)
	defer cancel()
	err := p.obj.CallWithContext(ctx, Registry+".Register", 0, appID, map[string]dbus.Variant{}).Err
	switch {
	case err == nil:
		p.Registered = true
	case gone(err):
		p.Close()
		return nil, fmt.Errorf("%w: %v", ErrMissing, err)
	case missing(err):
	default:
		p.Close()
		return nil, fmt.Errorf("the desktop's portal did not take the app id %s: %w", appID, err)
	}
	// Register started the portal where the bus starts it on demand: now it has an owner to listen to. Its leaving is
	// heard (NameOwnerChanged), and every later call goes to that owner only: a portal started again in its place has
	// never seen this connection register, and would take its calls for those of an app with no id.
	if err := bus.AddMatchSignal(dbus.WithMatchSender("org.freedesktop.DBus"), dbus.WithMatchInterface("org.freedesktop.DBus"),
		dbus.WithMatchMember("NameOwnerChanged"), dbus.WithMatchArg(0, Name)); err != nil {
		p.Close()
		return nil, err
	}
	var owner string
	if err := bus.BusObject().CallWithContext(ctx, "org.freedesktop.DBus.GetNameOwner", 0, Name).Store(&owner); err != nil {
		p.Close()
		return nil, fmt.Errorf("%w: %v", ErrMissing, err)
	}
	p.mu.Lock()
	p.owner = owner
	p.obj = bus.Object(owner, Path)
	p.mu.Unlock()
	return p, nil
}

// Gone is closed when the portal process this connection registered with has left the bus (a restart, a crash): the
// caller opens a new connection, which registers first, for anything more.
func (p *Portal) Gone() <-chan struct{} { return p.gone }

// lost notes that the portal's owner left: every request still waiting ends (ErrGone), every session ends (the desktop
// ends its sessions with the process that held them), and nothing more is asked on this connection.
func (p *Portal) lost() {
	p.lose.Do(func() {
		close(p.gone)
		p.mu.Lock()
		sessions := make([]*Session, 0, len(p.sessions))
		for _, s := range p.sessions {
			sessions = append(sessions, s)
		}
		p.mu.Unlock()
		for _, s := range sessions {
			s.ended()
		}
	})
}

// isGone says whether the portal's owner has left.
func (p *Portal) isGone() bool {
	select {
	case <-p.gone:
		return true
	default:
		return false
	}
}

// object is the portal at its owner (the process this connection registered with).
func (p *Portal) object() dbus.BusObject {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.obj
}

// missing says whether a call failed because the object, interface or method is not there.
func missing(err error) bool {
	var e dbus.Error
	if !errors.As(err, &e) {
		return false
	}
	switch e.Name {
	case "org.freedesktop.DBus.Error.UnknownMethod", "org.freedesktop.DBus.Error.UnknownInterface", "org.freedesktop.DBus.Error.UnknownObject":
		return true
	}
	return gone(err)
}

// gone says whether nothing on the bus answers for the portal at all.
func gone(err error) bool {
	var e dbus.Error
	return errors.As(err, &e) && (e.Name == "org.freedesktop.DBus.Error.ServiceUnknown" || e.Name == "org.freedesktop.DBus.Error.NameHasNoOwner")
}

// Close ends the connection, and every session still open with it.
func (p *Portal) Close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	sessions := make([]*Session, 0, len(p.sessions))
	for _, s := range p.sessions {
		sessions = append(sessions, s)
	}
	p.mu.Unlock()
	for _, s := range sessions {
		s.Close()
	}
	p.bus.RemoveSignal(p.sigs)
	p.bus.Close()
}

// Versions are the versions of the portal's interfaces the client uses; one the desktop does not have is absent.
func (p *Portal) Versions() map[string]uint32 {
	out := map[string]uint32{}
	ctx, cancel := context.WithTimeout(context.Background(), OpenTimeout)
	defer cancel()
	obj := p.object()
	for _, iface := range Interfaces {
		var v dbus.Variant
		if err := obj.CallWithContext(ctx, "org.freedesktop.DBus.Properties.Get", 0, iface, "version").Store(&v); err != nil {
			continue
		}
		if n, ok := v.Value().(uint32); ok {
			out[iface] = n
		}
	}
	return out
}

// route hands each signal of the portal to the request or session it is for.
func (p *Portal) route() {
	for s := range p.sigs {
		if s.Name == "org.freedesktop.DBus.NameOwnerChanged" && s.Sender == "org.freedesktop.DBus" {
			if len(s.Body) == 3 {
				name, _ := s.Body[0].(string)
				old, _ := s.Body[1].(string)
				if name == Name && old != "" && old == p.ownerName() {
					p.lost()
				}
			}
			continue
		}
		if s.Sender != p.ownerName() {
			continue
		}
		switch s.Name {
		case requestIface + ".Response":
			p.mu.Lock()
			ch := p.waits[s.Path]
			p.mu.Unlock()
			if ch != nil {
				select {
				case ch <- s:
				default:
				}
			}
		case GlobalShortcuts + "." + activatedMember:
			p.activated(s)
		case GlobalShortcuts + "." + changedMember:
			p.shortcutsChanged(s)
		case sessionIface + ".Closed":
			p.mu.Lock()
			sess := p.sessions[s.Path]
			p.mu.Unlock()
			if sess != nil {
				sess.ended()
			}
		}
	}
}

func (p *Portal) ownerName() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.owner
}

func (p *Portal) timeout() time.Duration {
	if p.Timeout > 0 {
		return p.Timeout
	}
	return DefaultTimeout
}

// matchOf is the match rule for one signal of the portal on one object.
func matchOf(obj dbus.ObjectPath, iface, member string) []dbus.MatchOption {
	return []dbus.MatchOption{dbus.WithMatchSender(Name), dbus.WithMatchObjectPath(obj), dbus.WithMatchInterface(iface), dbus.WithMatchMember(member)}
}

// listen subscribes to the Response of a request before the request is made, as the documentation asks: a desktop
// can answer before the call itself returns.
func (p *Portal) listen(handle dbus.ObjectPath) (chan *dbus.Signal, func(), error) {
	ch := make(chan *dbus.Signal, 1)
	m := matchOf(handle, requestIface, "Response")
	p.mu.Lock()
	p.waits[handle] = ch
	p.mu.Unlock()
	if err := p.bus.AddMatchSignal(m...); err != nil {
		p.mu.Lock()
		delete(p.waits, handle)
		p.mu.Unlock()
		return nil, nil, err
	}
	return ch, func() {
		p.bus.RemoveMatchSignal(m...)
		p.mu.Lock()
		delete(p.waits, handle)
		p.mu.Unlock()
	}, nil
}

// Request makes a request of the portal (args, then its options, last) and waits for the desktop's answer: its results
// for a yes, ErrDenied, ErrEnded, ErrSlow (the request is then closed, and the desktop's dialog with it), ErrMissing,
// or the context's error.
func (p *Portal) Request(ctx context.Context, iface, method string, opts map[string]dbus.Variant, args ...any) (map[string]dbus.Variant, error) {
	if p.isGone() {
		return nil, ErrGone
	}
	if opts == nil {
		opts = map[string]dbus.Variant{}
	}
	token := newToken()
	opts["handle_token"] = dbus.MakeVariant(token)
	handle := dbus.ObjectPath(RequestPath(p.me, token))
	ch, stop, err := p.listen(handle)
	if err != nil {
		return nil, err
	}
	defer stop()
	var got dbus.ObjectPath
	call := p.object().CallWithContext(ctx, iface+"."+method, 0, append(args, opts)...)
	if call.Err != nil {
		if gone(call.Err) { // the owner left before its leaving was heard
			p.lost()
			return nil, ErrGone
		}
		if missing(call.Err) {
			return nil, fmt.Errorf("%w: %s", ErrMissing, iface)
		}
		return nil, call.Err
	}
	if err := call.Store(&got); err != nil {
		return nil, err
	}
	other := ch
	if got != handle { // a portal older than 0.9 names the request itself: its answer can come only after this
		var stopOther func()
		if other, stopOther, err = p.listen(got); err != nil {
			p.closeRequest(got)
			return nil, err
		}
		defer stopOther()
	}
	timer := time.NewTimer(p.timeout())
	defer timer.Stop()
	var s *dbus.Signal
	select {
	case s = <-ch:
	case s = <-other:
	case <-timer.C:
		p.closeRequest(got)
		return nil, ErrSlow
	case <-ctx.Done():
		p.closeRequest(got)
		return nil, ctx.Err()
	case <-p.gone: // the process that had the request is gone: no answer comes
		return nil, ErrGone
	}
	return answerOf(s)
}

// closeRequest ends a request the client no longer waits for: the desktop closes its dialog, and sends no Response.
func (p *Portal) closeRequest(h dbus.ObjectPath) {
	p.bus.Object(p.ownerName(), h).Call(requestIface+".Close", 0)
}

// answerOf reads a Response: 0 is a yes with its results, 1 the person's no, 2 a dialog closed some other way.
func answerOf(s *dbus.Signal) (map[string]dbus.Variant, error) {
	if len(s.Body) != 2 {
		return nil, errors.New("the desktop's answer has no results")
	}
	code, _ := s.Body[0].(uint32)
	results, _ := s.Body[1].(map[string]dbus.Variant)
	switch code {
	case 0:
		if results == nil {
			results = map[string]dbus.Variant{}
		}
		return results, nil
	case 1:
		return nil, ErrDenied
	case 2:
		return nil, ErrEnded
	}
	return nil, fmt.Errorf("the desktop answered %d", code)
}

// Shot takes a still of the whole screen through the Screenshot portal without its own picker (interactive false):
// the address of the picture the desktop wrote. The first time, the desktop asks the person.
func (p *Portal) Shot(ctx context.Context) (string, error) {
	res, err := p.Request(ctx, Screenshot, "Screenshot", map[string]dbus.Variant{"interactive": dbus.MakeVariant(false)}, "")
	if err != nil {
		return "", err
	}
	uri, _ := res["uri"].Value().(string)
	if uri == "" {
		return "", errors.New("the desktop gave no picture")
	}
	return uri, nil
}

// Call calls a method of the portal that is no request (RemoteDesktop's Notify methods).
func (p *Portal) Call(iface, method string, args ...any) error {
	if p.isGone() {
		return ErrGone
	}
	err := p.object().Call(iface+"."+method, 0, args...).Err
	switch {
	case err != nil && gone(err):
		p.lost()
		return ErrGone
	case err != nil && missing(err):
		return fmt.Errorf("%w: %s", ErrMissing, iface)
	}
	return err
}

// A Session is a session of RemoteDesktop, ScreenCast or GlobalShortcuts: open until the client closes it or the
// desktop does (the person stopped the sharing in the top bar), when Done is closed.
type Session struct {
	Path dbus.ObjectPath

	p       *Portal
	once    sync.Once
	closing sync.Once // one Close goes to the desktop, whoever closes it: a batch's end and a quit can meet
	done    chan struct{}
	stop    func()
}

// Done is closed when the session ended, on either side.
func (s *Session) Done() <-chan struct{} { return s.done }

func (s *Session) ended() {
	s.once.Do(func() {
		close(s.done)
		s.p.mu.Lock()
		delete(s.p.sessions, s.Path)
		s.p.mu.Unlock()
		s.stop()
	})
}

// Close ends the session: the desktop takes its sharing mark away.
func (s *Session) Close() error {
	var err error
	s.closing.Do(func() {
		select {
		case <-s.done:
			return
		default:
		}
		err = s.p.bus.Object(s.p.ownerName(), s.Path).Call(sessionIface+".Close", 0).Err
		s.ended()
		if err != nil && missing(err) {
			err = nil // the desktop had closed it already, or its process is gone and the session with it
		}
	})
	return err
}

// CreateSession makes a session of an interface (RemoteDesktop, ScreenCast, GlobalShortcuts) named by a token of the
// client's own; its Closed signal is listened to before it exists.
func (p *Portal) CreateSession(ctx context.Context, iface string) (*Session, error) {
	if p.isGone() {
		return nil, ErrGone
	}
	token := newToken()
	path := dbus.ObjectPath(SessionPath(p.me, token))
	m := matchOf(path, sessionIface, "Closed")
	if err := p.bus.AddMatchSignal(m...); err != nil {
		return nil, err
	}
	s := &Session{Path: path, p: p, done: make(chan struct{}), stop: func() { p.bus.RemoveMatchSignal(m...) }}
	p.mu.Lock()
	p.sessions[path] = s
	p.mu.Unlock()
	res, err := p.Request(ctx, iface, "CreateSession", map[string]dbus.Variant{"session_handle_token": dbus.MakeVariant(token)})
	if err != nil {
		s.ended()
		return nil, err
	}
	if h, _ := res["session_handle"].Value().(string); h != "" && dbus.ObjectPath(h) != path {
		// An older portal named the session itself.
		s.ended()
		path = dbus.ObjectPath(h)
		m = matchOf(path, sessionIface, "Closed")
		if err := p.bus.AddMatchSignal(m...); err != nil {
			return nil, err
		}
		s = &Session{Path: path, p: p, done: make(chan struct{}), stop: func() { p.bus.RemoveMatchSignal(m...) }}
		p.mu.Lock()
		p.sessions[path] = s
		p.mu.Unlock()
	}
	return s, nil
}

// MoveToScope starts a systemd user scope named for the app id (ScopeUnit) with the process pid in it, as systemd-run
// --scope does, through the user manager on the bus.
func MoveToScope(bus *dbus.Conn, appID string, pid int) error {
	props := []struct {
		Name  string
		Value dbus.Variant
	}{
		{"PIDs", dbus.MakeVariant([]uint32{uint32(pid)})},
		{"Description", dbus.MakeVariant("Sleutel client")},
		{"CollectMode", dbus.MakeVariant("inactive-or-failed")},
	}
	aux := []struct {
		Name  string
		Props []struct {
			Name  string
			Value dbus.Variant
		}
	}{}
	var job dbus.ObjectPath
	return bus.Object("org.freedesktop.systemd1", "/org/freedesktop/systemd1").Call("org.freedesktop.systemd1.Manager.StartTransientUnit", 0,
		ScopeUnit(appID, pid), "fail", props, aux).Store(&job)
}

// EnsureAppScope puts the client in a scope named for its app id where it is in none yet, for a portal without the
// host app registry: it reads its cgroup (cgroup, /proc/self/cgroup), asks the user manager for the scope and waits
// until the move shows, for at most wait.
func EnsureAppScope(bus *dbus.Conn, appID string, cgroup func() string, wait time.Duration) error {
	if AppIDOfCgroup(cgroup()) == appID {
		return nil
	}
	if err := MoveToScope(bus, appID, os.Getpid()); err != nil {
		return err
	}
	for end := time.Now().Add(wait); ; time.Sleep(20 * time.Millisecond) {
		if AppIDOfCgroup(cgroup()) == appID {
			return nil
		}
		if time.Now().After(end) {
			return errors.New("the client's scope did not start")
		}
	}
}

// SelfCgroup reads /proc/self/cgroup.
func SelfCgroup() string {
	b, _ := os.ReadFile("/proc/self/cgroup")
	return strings.TrimSpace(string(b))
}
