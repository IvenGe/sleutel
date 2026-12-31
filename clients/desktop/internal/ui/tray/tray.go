// Package tray shows the client on the desktop over D-Bus (DESIGN device-control §1.8, §6.2): notifications through
// org.freedesktop.Notifications, and a tray icon as a StatusNotifierItem with its menu (com.canonical.dbusmenu) where
// the desktop has a StatusNotifierWatcher (KDE, and GNOME with the AppIndicator extension). Where it has none, the
// client says so and shows notifications instead. A menu can be clicked by any program, so its items only narrow or
// open the client's own window (Resume…, Unpair…).
package tray

import (
	"fmt"
	"os"
	"strings"
	"sync"

	"github.com/godbus/dbus/v5"
	"github.com/godbus/dbus/v5/introspect"
	"github.com/godbus/dbus/v5/prop"

	"sleutel/client/internal/app"
	"sleutel/client/internal/ui"
)

// A Notifier shows the client's notifications on the desktop.
type Notifier struct {
	conn   *dbus.Conn
	markup bool
	mu     sync.Mutex
	status func(string)
}

// NewNotifier gives the desktop's notifications, or nil when the session has no notification server.
func NewNotifier(conn *dbus.Conn) *Notifier {
	var caps []string
	if err := conn.Object("org.freedesktop.Notifications", "/org/freedesktop/Notifications").Call("org.freedesktop.Notifications.GetCapabilities", 0).Store(&caps); err != nil {
		return nil
	}
	n := &Notifier{conn: conn}
	for _, c := range caps {
		if c == "body-markup" {
			n.markup = true
		}
	}
	return n
}

// Notify shows a notification. A server that reads markup in the body gets the text escaped, so that a command's
// text is shown as it is.
func (n *Notifier) Notify(text string) {
	if n.markup {
		text = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(text)
	}
	n.conn.Object("org.freedesktop.Notifications", "/org/freedesktop/Notifications").Call("org.freedesktop.Notifications.Notify", 0,
		app.Name, uint32(0), "", app.Name, text, []string{}, map[string]dbus.Variant{}, int32(-1))
}

// Status hands the tray's line on to the tray, when there is one.
func (n *Notifier) Status(text string) {
	n.mu.Lock()
	fn := n.status
	n.mu.Unlock()
	if fn != nil {
		fn(text)
	}
}

// OnStatus sets where the tray's line goes.
func (n *Notifier) OnStatus(fn func(string)) {
	n.mu.Lock()
	n.status = fn
	n.mu.Unlock()
}

// An Item of the tray's menu: its label, what a click does, and the items under it (ui.MenuItem, the same on Windows).
type Item = ui.MenuItem

// The states of the icon (§1.8): grey while paused or not connected, normal when idle, amber while asking or while
// programs are left running, red while acting (ui.TrayState, the same on Windows).
type State = ui.TrayState

const (
	Off    = ui.TrayOff
	Idle   = ui.TrayIdle
	Asking = ui.TrayAsking
	Acting = ui.TrayActing
)

var icons = map[State]string{Off: "network-offline", Idle: "network-idle", Asking: "dialog-warning", Acting: "media-record"}

// A Tray is the client's icon and menu.
type Tray struct {
	conn     *dbus.Conn
	props    *prop.Properties
	menu     func() []Item
	activate func()
	mu       sync.Mutex
	revision uint32
	actions  map[int32]func()
}

const (
	itemPath = dbus.ObjectPath("/StatusNotifierItem")
	menuPath = dbus.ObjectPath("/MenuBar")
	itemIf   = "org.kde.StatusNotifierItem"
	menuIf   = "com.canonical.dbusmenu"
)

type pixmap struct {
	W, H int32
	Data []byte
}

type tooltip struct {
	Icon   string
	Pixmap []pixmap
	Title  string
	Text   string
}

// ErrNoTray: the desktop shows no tray icons.
var ErrNoTray = fmt.Errorf("This desktop shows no tray icons, so the client is only visible while it acts. Install the AppIndicator extension to see it always.")

// Start shows the icon. menu gives the menu's items as they are at the moment it is opened; activate is a click on
// the icon itself. It fails with ErrNoTray where the desktop has no StatusNotifierWatcher.
func Start(conn *dbus.Conn, menu func() []Item, activate func()) (*Tray, error) {
	var has bool
	if err := conn.BusObject().Call("org.freedesktop.DBus.NameHasOwner", 0, "org.kde.StatusNotifierWatcher").Store(&has); err != nil || !has {
		return nil, ErrNoTray
	}
	t := &Tray{conn: conn, menu: menu, activate: activate, actions: map[int32]func(){}}
	name := fmt.Sprintf("org.kde.StatusNotifierItem-%d-1", os.Getpid())
	if r, err := conn.RequestName(name, dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		return nil, fmt.Errorf("the tray's name on the bus is taken: %v", err)
	}
	props, err := prop.Export(conn, itemPath, prop.Map{itemIf: {
		"Category":            {Value: "ApplicationStatus"},
		"Id":                  {Value: "sleutel-client"},
		"Title":               {Value: app.Name},
		"Status":              {Value: "Active", Emit: prop.EmitTrue},
		"WindowId":            {Value: int32(0)},
		"IconName":            {Value: icons[Off], Emit: prop.EmitTrue},
		"IconPixmap":          {Value: []pixmap{}},
		"OverlayIconName":     {Value: ""},
		"OverlayIconPixmap":   {Value: []pixmap{}},
		"AttentionIconName":   {Value: icons[Asking]},
		"AttentionIconPixmap": {Value: []pixmap{}},
		"AttentionMovieName":  {Value: ""},
		"ToolTip":             {Value: tooltip{Pixmap: []pixmap{}, Title: app.Name, Text: ""}, Emit: prop.EmitTrue},
		"ItemIsMenu":          {Value: false},
		"Menu":                {Value: menuPath},
	}})
	if err != nil {
		return nil, err
	}
	t.props = props
	conn.Export(sni{t}, itemPath, itemIf)
	conn.Export(introspect.Introspectable(`<node><interface name="`+itemIf+`"></interface></node>`), itemPath, "org.freedesktop.DBus.Introspectable")
	if _, err := prop.Export(conn, menuPath, prop.Map{menuIf: {
		"Version":       {Value: uint32(3)},
		"TextDirection": {Value: "ltr"},
		"Status":        {Value: "normal"},
		"IconThemePath": {Value: []string{}},
	}}); err != nil {
		return nil, err
	}
	conn.Export(dbusmenu{t}, menuPath, menuIf)
	if err := conn.Object("org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher").Call("org.kde.StatusNotifierWatcher.RegisterStatusNotifierItem", 0, name).Err; err != nil {
		return nil, err
	}
	return t, nil
}

// SetStatus puts the tray's line in the tooltip and shows the state in the icon; the menu is built again.
func (t *Tray) SetStatus(text string, s State) {
	t.props.SetMust(itemIf, "ToolTip", tooltip{Pixmap: []pixmap{}, Title: app.Name, Text: text})
	t.props.SetMust(itemIf, "IconName", icons[s])
	status := "Active"
	switch s {
	case Asking:
		status = "NeedsAttention"
	case Off:
		status = "Passive"
	}
	t.props.SetMust(itemIf, "Status", status)
	t.conn.Emit(itemPath, itemIf+".NewToolTip")
	t.conn.Emit(itemPath, itemIf+".NewIcon")
	t.conn.Emit(itemPath, itemIf+".NewStatus", status)
	t.mu.Lock()
	t.revision++
	rev := t.revision
	t.mu.Unlock()
	t.conn.Emit(menuPath, menuIf+".LayoutUpdated", rev, int32(0))
}

// sni is the item's methods.
type sni struct{ t *Tray }

func (s sni) Activate(x, y int32) *dbus.Error {
	if s.t.activate != nil {
		go s.t.activate()
	}
	return nil
}
func (s sni) SecondaryActivate(x, y int32) *dbus.Error         { return s.Activate(x, y) }
func (sni) ContextMenu(x, y int32) *dbus.Error                 { return nil }
func (sni) Scroll(delta int32, orientation string) *dbus.Error { return nil }

// A layout of dbusmenu: (ia{sv}av).
type layout struct {
	ID       int32
	Props    map[string]dbus.Variant
	Children []dbus.Variant
}

// build numbers the items as they are now, and keeps what each does.
func (t *Tray) build() layout {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.actions = map[int32]func(){}
	next := int32(1)
	var walk func(items []Item) []dbus.Variant
	walk = func(items []Item) []dbus.Variant {
		var out []dbus.Variant
		for _, it := range items {
			id := next
			next++
			p := map[string]dbus.Variant{"label": dbus.MakeVariant(it.Label), "visible": dbus.MakeVariant(true), "enabled": dbus.MakeVariant(true)}
			l := layout{ID: id, Props: p, Children: []dbus.Variant{}}
			if len(it.Children) > 0 {
				p["children-display"] = dbus.MakeVariant("submenu")
				l.Children = walk(it.Children)
			}
			if it.On != nil {
				t.actions[id] = it.On
			}
			out = append(out, dbus.MakeVariant(l))
		}
		if out == nil {
			out = []dbus.Variant{}
		}
		return out
	}
	return layout{ID: 0, Props: map[string]dbus.Variant{"children-display": dbus.MakeVariant("submenu")}, Children: walk(t.menu())}
}

type dbusmenu struct{ t *Tray }

func (m dbusmenu) GetLayout(parent int32, depth int32, names []string) (uint32, layout, *dbus.Error) {
	l := m.t.build()
	m.t.mu.Lock()
	rev := m.t.revision
	m.t.mu.Unlock()
	if parent == 0 {
		return rev, l, nil
	}
	var find func(l layout) *layout
	find = func(l layout) *layout {
		if l.ID == parent {
			return &l
		}
		for _, c := range l.Children {
			if f := find(c.Value().(layout)); f != nil {
				return f
			}
		}
		return nil
	}
	if f := find(l); f != nil {
		return rev, *f, nil
	}
	return rev, layout{ID: parent, Props: map[string]dbus.Variant{}, Children: []dbus.Variant{}}, nil
}

type group struct {
	ID    int32
	Props map[string]dbus.Variant
}

func (m dbusmenu) GetGroupProperties(ids []int32, names []string) ([]group, *dbus.Error) {
	l := m.t.build()
	var out []group
	var walk func(l layout)
	walk = func(l layout) {
		for _, id := range ids {
			if id == l.ID {
				out = append(out, group{l.ID, l.Props})
			}
		}
		for _, c := range l.Children {
			walk(c.Value().(layout))
		}
	}
	walk(l)
	if out == nil {
		out = []group{}
	}
	return out, nil
}

func (m dbusmenu) GetProperty(id int32, name string) (dbus.Variant, *dbus.Error) {
	g, _ := m.GetGroupProperties([]int32{id}, nil)
	if len(g) == 1 {
		if v, ok := g[0].Props[name]; ok {
			return v, nil
		}
	}
	return dbus.MakeVariant(""), nil
}

func (m dbusmenu) Event(id int32, event string, data dbus.Variant, timestamp uint32) *dbus.Error {
	if event != "clicked" {
		return nil
	}
	m.t.mu.Lock()
	fn := m.t.actions[id]
	m.t.mu.Unlock()
	if fn != nil {
		go fn()
	}
	return nil
}

type event struct {
	ID        int32
	EventID   string
	Data      dbus.Variant
	Timestamp uint32
}

func (m dbusmenu) EventGroup(events []event) ([]int32, *dbus.Error) {
	for _, e := range events {
		m.Event(e.ID, e.EventID, e.Data, e.Timestamp)
	}
	return []int32{}, nil
}

func (m dbusmenu) AboutToShow(id int32) (bool, *dbus.Error) { m.t.build(); return true, nil }

func (m dbusmenu) AboutToShowGroup(ids []int32) ([]int32, []int32, *dbus.Error) {
	m.t.build()
	return ids, []int32{}, nil
}
