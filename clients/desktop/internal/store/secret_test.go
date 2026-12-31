package store

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/godbus/dbus/v5"
)

// A pretend Secret Service (org.freedesktop.secrets) on a bus of the test's own: the parts the client uses.
type fakeSecrets struct {
	mu    sync.Mutex
	conn  *dbus.Conn
	items map[dbus.ObjectPath]*fakeItem
	n     int
}

type fakeItem struct {
	s     *fakeSecrets
	path  dbus.ObjectPath
	attrs map[string]string
	value []byte
}

type secret struct {
	Session     dbus.ObjectPath
	Params      []byte
	Value       []byte
	ContentType string
}

const login = dbus.ObjectPath("/org/freedesktop/secrets/collection/login")

func (s *fakeSecrets) OpenSession(alg string, in dbus.Variant) (dbus.Variant, dbus.ObjectPath, *dbus.Error) {
	if alg != "plain" {
		return dbus.MakeVariant(""), "/", dbus.MakeFailedError(os.ErrInvalid)
	}
	return dbus.MakeVariant(""), "/org/freedesktop/secrets/session/1", nil
}

func (s *fakeSecrets) SearchItems(attrs map[string]string) ([]dbus.ObjectPath, []dbus.ObjectPath, *dbus.Error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []dbus.ObjectPath
	for p, it := range s.items {
		ok := true
		for k, v := range attrs {
			if it.attrs[k] != v {
				ok = false
			}
		}
		if ok {
			out = append(out, p)
		}
	}
	return out, []dbus.ObjectPath{}, nil
}

func (s *fakeSecrets) ReadAlias(name string) (dbus.ObjectPath, *dbus.Error) { return login, nil }

// stored is a copy of the items' attributes, read under the lock: the bus's handlers write the items on their own
// goroutine, and a reply on the bus is no ordering the race detector sees.
func (s *fakeSecrets) stored() []map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []map[string]string
	for _, it := range s.items {
		out = append(out, it.attrs)
	}
	return out
}

type fakeCollection struct{ s *fakeSecrets }

func (c fakeCollection) CreateItem(props map[string]dbus.Variant, sec secret, replace bool) (dbus.ObjectPath, dbus.ObjectPath, *dbus.Error) {
	s := c.s
	attrs := props["org.freedesktop.Secret.Item.Attributes"].Value().(map[string]string)
	if replace {
		found, _, _ := s.SearchItems(attrs)
		for _, p := range found {
			s.mu.Lock()
			s.items[p].value = sec.Value
			s.mu.Unlock()
			return p, "/", nil
		}
	}
	s.mu.Lock()
	s.n++
	p := dbus.ObjectPath(string(login) + "/" + strings.Repeat("i", s.n))
	it := &fakeItem{s: s, path: p, attrs: attrs, value: sec.Value}
	s.items[p] = it
	s.mu.Unlock()
	s.conn.Export(it, p, "org.freedesktop.Secret.Item")
	return p, "/", nil
}

func (it *fakeItem) GetSecret(session dbus.ObjectPath) (secret, *dbus.Error) {
	it.s.mu.Lock()
	defer it.s.mu.Unlock()
	return secret{Session: session, Params: []byte{}, Value: it.value, ContentType: "application/octet-stream"}, nil
}

func (it *fakeItem) Delete() (dbus.ObjectPath, *dbus.Error) {
	it.s.mu.Lock()
	delete(it.s.items, it.path)
	it.s.mu.Unlock()
	return "/", nil
}

func startBus(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	cmd := exec.Command("dbus-daemon", "--session", "--nofork", "--print-address=1", "--address=unix:path="+filepath.Join(dir, "bus"))
	out, _ := cmd.StdoutPipe()
	cmd.Stderr = nil
	if err := cmd.Start(); err != nil {
		t.Skip("no dbus-daemon here:", err)
	}
	t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
	addr, err := bufio.NewReader(out).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(addr)
}

func TestTheSecretServiceKeepsTheKeyWhenThereIsOne(t *testing.T) {
	addr := startBus(t)
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", addr)
	if kr := SecretService(); kr != nil {
		t.Fatal("a bus without a Secret Service has none")
	}
	conn, err := dbus.Connect(addr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fake := &fakeSecrets{conn: conn, items: map[dbus.ObjectPath]*fakeItem{}}
	conn.Export(fake, "/org/freedesktop/secrets", "org.freedesktop.Secret.Service")
	conn.Export(fakeCollection{fake}, login, "org.freedesktop.Secret.Collection")
	if reply, err := conn.RequestName("org.freedesktop.secrets", dbus.NameFlagDoNotQueue); err != nil || reply != dbus.RequestNameReplyPrimaryOwner {
		t.Fatal(err)
	}
	p := paths(t)
	kr := OpenKeyring(p.Config)
	if kr.Kind() != "secret service" || KeyringText(kr) != "" {
		t.Fatalf("the Secret Service: %s", kr.Kind())
	}
	if err := kr.Set("device-key", []byte("the key")); err != nil {
		t.Fatal(err)
	}
	if err := kr.Set("device-key", []byte("the new key")); err != nil {
		t.Fatal(err)
	}
	if b, err := kr.Get("device-key"); err != nil || string(b) != "the new key" {
		t.Fatalf("%q %v", b, err)
	}
	items := fake.stored()
	if len(items) != 1 {
		t.Errorf("one item, replaced: %d", len(items))
	}
	for _, attrs := range items {
		if attrs["application"] != "io.github.ivenge.sleutel" || attrs["name"] != "device-key" {
			t.Errorf("%v", attrs)
		}
	}
	if _, err := os.Stat(filepath.Join(p.Config, "key.pem")); !os.IsNotExist(err) {
		t.Error("no key file where there is a keyring")
	}
	if err := kr.Delete("device-key"); err != nil {
		t.Fatal(err)
	}
	if _, err := kr.Get("device-key"); err == nil || len(fake.stored()) != 0 {
		t.Error("deleted from the keyring")
	}
}

// A client started outside a desktop session (no session bus at all) must not start one of its own: godbus would run
// dbus-launch, which leaves a bus daemon running for nothing.
func TestNoSessionBusIsStartedWhereThereIsNone(t *testing.T) {
	dir := t.TempDir()
	ran := filepath.Join(dir, "ran")
	os.WriteFile(filepath.Join(dir, "dbus-launch"), []byte("#!/bin/sh\ntouch "+ran+"\nexit 1\n"), 0o755)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "")
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir()) // a runtime folder without a bus in it
	if kr := SecretService(); kr != nil {
		t.Fatal("a session without a bus has no Secret Service")
	}
	if c, err := SessionBus(); err == nil || c != nil {
		t.Error("SessionBus found a bus where there is none")
	}
	if _, err := os.Stat(ran); err == nil {
		t.Error("dbus-launch was run")
	}
}
