package tray

import (
	"bufio"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"
)

func startBus(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	cmd := exec.Command("dbus-daemon", "--session", "--nofork", "--print-address=1", "--address=unix:path="+filepath.Join(dir, "bus"))
	out, _ := cmd.StdoutPipe()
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

func connect(t *testing.T, addr string) *dbus.Conn {
	c, err := dbus.Connect(addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

// A pretend notification server: what the client shows.
type notifications struct {
	mu     sync.Mutex
	caps   []string
	bodies []string
}

func (n *notifications) GetCapabilities() ([]string, *dbus.Error) { return n.caps, nil }
func (n *notifications) Notify(app string, replaces uint32, icon, summary, body string, actions []string, hints map[string]dbus.Variant, timeout int32) (uint32, *dbus.Error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.bodies = append(n.bodies, app+"|"+summary+"|"+body)
	return uint32(len(n.bodies)), nil
}

func serveNotifications(t *testing.T, addr string, caps ...string) *notifications {
	c := connect(t, addr)
	n := &notifications{caps: caps}
	c.Export(n, "/org/freedesktop/Notifications", "org.freedesktop.Notifications")
	if r, err := c.RequestName("org.freedesktop.Notifications", dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		t.Fatal(err)
	}
	return n
}

func TestNotificationsGoToTheDesktopWithTheirTextKeptPlain(t *testing.T) {
	addr := startBus(t)
	if n := NewNotifier(connect(t, addr)); n != nil {
		t.Fatal("a bus without a notification server gives no notifier")
	}
	got := serveNotifications(t, addr, "body", "body-markup")
	n := NewNotifier(connect(t, addr))
	if n == nil {
		t.Fatal("no notifier")
	}
	n.Notify("Sleutel ran “echo <b>x</b> & y” for “Plan the trip” (allowed until Fri 18:00).")
	got.mu.Lock()
	defer got.mu.Unlock()
	if len(got.bodies) != 1 || got.bodies[0] != "Sleutel client|Sleutel client|Sleutel ran “echo &lt;b&gt;x&lt;/b&gt; &amp; y” for “Plan the trip” (allowed until Fri 18:00)." {
		t.Errorf("a server that reads markup gets it escaped: %q", got.bodies)
	}
}

// A pretend StatusNotifierWatcher (KDE, or GNOME with the AppIndicator extension).
type watcher struct {
	mu    sync.Mutex
	items []string
	got   chan string
}

func (w *watcher) RegisterStatusNotifierItem(sender dbus.Sender, service string) *dbus.Error {
	w.mu.Lock()
	w.items = append(w.items, service)
	w.mu.Unlock()
	w.got <- string(sender) + " " + service
	return nil
}

func labels(l layout) []string {
	var out []string
	for _, c := range l.Children {
		var it layout
		dbus.Store([]interface{}{c.Value()}, &it)
		out = append(out, it.Props["label"].Value().(string))
		for _, s := range labels(it) {
			out = append(out, "  "+s)
		}
	}
	return out
}

func TestTheTrayShowsTheStatusAndItsMenuActs(t *testing.T) {
	addr := startBus(t)
	if tr, err := Start(connect(t, addr), func() []Item { return nil }, func() {}); err == nil || tr != nil {
		t.Fatal("without a watcher there is no tray, and the client says so")
	}
	wc := connect(t, addr)
	w := &watcher{got: make(chan string, 4)}
	wc.Export(w, "/StatusNotifierWatcher", "org.kde.StatusNotifierWatcher")
	if r, err := wc.RequestName("org.kde.StatusNotifierWatcher", dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		t.Fatal(err)
	}
	var mu sync.Mutex
	paused, left, clicked := false, 2, []string{}
	menu := func() []Item {
		mu.Lock()
		defer mu.Unlock()
		items := []Item{}
		if paused {
			items = append(items, Item{Label: "Resume…", On: func() { mu.Lock(); clicked = append(clicked, "resume"); mu.Unlock() }})
		} else {
			items = append(items, Item{Label: "Stop and pause", On: func() { mu.Lock(); paused = true; clicked = append(clicked, "stop"); mu.Unlock() }})
		}
		items = append(items, Item{Label: "What Sleutel did"}, Item{Label: "Terms…"}, Item{Label: "Unpair…"}, Item{Label: "Quit"})
		if left > 0 {
			items = append(items, Item{Label: "2 programs from Sleutel commands are still running", Children: []Item{{Label: "End them", On: func() { mu.Lock(); left = 0; mu.Unlock() }}}})
		}
		return items
	}
	activated := make(chan struct{}, 1)
	c := connect(t, addr)
	tr, err := Start(c, menu, func() { activated <- struct{}{} })
	if err != nil {
		t.Fatal(err)
	}
	var service string
	select {
	case s := <-w.got:
		service = strings.Fields(s)[1]
	case <-time.After(3 * time.Second):
		t.Fatal("the tray did not register with the watcher")
	}
	tr.SetStatus("Sleutel client: connected to sleutel.example.org. Nothing is happening.", Idle)
	item := wc.Object(service, "/StatusNotifierItem")
	tip, err := item.GetProperty("org.kde.StatusNotifierItem.ToolTip")
	if err != nil {
		t.Fatal(err)
	}
	if s := tip.String(); !strings.Contains(s, "Sleutel client: connected to sleutel.example.org. Nothing is happening.") {
		t.Errorf("the tooltip: %s", s)
	}
	if v, _ := item.GetProperty("org.kde.StatusNotifierItem.Id"); v.Value() != "sleutel-client" {
		t.Errorf("id %v", v)
	}
	tr.SetStatus("Sleutel client: asking you about the chat “Plan the trip”.", Asking)
	if v, _ := item.GetProperty("org.kde.StatusNotifierItem.Status"); v.Value() != "NeedsAttention" {
		t.Errorf("asking: %v", v)
	}
	m := wc.Object(service, "/MenuBar")
	var rev uint32
	var l layout
	if err := m.Call("com.canonical.dbusmenu.GetLayout", 0, int32(0), int32(-1), []string{}).Store(&rev, &l); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(labels(l), "|"); got != "Stop and pause|What Sleutel did|Terms…|Unpair…|Quit|2 programs from Sleutel commands are still running|  End them" {
		t.Errorf("the menu: %s", got)
	}
	var first layout
	dbus.Store([]interface{}{l.Children[0].Value()}, &first)
	if err := m.Call("com.canonical.dbusmenu.Event", 0, first.ID, "clicked", dbus.MakeVariant(""), uint32(0)).Err; err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(2 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		mu.Lock()
		ok := paused
		mu.Unlock()
		if ok {
			break
		}
		if time.Now().After(end) {
			t.Fatal("Stop and pause did nothing")
		}
	}
	m.Call("com.canonical.dbusmenu.GetLayout", 0, int32(0), int32(-1), []string{}).Store(&rev, &l)
	if got := labels(l)[0]; got != "Resume…" {
		t.Errorf("after the stop the menu offers %q", got)
	}
	if err := item.Call("org.kde.StatusNotifierItem.Activate", 0, int32(0), int32(0)).Err; err != nil {
		t.Fatal(err)
	}
	select {
	case <-activated:
	case <-time.After(2 * time.Second):
		t.Error("a click on the icon opens nothing")
	}
}
