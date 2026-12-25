package store

import (
	"errors"
	"os"
	"slices"
	"time"

	"github.com/godbus/dbus/v5"

	"sleutel/client/internal/app"
)

// The Secret Service (GNOME Keyring, KWallet) over D-Bus: a plain session (the bus is this user's own), items in the
// default collection, found by the attributes application and name.
type secretService struct {
	conn    *dbus.Conn
	session dbus.ObjectPath
}

const (
	ssName = "org.freedesktop.secrets"
	ssPath = dbus.ObjectPath("/org/freedesktop/secrets")
	ssIf   = "org.freedesktop.Secret.Service"
)

type ssSecret struct {
	Session     dbus.ObjectPath
	Params      []byte
	Value       []byte
	ContentType string
}

// SessionBus connects to the session bus of this desktop session, and never starts one where there is none (godbus
// would run dbus-launch for that, which leaves a bus daemon running for nothing).
func SessionBus() (*dbus.Conn, error) {
	conn, err := dbus.SessionBusPrivateNoAutoStartup()
	if err != nil {
		return nil, err
	}
	if err := conn.Auth(nil); err != nil {
		conn.Close()
		return nil, err
	}
	if err := conn.Hello(); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

// SecretService gives the Secret Service of this session, or nil when there is none.
func SecretService() Keyring {
	if os.Getenv("DBUS_SESSION_BUS_ADDRESS") == "" && os.Getenv("XDG_RUNTIME_DIR") == "" {
		return nil
	}
	conn, err := SessionBus()
	if err != nil {
		return nil
	}
	var has bool
	var activatable []string
	conn.BusObject().Call("org.freedesktop.DBus.NameHasOwner", 0, ssName).Store(&has)
	if !has {
		conn.BusObject().Call("org.freedesktop.DBus.ListActivatableNames", 0).Store(&activatable)
		if !slices.Contains(activatable, ssName) {
			conn.Close()
			return nil
		}
	}
	var out dbus.Variant
	var session dbus.ObjectPath
	if err := conn.Object(ssName, ssPath).Call(ssIf+".OpenSession", 0, "plain", dbus.MakeVariant("")).Store(&out, &session); err != nil {
		conn.Close()
		return nil
	}
	return &secretService{conn: conn, session: session}
}

func (s *secretService) Kind() string { return "secret service" }

func attrs(name string) map[string]string {
	return map[string]string{"application": app.AppID, "name": name}
}

// prompt runs a prompt of the Secret Service (an unlock the desktop asks the person about) and waits for it.
func (s *secretService) prompt(p dbus.ObjectPath) error {
	if p == "/" || p == "" {
		return nil
	}
	ch := make(chan *dbus.Signal, 4)
	s.conn.Signal(ch)
	defer s.conn.RemoveSignal(ch)
	match := []dbus.MatchOption{dbus.WithMatchObjectPath(p), dbus.WithMatchInterface("org.freedesktop.Secret.Prompt"), dbus.WithMatchMember("Completed")}
	s.conn.AddMatchSignal(match...)
	defer s.conn.RemoveMatchSignal(match...)
	if err := s.conn.Object(ssName, p).Call("org.freedesktop.Secret.Prompt.Prompt", 0, "").Err; err != nil {
		return err
	}
	for {
		select {
		case sig := <-ch:
			if sig.Path == p && sig.Name == "org.freedesktop.Secret.Prompt.Completed" {
				if len(sig.Body) > 0 && sig.Body[0] == true {
					return errors.New("the keyring stayed locked")
				}
				return nil
			}
		case <-time.After(2 * time.Minute):
			return errors.New("the keyring did not answer")
		}
	}
}

func (s *secretService) find(name string) ([]dbus.ObjectPath, error) {
	var unlocked, locked []dbus.ObjectPath
	if err := s.conn.Object(ssName, ssPath).Call(ssIf+".SearchItems", 0, attrs(name)).Store(&unlocked, &locked); err != nil {
		return nil, err
	}
	if len(locked) > 0 {
		var done []dbus.ObjectPath
		var p dbus.ObjectPath
		if err := s.conn.Object(ssName, ssPath).Call(ssIf+".Unlock", 0, locked).Store(&done, &p); err != nil {
			return nil, err
		}
		if err := s.prompt(p); err != nil {
			return nil, err
		}
		unlocked = append(unlocked, locked...)
	}
	return unlocked, nil
}

func (s *secretService) Get(name string) ([]byte, error) {
	items, err := s.find(name)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, ErrNoSecret
	}
	var sec ssSecret
	if err := s.conn.Object(ssName, items[0]).Call("org.freedesktop.Secret.Item.GetSecret", 0, s.session).Store(&sec); err != nil {
		return nil, err
	}
	return sec.Value, nil
}

func (s *secretService) Set(name string, value []byte) error {
	var coll dbus.ObjectPath
	if err := s.conn.Object(ssName, ssPath).Call(ssIf+".ReadAlias", 0, "default").Store(&coll); err != nil || coll == "/" {
		coll = "/org/freedesktop/secrets/aliases/default"
	}
	props := map[string]dbus.Variant{
		"org.freedesktop.Secret.Item.Label":      dbus.MakeVariant(app.Name + ": " + name),
		"org.freedesktop.Secret.Item.Attributes": dbus.MakeVariant(attrs(name)),
	}
	var item, p dbus.ObjectPath
	sec := ssSecret{Session: s.session, Params: []byte{}, Value: value, ContentType: "application/octet-stream"}
	if err := s.conn.Object(ssName, coll).Call("org.freedesktop.Secret.Collection.CreateItem", 0, props, sec, true).Store(&item, &p); err != nil {
		return err
	}
	return s.prompt(p)
}

func (s *secretService) Delete(name string) error {
	items, err := s.find(name)
	if err != nil {
		return err
	}
	for _, it := range items {
		var p dbus.ObjectPath
		if err := s.conn.Object(ssName, it).Call("org.freedesktop.Secret.Item.Delete", 0).Store(&p); err != nil {
			return err
		}
		if err := s.prompt(p); err != nil {
			return err
		}
	}
	return nil
}
