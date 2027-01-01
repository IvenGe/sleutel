//go:build linux

// A pretend xdg-desktop-portal for the tests (DESIGN device-control §6.2, step P9): it takes the portal's name on the
// test's own bus and exports org.freedesktop.portal.Desktop at /org/freedesktop/portal/desktop with the interfaces the
// client uses (the host app registry, Screenshot, RemoteDesktop, ScreenCast, GlobalShortcuts, and their Request and
// Session objects), named and answered as the portal documentation says: a request's handle is
// /org/freedesktop/portal/desktop/request/SENDER/TOKEN and a session's /org/freedesktop/portal/desktop/session/SENDER/TOKEN,
// SENDER the caller's unique name without its ':' and with '_' for each '.'. It records every call in order, and a
// test tells it how to answer: allowed, the person said no (response 1), the dialog was closed (2), slowly or never,
// a session the desktop closes, an interface it does not have. No GNOME or KDE runs here; what only they can show is on
// the owner's checklist in clients/README.md.
package testbus

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

// The portal's names, as xdg-desktop-portal has them.
const (
	PortalName     = "org.freedesktop.portal.Desktop"
	PortalPath     = dbus.ObjectPath("/org/freedesktop/portal/desktop")
	RegistryIface  = "org.freedesktop.host.portal.Registry"
	ScreenshotIf   = "org.freedesktop.portal.Screenshot"
	RemoteIface    = "org.freedesktop.portal.RemoteDesktop"
	ScreenCastIf   = "org.freedesktop.portal.ScreenCast"
	ShortcutsIface = "org.freedesktop.portal.GlobalShortcuts"
	RequestIface   = "org.freedesktop.portal.Request"
	SessionIface   = "org.freedesktop.portal.Session"
)

// A PortalCall is one call the pretend portal had: who made it, the interface and method (Interface.Method), the object
// it was made on, its options and its other arguments, and the request or session handle it answered with.
type PortalCall struct {
	Sender  string
	Method  string
	Path    dbus.ObjectPath
	Options map[string]dbus.Variant
	Args    []any
	Handle  dbus.ObjectPath
}

// A PortalAnswer is how the pretend desktop answers one request: its response (0 allowed, 1 the person said no, 2 the
// dialog was closed some other way), its results, after how long, or never (a desktop whose dialog nobody answers).
type PortalAnswer struct {
	Response uint32
	Results  map[string]dbus.Variant
	Delay    time.Duration
	Never    bool
}

// ScreenshotDenied is xdg-desktop-portal's answer to a screenshot the person denied in its dialog, and to every later
// one from the no it keeps: response 2, not 1 (src/screenshot.c of 1.20).
var ScreenshotDenied = PortalAnswer{Response: 2}

// A Stream is a monitor of a RemoteDesktop session with a ScreenCast source: its PipeWire node id, where it is and its
// size in the desktop's logical pixels.
type Stream struct {
	ID         uint32
	X, Y, W, H int32
}

// A Portal is the pretend xdg-desktop-portal on a bus of the test's.
type Portal struct {
	conn *dbus.Conn

	mu         sync.Mutex
	calls      []PortalCall
	versions   map[string]uint32
	registered map[string]string // sender → its app id
	called     map[string]bool   // senders that called anything but Register: Register then fails, as the portal's does
	answers    map[string][]PortalAnswer
	requests   map[dbus.ObjectPath]bool // open requests (true until answered or closed)
	sessions   map[dbus.ObjectPath]string
	started    map[dbus.ObjectPath]bool // sessions that were started (RemoteDesktop.Start)
	closed     []dbus.ObjectPath        // sessions closed, by the client or by the desktop
	token      int
	shots      int

	// Dir is where the pretend desktop writes its screenshots; Picture is what they show.
	Dir     string
	Picture image.Image
	// DesktopDirs, when set, are the folders where Register looks for <app id>.desktop: without one there it fails,
	// so that a test sees the client write the file before it registers.
	DesktopDirs []string
	// Streams are the monitors RemoteDesktop.Start names; Token the restore token it gives with persist_mode 2.
	Streams []Stream
	// HoldRegister keeps Register from answering for a while (a portal that hangs).
	HoldRegister time.Duration
}

// DefaultVersions are the interfaces and versions of a current GNOME or KDE portal.
func DefaultVersions() map[string]uint32 {
	return map[string]uint32{RegistryIface: 1, ScreenshotIf: 2, RemoteIface: 2, ScreenCastIf: 5, ShortcutsIface: 1}
}

// ServePortal serves a pretend portal on the bus at addr with the interfaces of versions (nil for DefaultVersions); an
// interface left out is one this desktop does not have.
func ServePortal(addr string, versions map[string]uint32, dir string) (*Portal, error) {
	if versions == nil {
		versions = DefaultVersions()
	}
	c, err := connect(addr)
	if err != nil {
		return nil, err
	}
	p := &Portal{conn: c, versions: versions, registered: map[string]string{}, called: map[string]bool{}, answers: map[string][]PortalAnswer{},
		requests: map[dbus.ObjectPath]bool{}, sessions: map[dbus.ObjectPath]string{}, started: map[dbus.ObjectPath]bool{}, Dir: dir,
		Picture: TestPicture(64, 40), Streams: []Stream{{ID: 51, W: 1920, H: 1080}}}
	exports := map[string]any{
		RegistryIface:  registry{p},
		ScreenshotIf:   shooter{p},
		RemoteIface:    remote{p},
		ScreenCastIf:   cast{p},
		ShortcutsIface: shortcuts{p},
	}
	for iface, v := range exports {
		if _, ok := versions[iface]; !ok {
			continue
		}
		if err := c.Export(v, PortalPath, iface); err != nil {
			c.Close()
			return nil, err
		}
	}
	if err := c.Export(props{p}, PortalPath, propsIface); err != nil {
		c.Close()
		return nil, err
	}
	if r, err := c.RequestName(PortalName, dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		c.Close()
		return nil, fmt.Errorf("the pretend portal could not take its name: %v", err)
	}
	return p, nil
}

// TestPicture is a picture of w×h pixels whose colours tell where each pixel is: red grows to the right, green down.
func TestPicture(w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x * 255 / max(w-1, 1)), uint8(y * 255 / max(h-1, 1)), 0x40, 0xff})
		}
	}
	return img
}

// Close takes the pretend portal off the bus.
func (p *Portal) Close() { p.conn.Close() }

// Set changes the pretend desktop (its Streams, HoldRegister, DesktopDirs) under its lock: its methods run on the bus's
// goroutines, which a test's plain write does not happen before.
func (p *Portal) Set(fn func(p *Portal)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	fn(p)
}

// Answer queues the answers of the next requests of a method (Interface.Method); a request with none queued is allowed.
func (p *Portal) Answer(method string, as ...PortalAnswer) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.answers[method] = append(p.answers[method], as...)
}

// Calls are the calls the pretend portal had, in order.
func (p *Portal) Calls() []PortalCall {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]PortalCall(nil), p.calls...)
}

// Methods are the methods of the calls, in order (Interface.Method).
func (p *Portal) Methods() []string {
	var out []string
	for _, c := range p.Calls() {
		out = append(out, c.Method)
	}
	return out
}

// AppID is the app id a sender registered, "" for none.
func (p *Portal) AppID(sender string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.registered[sender]
}

// Open says whether a request is still waiting for its answer (not answered and not closed).
func (p *Portal) Open(handle dbus.ObjectPath) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.requests[handle]
}

// Unclosed are the sessions that were started and are not closed.
func (p *Portal) Unclosed() []dbus.ObjectPath {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []dbus.ObjectPath
	for s := range p.started {
		if _, open := p.sessions[s]; open {
			out = append(out, s)
		}
	}
	return out
}

// Shots counts the screenshots the pretend desktop wrote.
func (p *Portal) Shots() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.shots
}

// CloseSession closes a session as the desktop does (the person stopped the sharing in its top bar): its Closed signal.
func (p *Portal) CloseSession(s dbus.ObjectPath) {
	p.mu.Lock()
	_, open := p.sessions[s]
	delete(p.sessions, s)
	if open {
		p.closed = append(p.closed, s)
	}
	p.mu.Unlock()
	if open {
		p.conn.Emit(s, SessionIface+".Closed", map[string]dbus.Variant{})
	}
}

// Escaped is a unique name as the portal puts it in an object path: without the ':' and with '_' for each '.'.
func Escaped(sender string) string {
	return strings.ReplaceAll(strings.TrimPrefix(sender, ":"), ".", "_")
}

// record writes down a call; every call but Register ties its sender to whatever app id it has by then.
func (p *Portal) record(c PortalCall) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls = append(p.calls, c)
	if c.Method != RegistryIface+".Register" {
		p.called[c.Sender] = true
	}
}

func (p *Portal) nextToken() string {
	p.token++
	return fmt.Sprintf("t%d", p.token)
}

// handleOf is the object path of a request or a session the sender named with its token (opts[key]), or one of the
// portal's own making when it named none.
func (p *Portal) handleOf(kind string, sender dbus.Sender, opts map[string]dbus.Variant, key string) dbus.ObjectPath {
	token, _ := opts[key].Value().(string)
	p.mu.Lock()
	if token == "" {
		token = p.nextToken()
	}
	p.mu.Unlock()
	return dbus.ObjectPath(string(PortalPath) + "/" + kind + "/" + Escaped(string(sender)) + "/" + token)
}

// request answers a request of a method at its handle: at once (the signal before the method's own reply, which a
// client that subscribes only after the call misses, as the portal documentation warns), later, or never.
func (p *Portal) request(method string, handle dbus.ObjectPath, results func() map[string]dbus.Variant) {
	p.mu.Lock()
	var a PortalAnswer
	if q := p.answers[method]; len(q) > 0 {
		a, p.answers[method] = q[0], q[1:]
	}
	p.requests[handle] = true
	p.mu.Unlock()
	p.conn.Export(request{p, handle}, handle, RequestIface)
	if a.Never {
		return
	}
	send := func() {
		p.mu.Lock()
		open := p.requests[handle]
		p.requests[handle] = false
		p.mu.Unlock()
		if !open {
			return // closed by the client: no Response, as the documentation says
		}
		res := a.Results
		if res == nil && a.Response == 0 && results != nil {
			res = results()
		}
		if res == nil {
			res = map[string]dbus.Variant{}
		}
		p.conn.Emit(handle, RequestIface+".Response", a.Response, res)
		p.conn.Export(nil, handle, RequestIface)
	}
	if a.Delay == 0 {
		send()
		return
	}
	time.AfterFunc(a.Delay, send)
}

// The request object: Close ends the request, and no Response comes.
type request struct {
	p      *Portal
	handle dbus.ObjectPath
}

func (r request) Close(sender dbus.Sender) *dbus.Error {
	r.p.record(PortalCall{Sender: string(sender), Method: RequestIface + ".Close", Path: r.handle})
	r.p.mu.Lock()
	r.p.requests[r.handle] = false
	r.p.mu.Unlock()
	r.p.conn.Export(nil, r.handle, RequestIface)
	return nil
}

// The session object: Close ends it, and the desktop's sharing mark with it.
type session1 struct {
	p    *Portal
	path dbus.ObjectPath
}

func (s session1) Close(sender dbus.Sender) *dbus.Error {
	s.p.record(PortalCall{Sender: string(sender), Method: SessionIface + ".Close", Path: s.path})
	s.p.mu.Lock()
	if _, open := s.p.sessions[s.path]; open {
		delete(s.p.sessions, s.path)
		s.p.closed = append(s.p.closed, s.path)
	}
	s.p.mu.Unlock()
	s.p.conn.Export(nil, s.path, SessionIface)
	return nil
}

func failed(text string) *dbus.Error {
	return dbus.NewError("org.freedesktop.portal.Error.Failed", []any{text})
}

// The host app registry: Register ties the caller's connection to an app id, before any other call (§6.2).
type registry struct{ p *Portal }

func (r registry) Register(sender dbus.Sender, appID string, opts map[string]dbus.Variant) *dbus.Error {
	r.p.record(PortalCall{Sender: string(sender), Method: RegistryIface + ".Register", Path: PortalPath, Options: opts, Args: []any{appID}})
	r.p.mu.Lock()
	hold := r.p.HoldRegister
	r.p.mu.Unlock()
	time.Sleep(hold)
	r.p.mu.Lock()
	defer r.p.mu.Unlock()
	if r.p.called[string(sender)] || r.p.registered[string(sender)] != "" {
		return failed("Connection already associated with an application ID")
	}
	if appID == "" || !strings.Contains(appID, ".") {
		return dbus.NewError("org.freedesktop.portal.Error.InvalidArgument", []any{"Invalid app ID"})
	}
	if len(r.p.DesktopDirs) > 0 {
		found := false
		for _, d := range r.p.DesktopDirs {
			if _, err := os.Stat(filepath.Join(d, appID+".desktop")); err == nil {
				found = true
			}
		}
		if !found {
			return dbus.NewError("org.freedesktop.portal.Error.InvalidArgument", []any{"No .desktop file for " + appID})
		}
	}
	r.p.registered[string(sender)] = appID
	return nil
}

// Screenshot: a still of the whole screen, written as a PNG whose address the Response gives.
type shooter struct{ p *Portal }

func (s shooter) Screenshot(sender dbus.Sender, parent string, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	h := s.p.handleOf("request", sender, opts, "handle_token")
	s.p.record(PortalCall{Sender: string(sender), Method: ScreenshotIf + ".Screenshot", Path: PortalPath, Options: opts, Args: []any{parent}, Handle: h})
	s.p.request(ScreenshotIf+".Screenshot", h, func() map[string]dbus.Variant {
		s.p.mu.Lock()
		s.p.shots++
		n := s.p.shots
		s.p.mu.Unlock()
		path := filepath.Join(s.p.Dir, fmt.Sprintf("Screenshot from test %d.png", n))
		f, err := os.Create(path)
		if err != nil {
			return map[string]dbus.Variant{}
		}
		png.Encode(f, s.p.Picture)
		f.Close()
		u := url.URL{Scheme: "file", Path: path}
		return map[string]dbus.Variant{"uri": dbus.MakeVariant(u.String())}
	})
	return h, nil
}

// createSession makes a session at the handle the sender named, answered on a request like any other.
func (p *Portal) createSession(iface string, sender dbus.Sender, opts map[string]dbus.Variant) dbus.ObjectPath {
	h := p.handleOf("request", sender, opts, "handle_token")
	s := p.handleOf("session", sender, opts, "session_handle_token")
	p.record(PortalCall{Sender: string(sender), Method: iface + ".CreateSession", Path: PortalPath, Options: opts, Handle: h, Args: []any{s}})
	p.mu.Lock()
	var refused bool
	if q := p.answers[iface+".CreateSession"]; len(q) > 0 && q[0].Response != 0 {
		refused = true
	}
	if !refused {
		p.sessions[s] = string(sender)
	}
	p.mu.Unlock()
	if !refused {
		p.conn.Export(session1{p, s}, s, SessionIface)
	}
	p.request(iface+".CreateSession", h, func() map[string]dbus.Variant {
		return map[string]dbus.Variant{"session_handle": dbus.MakeVariant(string(s))}
	})
	return h
}

// ownSession checks that a session is open and the sender's.
func (p *Portal) ownSession(sender dbus.Sender, s dbus.ObjectPath) *dbus.Error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sessions[s] != string(sender) {
		return failed("Invalid session")
	}
	return nil
}

// RemoteDesktop: the mouse and keyboard, after the desktop's dialog at Start.
type remote struct{ p *Portal }

func (r remote) CreateSession(sender dbus.Sender, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	return r.p.createSession(RemoteIface, sender, opts), nil
}

func (r remote) SelectDevices(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	h := r.p.handleOf("request", sender, opts, "handle_token")
	r.p.record(PortalCall{Sender: string(sender), Method: RemoteIface + ".SelectDevices", Path: s, Options: opts, Handle: h})
	if err := r.p.ownSession(sender, s); err != nil {
		return "", err
	}
	r.p.request(RemoteIface+".SelectDevices", h, nil)
	return h, nil
}

func (r remote) Start(sender dbus.Sender, s dbus.ObjectPath, parent string, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	h := r.p.handleOf("request", sender, opts, "handle_token")
	r.p.record(PortalCall{Sender: string(sender), Method: RemoteIface + ".Start", Path: s, Options: opts, Args: []any{parent}, Handle: h})
	if err := r.p.ownSession(sender, s); err != nil {
		return "", err
	}
	r.p.mu.Lock()
	r.p.started[s] = true
	streams := append([]Stream(nil), r.p.Streams...)
	r.p.token++
	tok := fmt.Sprintf("restore-%d", r.p.token)
	r.p.mu.Unlock()
	r.p.request(RemoteIface+".Start", h, func() map[string]dbus.Variant {
		var ss []struct {
			ID    uint32
			Props map[string]dbus.Variant
		}
		for _, st := range streams {
			ss = append(ss, struct {
				ID    uint32
				Props map[string]dbus.Variant
			}{st.ID, map[string]dbus.Variant{"position": dbus.MakeVariant(struct{ X, Y int32 }{st.X, st.Y}), "size": dbus.MakeVariant(struct{ W, H int32 }{st.W, st.H}), "source_type": dbus.MakeVariant(uint32(1))}})
		}
		return map[string]dbus.Variant{"devices": dbus.MakeVariant(uint32(3)), "streams": dbus.MakeVariant(ss), "restore_token": dbus.MakeVariant(tok), "persist_mode": dbus.MakeVariant(uint32(2))}
	})
	return h, nil
}

func (r remote) notify(sender dbus.Sender, method string, s dbus.ObjectPath, opts map[string]dbus.Variant, args ...any) *dbus.Error {
	r.p.record(PortalCall{Sender: string(sender), Method: RemoteIface + "." + method, Path: s, Options: opts, Args: args})
	r.p.mu.Lock()
	started := r.p.started[s]
	r.p.mu.Unlock()
	if !started {
		return failed("Session not started")
	}
	return r.p.ownSession(sender, s)
}

func (r remote) NotifyPointerMotion(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, dx, dy float64) *dbus.Error {
	return r.notify(sender, "NotifyPointerMotion", s, opts, dx, dy)
}

func (r remote) NotifyPointerMotionAbsolute(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, stream uint32, x, y float64) *dbus.Error {
	return r.notify(sender, "NotifyPointerMotionAbsolute", s, opts, stream, x, y)
}

func (r remote) NotifyPointerButton(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, button int32, state uint32) *dbus.Error {
	return r.notify(sender, "NotifyPointerButton", s, opts, button, state)
}

func (r remote) NotifyPointerAxis(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, dx, dy float64) *dbus.Error {
	return r.notify(sender, "NotifyPointerAxis", s, opts, dx, dy)
}

func (r remote) NotifyPointerAxisDiscrete(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, axis uint32, steps int32) *dbus.Error {
	return r.notify(sender, "NotifyPointerAxisDiscrete", s, opts, axis, steps)
}

func (r remote) NotifyKeyboardKeycode(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, keycode int32, state uint32) *dbus.Error {
	return r.notify(sender, "NotifyKeyboardKeycode", s, opts, keycode, state)
}

func (r remote) NotifyKeyboardKeysym(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant, keysym int32, state uint32) *dbus.Error {
	return r.notify(sender, "NotifyKeyboardKeysym", s, opts, keysym, state)
}

// ScreenCast: SelectSources on a RemoteDesktop session gives its absolute pointer a monitor to move on.
type cast struct{ p *Portal }

func (c cast) CreateSession(sender dbus.Sender, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	return c.p.createSession(ScreenCastIf, sender, opts), nil
}

func (c cast) SelectSources(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	h := c.p.handleOf("request", sender, opts, "handle_token")
	c.p.record(PortalCall{Sender: string(sender), Method: ScreenCastIf + ".SelectSources", Path: s, Options: opts, Handle: h})
	if err := c.p.ownSession(sender, s); err != nil {
		return "", err
	}
	c.p.request(ScreenCastIf+".SelectSources", h, nil)
	return h, nil
}

// GlobalShortcuts: the stop key on a Wayland desktop.
type shortcuts struct{ p *Portal }

func (g shortcuts) CreateSession(sender dbus.Sender, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	return g.p.createSession(ShortcutsIface, sender, opts), nil
}

func (g shortcuts) BindShortcuts(sender dbus.Sender, s dbus.ObjectPath, list []struct {
	ID    string
	Props map[string]dbus.Variant
}, parent string, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	h := g.p.handleOf("request", sender, opts, "handle_token")
	g.p.record(PortalCall{Sender: string(sender), Method: ShortcutsIface + ".BindShortcuts", Path: s, Options: opts, Args: []any{list, parent}, Handle: h})
	if err := g.p.ownSession(sender, s); err != nil {
		return "", err
	}
	// The desktop binds each shortcut to its preferred trigger, as one does after its dialog, and names the trigger.
	g.p.request(ShortcutsIface+".BindShortcuts", h, func() map[string]dbus.Variant {
		var bound []struct {
			ID    string
			Props map[string]dbus.Variant
		}
		for _, sc := range list {
			trigger, _ := sc.Props["preferred_trigger"].Value().(string)
			bound = append(bound, struct {
				ID    string
				Props map[string]dbus.Variant
			}{sc.ID, map[string]dbus.Variant{"description": sc.Props["description"], "trigger_description": dbus.MakeVariant(trigger)}})
		}
		return map[string]dbus.Variant{"shortcuts": dbus.MakeVariant(bound)}
	})
	return h, nil
}

// ChangeShortcuts changes a bound shortcut's key as the desktop's settings do: the ShortcutsChanged signal of the
// session, with the trigger the desktop names ("" for no key).
func (p *Portal) ChangeShortcuts(s dbus.ObjectPath, id, trigger string) {
	props := map[string]dbus.Variant{}
	if trigger != "" {
		props["trigger_description"] = dbus.MakeVariant(trigger)
	}
	p.conn.Emit(PortalPath, ShortcutsIface+".ShortcutsChanged", s, []struct {
		ID    string
		Props map[string]dbus.Variant
	}{{id, props}})
}

// Activate presses a bound shortcut as the desktop tells it: the Activated signal of the session.
func (p *Portal) Activate(s dbus.ObjectPath, id string) {
	p.conn.Emit(PortalPath, ShortcutsIface+".Activated", s, id, uint64(time.Now().UnixMilli()), map[string]dbus.Variant{})
}

// The properties of the portal object: each interface's version, read through org.freedesktop.DBus.Properties as a
// call like any other (before Register, it ties the connection to no app id).
type props struct{ p *Portal }

func (pr props) value(iface, name string) (dbus.Variant, *dbus.Error) {
	v, ok := pr.p.versions[iface]
	if !ok {
		return dbus.Variant{}, dbus.NewError("org.freedesktop.DBus.Error.UnknownInterface", []any{"No such interface “" + iface + "”"})
	}
	switch name {
	case "version":
		return dbus.MakeVariant(v), nil
	case "AvailableDeviceTypes":
		return dbus.MakeVariant(uint32(7)), nil
	case "AvailableSourceTypes":
		return dbus.MakeVariant(uint32(7)), nil
	}
	return dbus.Variant{}, dbus.NewError("org.freedesktop.DBus.Error.UnknownProperty", []any{"No such property “" + name + "”"})
}

func (pr props) Get(sender dbus.Sender, iface, name string) (dbus.Variant, *dbus.Error) {
	pr.p.record(PortalCall{Sender: string(sender), Method: propsIface + ".Get", Path: PortalPath, Args: []any{iface, name}})
	return pr.value(iface, name)
}

func (pr props) GetAll(sender dbus.Sender, iface string) (map[string]dbus.Variant, *dbus.Error) {
	pr.p.record(PortalCall{Sender: string(sender), Method: propsIface + ".GetAll", Path: PortalPath, Args: []any{iface}})
	v, err := pr.value(iface, "version")
	if err != nil {
		return nil, err
	}
	return map[string]dbus.Variant{"version": v}, nil
}

// A Systemd is a pretend systemd user manager: it records the transient units the client asks for (the scope a client
// starts itself in where the portal has no host app registry, §6.2).
type Systemd struct {
	conn  *dbus.Conn
	mu    sync.Mutex
	units []Unit
}

// A Unit is a transient unit a client asked for: its name, mode and properties.
type Unit struct {
	Name, Mode string
	Props      map[string]dbus.Variant
}

type manager1 struct{ s *Systemd }

func (m manager1) StartTransientUnit(name, mode string, props []struct {
	Name  string
	Value dbus.Variant
}, aux []struct {
	Name  string
	Props []struct {
		Name  string
		Value dbus.Variant
	}
}) (dbus.ObjectPath, *dbus.Error) {
	u := Unit{Name: name, Mode: mode, Props: map[string]dbus.Variant{}}
	for _, p := range props {
		u.Props[p.Name] = p.Value
	}
	m.s.mu.Lock()
	m.s.units = append(m.s.units, u)
	n := len(m.s.units)
	m.s.mu.Unlock()
	return dbus.ObjectPath(fmt.Sprintf("/org/freedesktop/systemd1/job/%d", n)), nil
}

// ServeSystemd serves a pretend systemd user manager on the bus at addr.
func ServeSystemd(addr string) (*Systemd, error) {
	c, err := connect(addr)
	if err != nil {
		return nil, err
	}
	s := &Systemd{conn: c}
	if err := c.Export(manager1{s}, "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"); err != nil {
		c.Close()
		return nil, err
	}
	if r, err := c.RequestName("org.freedesktop.systemd1", dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		c.Close()
		return nil, fmt.Errorf("the pretend systemd could not take its name: %v", err)
	}
	return s, nil
}

// Units are the transient units asked for, in order.
func (s *Systemd) Units() []Unit {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Unit(nil), s.units...)
}

// Close takes the pretend systemd off the bus.
func (s *Systemd) Close() { s.conn.Close() }
