//go:build linux

// A portal that restarts while the client runs (an update, a crash, systemctl --user restart): the new process has
// never seen the client's Register, so the client asks it nothing on the old connection. Its calls go to the process
// that took its app id only; the moment that one leaves the bus, every request still waiting ends, every session ends,
// and the portal says it is gone, so that the client opens a new connection and registers again first
// (cmd/sleutel-client reopens it). The host Registry's documentation asks for this: listen to NameOwnerChanged and
// register again.
package portal

import (
	"context"
	"errors"
	"testing"
	"time"

	"sleutel/client/internal/testbus"
)

func TestAfterThePortalRestartsTheClientAsksTheNewOneNothingUnregistered(t *testing.T) {
	first, conn, addr := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Timeout = 5 * time.Second
	if _, err := p.Shot(context.Background()); err != nil {
		t.Fatal(err)
	}
	first.Close() // the portal restarts: the old process leaves the bus
	select {
	case <-p.Gone():
	case <-time.After(3 * time.Second):
		t.Fatal("the portal's leaving was not heard")
	}
	dir := t.TempDir()
	second, err := testbus.ServePortal(addr, nil, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	start := time.Now()
	_, err = p.Shot(context.Background())
	if !errors.Is(err, ErrGone) || time.Since(start) > time.Second {
		t.Errorf("a screenshot on the old connection: %v after %v", err, time.Since(start))
	}
	for _, c := range second.Calls() {
		if c.Sender == conn.Names()[0] {
			t.Errorf("the restarted portal got %s from the old, unregistered connection", c.Method)
		}
	}
	if second.Shots() != 0 {
		t.Errorf("the new portal took %d screenshots nobody reads", second.Shots())
	}
}

func TestWhatWaitsForAPortalThatLeavesEndsAtOnceAndItsSessionsEnd(t *testing.T) {
	first, conn, _ := bus(t, nil)
	p, err := Open(conn, testAppID)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	r, _, err := p.StartRemote(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	first.Answer(testbus.ScreenshotIf+".Screenshot", testbus.PortalAnswer{Never: true})
	got := make(chan error, 1)
	go func() { _, err := p.Shot(context.Background()); got <- err }()
	time.Sleep(200 * time.Millisecond)
	first.Close()
	select {
	case err := <-got:
		if !errors.Is(err, ErrGone) {
			t.Errorf("the waiting screenshot: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the waiting screenshot waited on for a portal that was gone")
	}
	select {
	case <-r.Done():
	case <-time.After(time.Second):
		t.Error("the session of a portal that is gone did not end")
	}
	if err := r.Keysym('a', true); err == nil {
		t.Error("a key went to a session that ended")
	}
	if _, err := p.CreateSession(context.Background(), RemoteDesktop); !errors.Is(err, ErrGone) {
		t.Errorf("a new session on a portal that is gone: %v", err)
	}
}
