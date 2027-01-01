//go:build linux

// The mouse and keyboard and the stop key through the desktop's portal (DESIGN device-control §1.8, §2.7, §6.2, step
// P9). A RemoteDesktop session is made as the portal documentation asks: CreateSession, then SelectDevices (the
// keyboard and the pointer, kept until the person revokes them, with the restore token of the session before), then
// SelectSources on the same session (the monitors, for absolute positions), then Start, which shows the desktop's own
// dialog unless the token stands for a choice the person made already. Every no of the desktop closes the session
// again, so that no session is left that the client did not start for a batch. The stop key is a shortcut the
// desktop binds after its own dialog (GNOME 48 and later, KDE); only its press, from the portal itself and for the
// client's own session, stops Sleutel.
package portal

import (
	"context"
	"errors"

	"github.com/godbus/dbus/v5"
)

// The devices of SelectDevices and Start (a bit each) and the source types of SelectSources.
const (
	deviceKeyboard uint32 = 1
	devicePointer  uint32 = 2
	sourceMonitor  uint32 = 1
	persistRevoked uint32 = 2 // kept until the person revokes it in their desktop's settings
)

// A Stream is a screen the desktop shares with a session: its PipeWire node id, where it is and its size in the
// desktop's logical pixels.
type Stream struct {
	ID         uint32
	X, Y, W, H int32
}

// A Remote is a started RemoteDesktop session: the screens the desktop shares with it, and the Notify methods, which
// the desktop takes only from the connection that started it.
type Remote struct {
	s       *Session
	p       *Portal
	streams []Stream
	Devices uint32
}

// Path is the session's object.
func (r *Remote) Path() dbus.ObjectPath { return r.s.Path }

// Streams are the screens the desktop shares with the session.
func (r *Remote) Streams() []Stream { return append([]Stream(nil), r.streams...) }

// Done is closed when the session ended, on either side.
func (r *Remote) Done() <-chan struct{} { return r.s.Done() }

// Close ends the session: the desktop takes its sharing mark away.
func (r *Remote) Close() error { return r.s.Close() }

func (r *Remote) notify(method string, args ...any) error {
	select {
	case <-r.s.Done():
		return errors.New("the session has ended")
	default:
	}
	return r.p.Call(RemoteDesktop, method, append([]any{r.s.Path, map[string]dbus.Variant{}}, args...)...)
}

func state(down bool) uint32 {
	if down {
		return 1
	}
	return 0
}

// Motion puts the pointer at a point of a stream, in its logical pixels (NotifyPointerMotionAbsolute).
func (r *Remote) Motion(stream uint32, x, y float64) error {
	return r.notify("NotifyPointerMotionAbsolute", stream, x, y)
}

// Button presses or lets go of a button by its evdev code (NotifyPointerButton).
func (r *Remote) Button(code int32, down bool) error {
	return r.notify("NotifyPointerButton", code, state(down))
}

// Axis scrolls steps on an axis, 0 vertical and 1 horizontal (NotifyPointerAxisDiscrete).
func (r *Remote) Axis(axis uint32, steps int32) error {
	return r.notify("NotifyPointerAxisDiscrete", axis, steps)
}

// Keysym presses or lets go of a key by its keysym (NotifyKeyboardKeysym).
func (r *Remote) Keysym(sym int32, down bool) error {
	return r.notify("NotifyKeyboardKeysym", sym, state(down))
}

// StartRemote starts a RemoteDesktop session with the restore token of the session before ("" for none). It gives the
// session and the token to keep: a token is good for one Start, so after a Start the desktop's new one (none where it
// gave none), and before it the one it was given. A no of the desktop at any step is ErrDenied or ErrEnded, a session
// without the keyboard and the pointer ErrNoDevices, and each closes the session.
func (p *Portal) StartRemote(ctx context.Context, token string) (*Remote, string, error) {
	s, err := p.CreateSession(ctx, RemoteDesktop)
	if err != nil {
		return nil, token, err
	}
	devices := map[string]dbus.Variant{"types": dbus.MakeVariant(deviceKeyboard | devicePointer), "persist_mode": dbus.MakeVariant(persistRevoked)}
	if token != "" {
		devices["restore_token"] = dbus.MakeVariant(token)
	}
	if _, err := p.Request(ctx, RemoteDesktop, "SelectDevices", devices, s.Path); err != nil {
		s.Close()
		return nil, token, err
	}
	sources := map[string]dbus.Variant{"types": dbus.MakeVariant(sourceMonitor), "multiple": dbus.MakeVariant(true)}
	if _, err := p.Request(ctx, ScreenCast, "SelectSources", sources, s.Path); err != nil {
		s.Close()
		return nil, token, err
	}
	res, err := p.Request(ctx, RemoteDesktop, "Start", nil, s.Path, "")
	if err != nil {
		s.Close()
		return nil, "", err
	}
	next, _ := res["restore_token"].Value().(string)
	r := &Remote{s: s, p: p, streams: streamsOf(res["streams"])}
	r.Devices, _ = res["devices"].Value().(uint32)
	if r.Devices&(deviceKeyboard|devicePointer) != deviceKeyboard|devicePointer {
		s.Close()
		return nil, "", ErrNoDevices
	}
	return r, next, nil
}

// streamsOf reads Start's streams, a(ua{sv}): each with its position and size where the desktop gives them.
func streamsOf(v dbus.Variant) []Stream {
	var raw []struct {
		ID    uint32
		Props map[string]dbus.Variant
	}
	if v.Value() == nil || dbus.Store([]any{v.Value()}, &raw) != nil {
		return nil
	}
	var out []Stream
	for _, r := range raw {
		s := Stream{ID: r.ID}
		var pos, size struct{ A, B int32 }
		if pv, ok := r.Props["position"]; ok && dbus.Store([]any{pv.Value()}, &pos) == nil {
			s.X, s.Y = pos.A, pos.B
		}
		if sv, ok := r.Props["size"]; ok && dbus.Store([]any{sv.Value()}, &size) == nil {
			s.W, s.H = size.A, size.B
		}
		out = append(out, s)
	}
	return out
}

// A Shortcut is a key the client asks the desktop to bind for it.
type Shortcut struct {
	ID, Description, Trigger string
}

// StopShortcut is the stop key (§1.8), named in the XDG shortcuts' words.
var StopShortcut = Shortcut{ID: "stop", Description: "Stop Sleutel and pause it on this computer", Trigger: "CTRL+ALT+SHIFT+Escape"}

// ErrNotBound: the desktop answered without binding the shortcut to a key (GNOME lists a shortcut the person gave no
// key, with no trigger_description).
var ErrNotBound = errors.New("the desktop did not bind the key")

type shortcutKey struct {
	session dbus.ObjectPath
	id      string
}

const (
	activatedMember = "Activated"
	changedMember   = "ShortcutsChanged"
)

// triggerOf is the key a shortcut is bound to as the desktop names it (trigger_description), "" for none.
func triggerOf(props map[string]dbus.Variant) string {
	t, _ := props["trigger_description"].Value().(string)
	return t
}

// BindStop binds a shortcut through the GlobalShortcuts portal, after the desktop's own dialog where it shows one, and
// calls press each time the desktop says it was pressed. It gives the session (open while the client runs; Portal.Close
// closes it) and the key as the desktop names it: the desktop's dialog lets the person choose another than asked, so
// that is the key to name. A shortcut the desktop lists with no key is no stop key (ErrNotBound). changed, where set, is
// told of the key each time the desktop's settings change it ("" when it is taken away), in order; it must not ask the
// portal anything.
func (p *Portal) BindStop(ctx context.Context, sc Shortcut, press func(), changed func(trigger string)) (*Session, string, error) {
	s, err := p.CreateSession(ctx, GlobalShortcuts)
	if err != nil {
		return nil, "", err
	}
	var ms [][]dbus.MatchOption
	for _, member := range []string{activatedMember, changedMember} {
		m := []dbus.MatchOption{dbus.WithMatchSender(Name), dbus.WithMatchObjectPath(Path), dbus.WithMatchInterface(GlobalShortcuts), dbus.WithMatchMember(member)}
		if err := p.bus.AddMatchSignal(m...); err != nil {
			for _, m := range ms {
				p.bus.RemoveMatchSignal(m...)
			}
			s.Close()
			return nil, "", err
		}
		ms = append(ms, m)
	}
	key := shortcutKey{s.Path, sc.ID}
	p.mu.Lock()
	if p.pressed == nil {
		p.pressed, p.changed = map[shortcutKey]func(){}, map[shortcutKey]func(string){}
	}
	p.pressed[key] = press
	if changed != nil {
		p.changed[key] = changed
	}
	p.mu.Unlock()
	forget := func() {
		p.mu.Lock()
		delete(p.pressed, key)
		delete(p.changed, key)
		p.mu.Unlock()
		for _, m := range ms {
			p.bus.RemoveMatchSignal(m...)
		}
	}
	drop := func() {
		forget()
		s.Close()
	}
	list := []struct {
		ID    string
		Props map[string]dbus.Variant
	}{{sc.ID, map[string]dbus.Variant{"description": dbus.MakeVariant(sc.Description), "preferred_trigger": dbus.MakeVariant(sc.Trigger)}}}
	res, err := p.Request(ctx, GlobalShortcuts, "BindShortcuts", nil, s.Path, list, "")
	if err != nil {
		drop()
		return nil, "", err
	}
	var bound []struct {
		ID    string
		Props map[string]dbus.Variant
	}
	if v, ok := res["shortcuts"]; !ok || dbus.Store([]any{v.Value()}, &bound) != nil {
		drop()
		return nil, "", ErrNotBound
	}
	for _, b := range bound {
		if b.ID == sc.ID && triggerOf(b.Props) != "" {
			go func() { <-s.Done(); forget() }()
			return s, triggerOf(b.Props), nil
		}
	}
	drop()
	return nil, "", ErrNotBound
}

// shortcutsChanged hands the key a bound shortcut has now to its function: only for a session and shortcut the client
// bound, from the portal itself (route checks the sender). It is called in the order the desktop sent the changes, on
// the portal's own goroutine, so it must not ask the portal anything.
func (p *Portal) shortcutsChanged(sig *dbus.Signal) {
	if len(sig.Body) < 2 || sig.Path != Path {
		return
	}
	session, _ := sig.Body[0].(dbus.ObjectPath)
	var list []struct {
		ID    string
		Props map[string]dbus.Variant
	}
	if dbus.Store([]any{sig.Body[1]}, &list) != nil {
		return
	}
	for _, sc := range list {
		p.mu.Lock()
		fn := p.changed[shortcutKey{session, sc.ID}]
		p.mu.Unlock()
		if fn != nil {
			fn(triggerOf(sc.Props))
		}
	}
}

// activated hands a press of a bound shortcut to its function: only for a session and shortcut the client bound.
func (p *Portal) activated(sig *dbus.Signal) {
	if len(sig.Body) < 2 || sig.Path != Path {
		return
	}
	session, _ := sig.Body[0].(dbus.ObjectPath)
	id, _ := sig.Body[1].(string)
	p.mu.Lock()
	fn := p.pressed[shortcutKey{session, id}]
	p.mu.Unlock()
	if fn != nil {
		go fn()
	}
}
