// Package testx gives the tests the hands of a person at an X server without one: a key or a button pressed on the X
// server's own keyboard and mouse ("Xvfb keyboard", "Xvfb mouse"), not on the XTEST devices. XTEST's device events
// (the XInput 1 event types with a device id) put them there, so the raw events of XInput2 that the client reads come
// from a device that is not an XTEST device, as a real keyboard's and mouse's do. It is used by the tests and by
// tools/xtest only, never by the client itself.
package testx

import (
	"encoding/binary"
	"errors"
	"strings"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"
)

// The XInput 1 event types, counted from the extension's first event (XI.h).
const (
	deviceKeyPress      = 1
	deviceKeyRelease    = 2
	deviceButtonPress   = 3
	deviceButtonRelease = 4
)

// Hands are the X server's own keyboard and mouse, on a connection of the test's.
type Hands struct {
	c        *xgb.Conn
	root     xproto.Window
	first    byte // the first event of XInputExtension
	Keyboard byte // the device id of the keyboard that is not an XTEST device
	Mouse    byte // and of the mouse
}

// Open finds the X server's own keyboard and mouse: the slave devices whose names do not end in XTEST keyboard or
// XTEST pointer.
func Open(c *xgb.Conn) (*Hands, error) {
	if err := xtest.Init(c); err != nil {
		return nil, err
	}
	q, err := xproto.QueryExtension(c, uint16(len("XInputExtension")), "XInputExtension").Reply()
	if err != nil {
		return nil, err
	}
	if !q.Present {
		return nil, errors.New("this X server has no XInput extension")
	}
	// XIQueryVersion 2.2, then XIQueryDevice of every device.
	if _, err := request(c, []byte{q.MajorOpcode, 47, 2, 0, 2, 0, 2, 0}); err != nil {
		return nil, err
	}
	r, err := request(c, []byte{q.MajorOpcode, 48, 2, 0, 0, 0, 0, 0})
	if err != nil {
		return nil, err
	}
	h := &Hands{c: c, root: xproto.Setup(c).DefaultScreen(c).Root, first: q.FirstEvent}
	n, at := int(binary.LittleEndian.Uint16(r[8:])), 32
	for i := 0; i < n && at+12 <= len(r); i++ {
		id, use := binary.LittleEndian.Uint16(r[at:]), binary.LittleEndian.Uint16(r[at+2:])
		classes, nameLen := int(binary.LittleEndian.Uint16(r[at+6:])), int(binary.LittleEndian.Uint16(r[at+8:]))
		at += 12
		if at+nameLen > len(r) {
			break
		}
		name := string(r[at : at+nameLen])
		at += nameLen + (4-nameLen%4)%4
		for k := 0; k < classes && at+4 <= len(r); k++ {
			at += int(binary.LittleEndian.Uint16(r[at+2:])) * 4
		}
		switch {
		case strings.Contains(name, "XTEST"):
		case use == 3 && h.Mouse == 0:
			h.Mouse = byte(id)
		case use == 4 && h.Keyboard == 0:
			h.Keyboard = byte(id)
		}
	}
	if h.Keyboard == 0 || h.Mouse == 0 {
		return nil, errors.New("this X server has no keyboard and mouse of its own besides XTEST")
	}
	return h, nil
}

func request(c *xgb.Conn, b []byte) ([]byte, error) {
	cookie := c.NewCookie(true, true)
	c.NewRequest(b, cookie)
	return cookie.Reply()
}

func (h *Hands) send(typ, detail, dev byte) error {
	return xtest.FakeInputChecked(h.c, h.first+typ, detail, 0, h.root, 0, 0, dev).Check()
}

// Key presses a key of the X server's own keyboard, by its key code, and lets it go.
func (h *Hands) Key(code byte) error {
	if err := h.send(deviceKeyPress, code, h.Keyboard); err != nil {
		return err
	}
	return h.send(deviceKeyRelease, code, h.Keyboard)
}

// Button presses a button of the X server's own mouse and lets it go.
func (h *Hands) Button(b byte) error {
	if err := h.send(deviceButtonPress, b, h.Mouse); err != nil {
		return err
	}
	return h.send(deviceButtonRelease, b, h.Mouse)
}
