//go:build linux

// The portal helper against a pretend xdg-desktop-portal on a private dbus-daemon (internal/testbus): the app id
// registered before any other call, the request named by a token of the client's own and heard also when the desktop
// answers before the call returns, each of the desktop's answers, a slow desktop, an interface it lacks, and sessions
// closed by the client or the desktop.
package portal

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/testbus"
)

const testAppID = "io.github.ivenge.sleutel"

// bus starts a private dbus-daemon with a pretend portal of the given interfaces; it gives a fresh connection of the
// client's to it.
func bus(t *testing.T, versions map[string]uint32) (*testbus.Portal, *dbus.Conn, string) {
	t.Helper()
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Stop)
	fake, err := testbus.ServePortal(b.Addr, versions, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(fake.Close)
	return fake, dial(t, b.Addr), b.Addr
}

func dial(t *testing.T, addr string) *dbus.Conn {
	t.Helper()
	c, err := dbus.Connect(addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func TestTheClientRegistersItsAppIDBeforeAnyOtherPortalCall(t *testing.T) {
	fake, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if !p.Registered {
		t.Error("a portal with the host app registry has the app id registered")
	}
	vs := p.Versions()
	if vs[Screenshot] != 2 || vs[RemoteDesktop] != 2 || vs[ScreenCast] != 5 || vs[GlobalShortcuts] != 1 {
		t.Errorf("versions %v", vs)
	}
	if _, err := p.Shot(context.Background()); err != nil {
		t.Fatal(err)
	}
	calls := fake.Calls()
	if len(calls) < 3 || calls[0].Method != testbus.RegistryIface+".Register" || calls[0].Args[0] != testAppID {
		t.Fatalf("the first call is Register with the app id: %v", fake.Methods())
	}
	if got := fake.AppID(conn.Names()[0]); got != testAppID {
		t.Errorf("the portal knows the connection as %q", got)
	}
	last := calls[len(calls)-1]
	if last.Method != testbus.ScreenshotIf+".Screenshot" {
		t.Errorf("the screenshot comes after: %v", fake.Methods())
	}
	if v, _ := last.Options["interactive"].Value().(bool); v || last.Options["interactive"].Signature().String() != "b" {
		t.Errorf("a still is asked for without the desktop's own picker (interactive false): %v", last.Options)
	}
}

func TestAConnectionThatAskedThePortalBeforeRegisteringCannotRegisterAnyMore(t *testing.T) {
	// What the order guards against: the portal ties a connection to an app id at its first call; one that read a
	// version first is a program without an app id, whose choices the desktop keeps nowhere.
	_, conn, _ := bus(t, nil)
	var v dbus.Variant
	conn.Object(testbus.PortalName, testbus.PortalPath).Call("org.freedesktop.DBus.Properties.Get", 0, testbus.ScreenshotIf, "version").Store(&v)
	if _, err := Open(conn, testAppID); err == nil || !strings.Contains(err.Error(), "already associated") {
		t.Errorf("Register after another call: %v", err)
	}
}

func TestARequestIsNamedByATokenOfTheClientsOwnAndHeardAlsoWhenTheDesktopAnswersFirst(t *testing.T) {
	// The pretend desktop sends its Response before the reply of the call itself, as a fast desktop can: a client that
	// subscribed only after the call returned would never hear it.
	fake, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 2 * time.Second
	uri, err := p.Shot(context.Background())
	if err != nil || !strings.HasPrefix(uri, "file://") {
		t.Fatalf("uri %q, %v", uri, err)
	}
	calls := fake.Calls()
	shot := calls[len(calls)-1]
	token, _ := shot.Options["handle_token"].Value().(string)
	if token == "" || !strings.HasPrefix(token, "sleutel") {
		t.Fatalf("handle_token %q", token)
	}
	want := dbus.ObjectPath("/org/freedesktop/portal/desktop/request/" + testbus.Escaped(conn.Names()[0]) + "/" + token)
	if shot.Handle != want {
		t.Errorf("handle %s, want %s", shot.Handle, want)
	}
	// A token is used once.
	p.Shot(context.Background())
	calls = fake.Calls()
	if again, _ := calls[len(calls)-1].Options["handle_token"].Value().(string); again == token {
		t.Errorf("the second request has the same token %q", token)
	}
}

func TestEachAnswerOfTheDesktopIsToldApart(t *testing.T) {
	fake, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 2 * time.Second
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Response: 1}, testbus.PortalAnswer{Response: 2},
		testbus.PortalAnswer{Response: 0, Delay: 300 * time.Millisecond})
	if _, err := p.Shot(context.Background()); !errors.Is(err, ErrDenied) {
		t.Errorf("response 1 (the person said no): %v", err)
	}
	if _, err := p.Shot(context.Background()); !errors.Is(err, ErrEnded) {
		t.Errorf("response 2 (the dialog was closed): %v", err)
	}
	if uri, err := p.Shot(context.Background()); err != nil || uri == "" {
		t.Errorf("an answer after a while is waited for: %q, %v", uri, err)
	}
}

func TestADesktopThatDoesNotAnswerInTimeHasItsRequestClosed(t *testing.T) {
	fake, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 300 * time.Millisecond
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Never: true})
	start := time.Now()
	_, err = p.Shot(context.Background())
	if !errors.Is(err, ErrSlow) {
		t.Fatalf("no answer: %v", err)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("it waited %v", d)
	}
	methods := fake.Methods()
	if methods[len(methods)-1] != testbus.RequestIface+".Close" {
		t.Errorf("the request is closed, so that the desktop's dialog goes away: %v", methods)
	}
	calls := fake.Calls()
	if h := calls[len(calls)-2].Handle; fake.Open(h) {
		t.Errorf("the request %s is still open", h)
	}
	// A context that ends ends the wait as well.
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Never: true})
	p.Timeout = time.Minute
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if _, err := p.Shot(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("a context that ended: %v", err)
	}
}

func TestADesktopWithoutAnInterfaceSaysSo(t *testing.T) {
	versions := testbus.DefaultVersions()
	delete(versions, testbus.ScreenshotIf)
	delete(versions, testbus.RemoteIface)
	_, conn, _ := bus(t, versions)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	vs := p.Versions()
	if _, ok := vs[Screenshot]; ok {
		t.Errorf("versions %v", vs)
	}
	if _, ok := vs[RemoteDesktop]; ok {
		t.Errorf("versions %v", vs)
	}
	if _, err := p.Shot(context.Background()); !errors.Is(err, ErrMissing) {
		t.Errorf("a missing interface: %v", err)
	}
}

func TestAPortalWithoutTheHostRegistryIsUsedUnregistered(t *testing.T) {
	versions := testbus.DefaultVersions()
	delete(versions, testbus.RegistryIface)
	fake, conn, _ := bus(t, versions)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if p.Registered {
		t.Error("an older portal has no registry")
	}
	if _, err := p.Shot(context.Background()); err != nil {
		t.Fatal(err)
	}
	if m := fake.Methods(); !slices.Contains(m, testbus.ScreenshotIf+".Screenshot") {
		t.Errorf("calls %v", m)
	}
}

func TestASessionIsNamedByItsTokenAndEndsWhenEitherSideClosesIt(t *testing.T) {
	fake, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 2 * time.Second
	s, err := p.CreateSession(context.Background(), RemoteDesktop)
	if err != nil {
		t.Fatal(err)
	}
	calls := fake.Calls()
	create := calls[len(calls)-1]
	token, _ := create.Options["session_handle_token"].Value().(string)
	if token == "" || s.Path != dbus.ObjectPath("/org/freedesktop/portal/desktop/session/"+testbus.Escaped(conn.Names()[0])+"/"+token) {
		t.Fatalf("session %s, token %q", s.Path, token)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if m := fake.Methods(); m[len(m)-1] != testbus.SessionIface+".Close" {
		t.Errorf("calls %v", m)
	}
	select {
	case <-s.Done():
	default:
		t.Error("a closed session is done")
	}
	// The desktop ends the next one (the person stopped the sharing in its top bar).
	s2, err := p.CreateSession(context.Background(), RemoteDesktop)
	if err != nil {
		t.Fatal(err)
	}
	fake.CloseSession(s2.Path)
	select {
	case <-s2.Done():
	case <-time.After(2 * time.Second):
		t.Error("a session the desktop closed is done")
	}
	if err := s2.Close(); err != nil {
		t.Errorf("closing a session the desktop closed already: %v", err)
	}
}

func TestTheClientStartsItselfInAScopeNamedForItsAppIDWhereThePortalHasNoRegistry(t *testing.T) {
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer b.Stop()
	sd, err := testbus.ServeSystemd(b.Addr)
	if err != nil {
		t.Fatal(err)
	}
	defer sd.Close()
	conn := dial(t, b.Addr)
	if err := MoveToScope(conn, testAppID, os.Getpid()); err != nil {
		t.Fatal(err)
	}
	units := sd.Units()
	if len(units) != 1 {
		t.Fatalf("units %v", units)
	}
	u := units[0]
	if u.Name != ScopeUnit(testAppID, os.Getpid()) || u.Mode != "fail" {
		t.Errorf("unit %q mode %q", u.Name, u.Mode)
	}
	if pids, _ := u.Props["PIDs"].Value().([]uint32); len(pids) != 1 || pids[0] != uint32(os.Getpid()) {
		t.Errorf("PIDs %v", u.Props["PIDs"])
	}
}

func TestAnAnswerSentByAnotherProgramThanThePortalDoesNotCount(t *testing.T) {
	// Any program on the session bus can send a signal with any path: a made-up yes with the address of a file of its
	// choice would have the client read and remove that file. Only the portal's own connection counts.
	fake, conn, addr := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 700 * time.Millisecond
	fake.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Never: true})
	other := dial(t, addr)
	go func() {
		for end := time.Now().Add(time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
			calls := fake.Calls()
			if c := calls[len(calls)-1]; c.Method == testbus.ScreenshotIf+".Screenshot" {
				other.Emit(c.Handle, testbus.RequestIface+".Response", uint32(0), map[string]dbus.Variant{"uri": dbus.MakeVariant("file:///etc/hostname")})
				return
			}
		}
	}()
	if uri, err := p.Shot(context.Background()); !errors.Is(err, ErrSlow) {
		t.Errorf("a made-up answer was taken: %q, %v", uri, err)
	}
}

func TestAPortalThatDoesNotAnswerAtAllHoldsTheClientUpOnlyForAMoment(t *testing.T) {
	// The client opens the portal as it starts: a portal that hangs must not hold its start.
	fake, conn, _ := bus(t, nil)
	fake.Set(func(p *testbus.Portal) { p.HoldRegister = 3 * time.Second })
	defer func(d time.Duration) { OpenTimeout = d }(OpenTimeout)
	OpenTimeout = 200 * time.Millisecond
	start := time.Now()
	if _, err := Open(conn, testAppID); err == nil {
		t.Error("a portal that does not answer was opened")
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("it waited %v", d)
	}
}
