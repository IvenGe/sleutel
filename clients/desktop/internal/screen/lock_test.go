//go:build linux

// The tests of the lock of the session (DESIGN device-control §2.3, §6.2): logind's LockedHint over the system bus and
// org.freedesktop.ScreenSaver over the session bus, both on dbus-daemons of the test's own, with a pretend logind and a
// pretend screen saver; never the system bus of this computer, nor a session bus of the person's.
package screen

import (
	"errors"
	"testing"
	"time"

	"sleutel/client/internal/testbus"
)

func bus(t *testing.T) *testbus.Bus {
	t.Helper()
	b, err := testbus.Start()
	if errors.Is(err, testbus.ErrNoDaemon) {
		t.Skip("no dbus-daemon here (apt install dbus)")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Stop)
	return b
}

func stateOf(t *testing.T) LockState {
	t.Helper()
	l := OpenLock()
	defer l.Close()
	return l.State()
}

func TestTheLockIsLogindsLockedHintOrTheScreenSaverAndUnknownWhenNeitherAnswers(t *testing.T) {
	system, session := bus(t), bus(t)
	t.Setenv("DBUS_SYSTEM_BUS_ADDRESS", system.Addr)
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", session.Addr)
	t.Setenv("XDG_SESSION_ID", "")

	if s := stateOf(t); s != LockUnknown {
		t.Errorf("nothing answers: %v", s)
	}
	login, err := testbus.ServeLogind(system.Addr, "c2", false)
	if err != nil {
		t.Fatal(err)
	}
	if s := stateOf(t); s != Unlocked {
		t.Errorf("logind says unlocked: %v", s)
	}
	login.SetLocked(true)
	if s := stateOf(t); s != Locked {
		t.Errorf("logind says locked: %v", s)
	}
	// One lock reads the state anew each time: the person locks and unlocks while the client runs.
	l := OpenLock()
	defer l.Close()
	if s := l.State(); s != Locked {
		t.Errorf("%v", s)
	}
	login.SetLocked(false)
	if s := l.State(); s != Unlocked {
		t.Errorf("unlocked again: %v", s)
	}
	// XDG_SESSION_ID names the session of this desktop, which logind finds by its id.
	t.Setenv("XDG_SESSION_ID", "c2")
	login.SetLocked(true)
	if s := stateOf(t); s != Locked {
		t.Errorf("the session by its id: %v", s)
	}
	t.Setenv("XDG_SESSION_ID", "c9") // a session logind does not know: it tells nothing
	if s := stateOf(t); s != LockUnknown {
		t.Errorf("an unknown session: %v", s)
	}
	t.Setenv("XDG_SESSION_ID", "")

	// The screen saver answers too: active counts as locked, also when logind says unlocked.
	saver, err := testbus.ServeScreenSaver(session.Addr, true)
	if err != nil {
		t.Fatal(err)
	}
	login.SetLocked(false)
	if s := stateOf(t); s != Locked {
		t.Errorf("logind unlocked, the screen saver active: %v", s)
	}
	login.Close()
	if s := stateOf(t); s != Locked {
		t.Errorf("only the screen saver, active: %v", s)
	}
	saver.SetActive(false)
	if s := stateOf(t); s != Unlocked {
		t.Errorf("only the screen saver, not active: %v", s)
	}
	saver.Close()
	if s := stateOf(t); s != LockUnknown {
		t.Errorf("neither: %v", s)
	}
}

func TestABusThatIsNotThereIsAnUnknownLockAtOnce(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("DBUS_SYSTEM_BUS_ADDRESS", "unix:path="+dir+"/no-bus")
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "unix:path="+dir+"/no-bus-either")
	start := time.Now()
	if s := stateOf(t); s != LockUnknown {
		t.Errorf("%v", s)
	}
	if took := time.Since(start); took > time.Second {
		t.Errorf("took %v", took)
	}
	if LockUnknown.String() != "unknown" || Locked.String() != "locked" || Unlocked.String() != "unlocked" {
		t.Error(LockUnknown, Locked, Unlocked)
	}
}
