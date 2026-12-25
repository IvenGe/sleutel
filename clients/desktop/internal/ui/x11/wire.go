//go:build linux

package x11

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// wire is a small connection of the X protocol of its own, for the XInput2 raw events only. xgb reads every event as
// 32 bytes and cannot read the longer generic events of XInput2, so the client's windows and the stop key use xgb, and
// this connection, which never draws, tells the client which device each press came from (DESIGN device-control §2.8).
type wire struct {
	c       net.Conn
	root    uint32
	mu      sync.Mutex // one request at a time
	replies chan []byte
	errs    chan error
	events  chan []byte
	xi      byte // the major opcode of XInputExtension
	closed  chan struct{}
}

// displayOf reads DISPLAY: the number of a local display, or an error for a display on another host.
func displayOf(display string) (string, error) {
	host, rest, ok := strings.Cut(display, ":")
	if !ok || (host != "" && host != "unix") {
		return "", errors.New("the X display " + display + " is not on this computer")
	}
	num, _, _ := strings.Cut(rest, ".")
	if _, err := strconv.Atoi(num); err != nil {
		return "", errors.New("the X display " + display + " cannot be read")
	}
	return num, nil
}

// cookie finds the MIT-MAGIC-COOKIE-1 of a local display in the Xauthority file; none when there is no entry.
func cookie(num string) (name string, data []byte) {
	file := os.Getenv("XAUTHORITY")
	if file == "" {
		home, _ := os.UserHomeDir()
		file = filepath.Join(home, ".Xauthority")
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return "", nil
	}
	r := bytes.NewReader(b)
	field := func() ([]byte, bool) {
		var n uint16
		if binary.Read(r, binary.BigEndian, &n) != nil {
			return nil, false
		}
		f := make([]byte, n)
		_, err := io.ReadFull(r, f)
		return f, err == nil
	}
	for {
		var family uint16
		if binary.Read(r, binary.BigEndian, &family) != nil {
			return "", nil
		}
		_, ok1 := field()
		number, ok2 := field()
		n, ok3 := field()
		d, ok4 := field()
		if !(ok1 && ok2 && ok3 && ok4) {
			return "", nil
		}
		// Local (256) and wild (65535) entries name this computer; the display number must match, or be empty.
		if (family == 256 || family == 65535) && (string(number) == num || len(number) == 0) && string(n) == "MIT-MAGIC-COOKIE-1" {
			return string(n), d
		}
	}
}

func pad4(n int) int { return (4 - n%4) % 4 }

// dialWire opens the connection to the local display named by DISPLAY.
func dialWire(display string) (*wire, error) {
	num, err := displayOf(display)
	if err != nil {
		return nil, err
	}
	var c net.Conn
	for _, addr := range []string{"@/tmp/.X11-unix/X" + num, "/tmp/.X11-unix/X" + num} {
		if c, err = net.DialTimeout("unix", addr, 2*time.Second); err == nil {
			break
		}
	}
	if err != nil {
		return nil, err
	}
	name, data := cookie(num)
	req := new(bytes.Buffer)
	req.Write([]byte{'l', 0})
	binary.Write(req, binary.LittleEndian, []uint16{11, 0, uint16(len(name)), uint16(len(data)), 0})
	req.WriteString(name)
	req.Write(make([]byte, pad4(len(name))))
	req.Write(data)
	req.Write(make([]byte, pad4(len(data))))
	c.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := c.Write(req.Bytes()); err != nil {
		c.Close()
		return nil, err
	}
	head := make([]byte, 8)
	if _, err := io.ReadFull(c, head); err != nil {
		c.Close()
		return nil, err
	}
	rest := make([]byte, int(binary.LittleEndian.Uint16(head[6:]))*4)
	if _, err := io.ReadFull(c, rest); err != nil {
		c.Close()
		return nil, err
	}
	if head[0] != 1 {
		c.Close()
		return nil, errors.New("the X server refused the connection")
	}
	c.SetDeadline(time.Time{})
	vendor := int(binary.LittleEndian.Uint16(rest[16:]))
	formats := int(rest[21])
	at := 32 + vendor + pad4(vendor) + 8*formats
	if len(rest) < at+4 {
		c.Close()
		return nil, errors.New("the X server's answer cannot be read")
	}
	w := &wire{c: c, root: binary.LittleEndian.Uint32(rest[at:]), replies: make(chan []byte, 1), errs: make(chan error, 1), events: make(chan []byte, 256), closed: make(chan struct{})}
	go w.read()
	return w, nil
}

// read takes every answer of the server: replies go to the request that waits, events to the events channel, and a
// generic event is read whole, however long it is.
func (w *wire) read() {
	defer close(w.closed)
	defer close(w.events)
	for {
		buf := make([]byte, 32)
		if _, err := io.ReadFull(w.c, buf); err != nil {
			return
		}
		switch {
		case buf[0] == 0:
			select {
			case w.errs <- fmt.Errorf("X error %d of request %d.%d", buf[1], buf[10], binary.LittleEndian.Uint16(buf[8:])):
			default:
			}
		case buf[0] == 1 || buf[0]&0x7f == 35:
			if n := binary.LittleEndian.Uint32(buf[4:]); n > 0 {
				more := make([]byte, int(n)*4)
				if _, err := io.ReadFull(w.c, more); err != nil {
					return
				}
				buf = append(buf, more...)
			}
			if buf[0] == 1 {
				w.replies <- buf
				continue
			}
			select {
			case w.events <- buf:
			default: // a reader that is behind loses events, never the connection
			}
		}
	}
}

// request sends one request and, when it has a reply, waits for it.
func (w *wire) request(b []byte, reply bool) ([]byte, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for len(b)%4 != 0 {
		b = append(b, 0)
	}
	binary.LittleEndian.PutUint16(b[2:], uint16(len(b)/4))
	if _, err := w.c.Write(b); err != nil {
		return nil, err
	}
	if !reply {
		return nil, nil
	}
	select {
	case r := <-w.replies:
		return r, nil
	case err := <-w.errs:
		return nil, err
	case <-w.closed:
		return nil, io.EOF
	case <-time.After(5 * time.Second):
		return nil, errors.New("the X server did not answer")
	}
}

func (w *wire) Close() { w.c.Close() }

// openXI asks for XInputExtension 2.2.
func (w *wire) openXI() error {
	name := "XInputExtension"
	req := []byte{98, 0, 0, 0}
	req = binary.LittleEndian.AppendUint16(req, uint16(len(name)))
	req = append(req, 0, 0)
	req = append(req, name...)
	r, err := w.request(req, true)
	if err != nil {
		return err
	}
	if r[8] == 0 {
		return errors.New("this X server has no XInput extension")
	}
	w.xi = r[9]
	r, err = w.request([]byte{w.xi, 47, 0, 0, 2, 0, 2, 0}, true)
	if err != nil {
		return err
	}
	if major, minor := binary.LittleEndian.Uint16(r[8:]), binary.LittleEndian.Uint16(r[10:]); major < 2 || (major == 2 && minor < 2) {
		return fmt.Errorf("this X server has XInput %d.%d; the client needs 2.2", major, minor)
	}
	return nil
}

// devices lists every input device.
func (w *wire) devices() ([]device, error) {
	r, err := w.request([]byte{w.xi, 48, 0, 0, 0, 0, 0, 0}, true)
	if err != nil {
		return nil, err
	}
	n := int(binary.LittleEndian.Uint16(r[8:]))
	var out []device
	at := 32
	for i := 0; i < n && at+12 <= len(r); i++ {
		id, use := binary.LittleEndian.Uint16(r[at:]), binary.LittleEndian.Uint16(r[at+2:])
		classes, nameLen := int(binary.LittleEndian.Uint16(r[at+6:])), int(binary.LittleEndian.Uint16(r[at+8:]))
		at += 12
		if at+nameLen > len(r) {
			break
		}
		out = append(out, device{ID: id, Use: use, Name: string(r[at : at+nameLen])})
		at += nameLen + pad4(nameLen)
		for c := 0; c < classes && at+4 <= len(r); c++ {
			at += int(binary.LittleEndian.Uint16(r[at+2:])) * 4
		}
	}
	return out, nil
}

// selectRaw asks for the raw key and button events and the hierarchy changes of every device, on the root window.
func (w *wire) selectRaw() error {
	mask := uint32(1<<xiRawKeyPress | 1<<xiRawKeyRelease | 1<<xiRawButtonPress | 1<<xiRawButtonRelease | 1<<xiRawMotion | 1<<xiHierarchyChanged)
	req := []byte{w.xi, 46, 0, 0}
	req = binary.LittleEndian.AppendUint32(req, w.root)
	req = binary.LittleEndian.AppendUint16(req, 1)
	req = append(req, 0, 0)
	req = binary.LittleEndian.AppendUint16(req, 0) // XIAllDevices
	req = binary.LittleEndian.AppendUint16(req, 1)
	req = binary.LittleEndian.AppendUint32(req, mask)
	if _, err := w.request(req, false); err != nil {
		return err
	}
	// A round trip, so that an error of the selection is seen here.
	_, err := w.request([]byte{w.xi, 47, 0, 0, 2, 0, 2, 0}, true)
	return err
}

// parseRaw reads a generic event of XInput2.
func parseRaw(xi byte, b []byte) (Raw, bool) {
	if len(b) < 32 || b[0]&0x7f != 35 || b[1] != xi {
		return Raw{}, false
	}
	t := int(binary.LittleEndian.Uint16(b[8:]))
	r := Raw{Type: t, Time: binary.LittleEndian.Uint32(b[12:])}
	if t >= xiRawKeyPress && t <= xiRawMotion {
		r.Detail = binary.LittleEndian.Uint32(b[16:])
		r.Source = binary.LittleEndian.Uint16(b[20:])
	}
	return r, true
}
