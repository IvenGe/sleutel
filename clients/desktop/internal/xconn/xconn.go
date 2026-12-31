//go:build linux

// Package xconn is what each of the client's own connections to an X server needs (DESIGN device-control §6.2): the
// events that the server sends to every connection are read and dropped, the SHAPE extension is turned on without
// touching the tables that every connection shares, and the window that keys go to is found the same way for the
// screen (which decides a step) and for the keyboard (which checks it before every key).
package xconn

import (
	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
)

// Drain reads and drops the events of a connection until it is closed. The X server sends some events to every
// connection, asked for or not: a MappingNotify at each change of the keyboard map, also each time the keyboard of the
// last key switches between XTEST and the person's own. xgb stops reading replies once 5,000 events wait unread, and
// every later request on that connection would then wait forever: a screenshot, a click, the frame's lock with them.
func Drain(c *xgb.Conn) {
	for {
		if ev, err := c.WaitForEvent(); ev == nil && err == nil {
			return
		}
	}
}

// Shape turns on the SHAPE extension on one connection, and says whether the server has it.
func Shape(c *xgb.Conn) bool { return Extension(c, "SHAPE") }

// Extension turns on an extension of the X server on one connection for its requests, by the name xgb's package of it
// knows it by ("SHAPE", "RANDR"), and says whether the server has it. That package's Init does that too, but it also
// writes xgb's tables of events and errors, which the reader of every open connection reads at each event it gets: a
// write meanwhile is a data race, which Go may end with "concurrent map read and map write". The client never asks for
// such an extension's events, so its requests are all it needs.
func Extension(c *xgb.Conn, name string) bool {
	r, err := xproto.QueryExtension(c, uint16(len(name)), name).Reply()
	if err != nil || !r.Present {
		return false
	}
	c.ExtLock.Lock()
	c.Extensions[name] = r.MajorOpcode
	c.ExtLock.Unlock()
	return true
}

// Focus is the top-level window that keys go to now, a child of the root window: the window that has the keyboard, or
// the one under the pointer when the keyboard follows the pointer (PointerRoot, as on a desktop without a window
// manager) or when the root window itself has it (a window manager with no window to focus may set it so, and the
// focus of a window that closes may fall back to it): keys then go to the window under the pointer just as well. It is
// 0 when keys go nowhere or to the desktop itself. A window on another X screen of the display gives that screen's
// root, which is no window of this screen's.
func Focus(c *xgb.Conn, root xproto.Window) (xproto.Window, error) {
	f, err := xproto.GetInputFocus(c).Reply()
	if err != nil {
		return 0, err
	}
	w := f.Focus
	if w == xproto.Window(xproto.InputFocusPointerRoot) || w == root {
		q, err := xproto.QueryPointer(c, root).Reply()
		if err != nil {
			return 0, err
		}
		w = q.Child
	}
	for depth := 0; w != 0 && w != root && depth < 32; depth++ {
		t, err := xproto.QueryTree(c, w).Reply()
		if err != nil {
			return 0, err
		}
		if t.Parent == root || t.Parent == 0 {
			return w, nil
		}
		w = t.Parent
	}
	return 0, nil
}
