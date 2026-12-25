package proto

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// A pretend Sleutel for the client's tests: it checks every signed request as the server does (PROTOCOL.md, Signed
// requests) against the keys it knows, and answers as the test says.
type fakeServer struct {
	t      *testing.T
	mu     sync.Mutex
	srv    *httptest.Server
	device string
	keys   []string // the public keys that may sign; the first is the device's
	skew   int64    // the server's clock minus this computer's, in ms
	seen   map[string]bool
	reqs   []fakeReq
	answer func(route string, body map[string]any, key string) (int, any)
	lose   func(route string) bool // close the connection instead of answering (after doing what it does)
}

type fakeReq struct {
	Route, Key string
	Time       int64
	Body       map[string]any
	Signed     bool
}

func newFake(t *testing.T) *fakeServer {
	f := &fakeServer{t: t, device: "pd-k3m9q2x7v1c8a4tz", seen: map[string]bool{}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeServer) now() int64 { return time.Now().UnixMilli() + f.skew }

func (f *fakeServer) origin() string { o, _ := OriginOf(f.srv.URL); return o }

func (f *fakeServer) serve(w http.ResponseWriter, r *http.Request) {
	route := strings.TrimPrefix(r.URL.Path, "/api/client/")
	write := func(status int, v any) {
		w.Header().Set("content-type", "application/json")
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(v)
	}
	if r.Method == "GET" && route == "version" {
		write(200, map[string]any{"version": "none", "now": f.now()})
		return
	}
	raw, _ := io.ReadAll(r.Body)
	var body map[string]any
	json.Unmarshal(raw, &body)
	f.mu.Lock()
	req := fakeReq{Route: route, Body: body}
	key := ""
	if route != "pair" {
		tm, _ := strconv.ParseInt(r.Header.Get("x-sleutel-time"), 10, 64)
		req.Time = tm
		text := RequestText(f.origin(), r.Header.Get("x-sleutel-device"), r.Method, r.URL.Path, tm, r.Header.Get("x-sleutel-nonce"), r.Header.Get("x-sleutel-run"), BodySha(raw))
		for _, k := range f.keys {
			if Verify(k, text, r.Header.Get("x-sleutel-sig")) {
				key = k
			}
		}
		req.Key, req.Signed = key, key != ""
		nonce := r.Header.Get("x-sleutel-nonce")
		bad := key == "" || r.Header.Get("x-sleutel-device") != f.device || f.seen[nonce] || r.Header.Get("x-sleutel") != "1" || abs(f.now()-tm) >= 120e3
		f.seen[nonce] = true
		f.reqs = append(f.reqs, req)
		if bad {
			f.mu.Unlock()
			write(401, map[string]any{})
			return
		}
	} else {
		f.reqs = append(f.reqs, req)
	}
	answer, lose := f.answer, f.lose
	f.mu.Unlock()
	status, v := 200, any(map[string]any{"jobs": []any{}, "cancel": []any{}, "now": f.now()})
	if answer != nil {
		status, v = answer(route, body, key)
	}
	if lose != nil && lose(route) {
		hj, _ := w.(http.Hijacker)
		conn, _, _ := hj.Hijack()
		conn.Close()
		return
	}
	write(status, v)
}

func (f *fakeServer) requests() []fakeReq {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeReq(nil), f.reqs...)
}

func abs(x int64) int64 {
	if x < 0 {
		return -x
	}
	return x
}

func clientFor(t *testing.T, f *fakeServer) (*Client, *Key) {
	k, _ := NewKey()
	f.keys = []string{k.Public()}
	c := NewClient(f.origin(), f.device, k, nil)
	c.Base = f.srv.URL
	return c, k
}

func TestARequestIsSignedOverTheBytesItSends(t *testing.T) {
	f := newFake(t)
	c, _ := clientFor(t, f)
	var out struct{ Now int64 }
	if err := c.Do(context.Background(), "result", map[string]any{"job": "j-1", "output": map[string]any{"text": "café <b> €"}}, &out); err != nil {
		t.Fatal(err)
	}
	r := f.requests()
	if len(r) != 1 || !r[0].Signed || r[0].Body["job"] != "j-1" || out.Now == 0 {
		t.Fatalf("%+v", r)
	}
	if c.Run == "" || len(c.Run) != 32 {
		t.Error("a run id of 16 random bytes in hex, new at each start")
	}
}

func TestTheTimeOffsetComesFromTheServersNow(t *testing.T) {
	f := newFake(t)
	f.skew = 5 * 60e3 // the server's clock is five minutes ahead
	c, _ := clientFor(t, f)
	if err := c.Do(context.Background(), "poll", map[string]any{"acked": []string{}}, nil); err != nil {
		t.Fatalf("after one refusal for its time, the client asks the server's time and sends again: %v", err)
	}
	r := f.requests()
	if len(r) != 2 || abs(r[1].Time-time.Now().UnixMilli()-f.skew) > 5e3 {
		t.Fatalf("the second request carries the server's time: %+v", r)
	}
	if off := c.Offset(); abs(off-f.skew) > 5e3 {
		t.Errorf("offset %d", off)
	}
	// Later answers keep it: every answer carries now.
	f.skew = 6 * 60e3
	c.Do(context.Background(), "poll", map[string]any{}, nil)
	c.Do(context.Background(), "poll", map[string]any{}, nil)
	if off := c.Offset(); abs(off-f.skew) > 70e3 {
		t.Errorf("offset %d", off)
	}
}

func TestRevokedClonedAndTheOtherRefusals(t *testing.T) {
	f := newFake(t)
	c, _ := clientFor(t, f)
	for code, want := range map[string]error{"revoked": ErrRevoked, "cloned": ErrCloned, "cancelled": ErrCancelled, "expired": ErrExpired} {
		f.answer = func(string, map[string]any, string) (int, any) { return 401, map[string]any{"error": code} }
		if err := c.Do(context.Background(), "poll", map[string]any{}, nil); !errors.Is(err, want) {
			t.Errorf("%s: %v", code, err)
		}
	}
	f.answer = func(string, map[string]any, string) (int, any) { return 429, map[string]any{"error": "busy"} }
	if err := c.Do(context.Background(), "poll", map[string]any{}, nil); !errors.Is(err, ErrBusy) {
		t.Errorf("busy: %v", err)
	}
}

func TestCloudflareAccessAndChallengesAreToldApart(t *testing.T) {
	cases := map[string]struct {
		h    http.HandlerFunc
		want error
	}{
		"the Access sign-in page": {func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("location", "https://team.cloudflareaccess.com/cdn-cgi/access/login/sleutel.example.org")
			w.WriteHeader(302)
		}, ErrAccess},
		"a challenge header": {func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("cf-mitigated", "challenge")
			w.WriteHeader(403)
			io.WriteString(w, "<html>Just a moment...</html>")
		}, ErrChallenge},
		"a page that is not Sleutel": {func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "<html>hello</html>") }, ErrNotSleutel},
	}
	for name, c := range cases {
		srv := httptest.NewServer(c.h)
		k, _ := NewKey()
		_, err := Pair(context.Background(), nil, srv.URL, Pairing{Code: "K7Q4M2XD", Name: "Laptop", OS: "linux"}, k)
		if !errors.Is(err, c.want) {
			t.Errorf("%s: %v", name, err)
		}
		srv.Close()
	}
	k, _ := NewKey()
	_, err := Pair(context.Background(), nil, "http://127.0.0.1:9", Pairing{Code: "K7Q4M2XD", OS: "linux"}, k)
	if !errors.Is(err, ErrUnreachable) || Text(err, "sleutel.example.org") != "Sleutel could not be reached at this address. Check it, and that this computer is online." {
		t.Errorf("nobody at the address: %v", err)
	}
	if Text(ErrAccess, "") != "Sleutel refused the pairing. Ask whoever runs your Sleutel to allow paired devices (a Cloudflare Access Bypass for /api/client/, see the README)." ||
		Text(ErrChallenge, "") != "Cloudflare asked this computer to prove it is a person, which a program cannot do. Ask whoever runs your Sleutel to let /api/client/ through (see the README: Paired devices, Cloudflare)." ||
		Text(ErrNotSleutel, "") != "This address answered, but not as Sleutel. Check the address." ||
		Text(ErrCode, "") != "This pairing code has expired or was already used. Make a new one in Sleutel." ||
		Text(ErrCancelled, "") != "Pairing was cancelled in Sleutel." {
		t.Error("the texts of §1.3")
	}
}

func TestPairingProvesTheKeyAndWaitsForThePage(t *testing.T) {
	f := newFake(t)
	k, _ := NewKey()
	polls := 0
	f.answer = func(route string, b map[string]any, key string) (int, any) {
		switch route {
		case "pair":
			if b["code"] != "K7Q4M2XD" || b["key"] != k.Public() || !Verify(k.Public(), PairText(f.origin(), "K7Q4M2XD", k.Public()), b["proof"].(string)) || b["name"] != "Laptop" || b["os"] != "linux" || b["kind"] != "computer" {
				return 400, map[string]any{"error": "bad"}
			}
			f.keys = []string{k.Public()}
			check, _ := CheckCode(k.Public())
			return 200, map[string]any{"id": f.device, "check": check, "now": f.now()}
		case "poll":
			if polls++; polls < 3 {
				return 200, map[string]any{"pending": true, "now": f.now()}
			}
			return 200, map[string]any{"paired": true, "jobs": []any{}, "cancel": []any{}, "now": f.now()}
		}
		return 404, map[string]any{}
	}
	got, err := Pair(context.Background(), nil, f.srv.URL, Pairing{Code: "k7q4-m2xd", Name: "Laptop", OS: "linux", OSText: "Ubuntu 24.04", Client: "0.1.0", Can: []string{"commands"}}, k)
	own, _ := CheckCode(k.Public())
	if err != nil || got.Device != f.device || got.Check != own || got.Origin != f.origin() {
		t.Fatalf("the check code of its own key: %+v %v", got, err)
	}
	if WaitingText("482913") != "Waiting for you to confirm in Sleutel. Check code: 482 913" {
		t.Error(WaitingText("482913"))
	}
	swapped := f.answer
	f.answer = func(route string, b map[string]any, key string) (int, any) {
		if route == "pair" {
			return 200, map[string]any{"id": f.device, "check": "000000", "now": f.now()}
		}
		return swapped(route, b, key)
	}
	if _, err := Pair(context.Background(), nil, f.srv.URL, Pairing{Code: "K7Q4M2XD", Name: "Laptop", OS: "linux"}, k); !errors.Is(err, ErrNotSleutel) {
		t.Errorf("a server that got another key: %v", err)
	}
	f.answer = swapped
	c := NewClient(got.Origin, got.Device, k, nil)
	c.Base = f.srv.URL
	if err := c.WaitConfirm(context.Background()); err != nil || polls != 3 {
		t.Fatalf("%v after %d polls", err, polls)
	}
	if PairedText("sleutel.example.org") != "Paired with sleutel.example.org. Everything is off until you turn it on here, in Terms." {
		t.Error(PairedText("sleutel.example.org"))
	}
	f.answer = func(string, map[string]any, string) (int, any) { return 401, map[string]any{"error": "cancelled"} }
	if err := c.WaitConfirm(context.Background()); !errors.Is(err, ErrCancelled) {
		t.Errorf("cancelled in the page: %v", err)
	}
}

// The answer to rotate can be lost on the way. The client then keeps both keys; its next request goes with the new
// one, and when that is refused, once with the old one. The one that works is kept, the other deleted.
func TestRotationWithALostAnswer(t *testing.T) {
	for _, serverGotIt := range []bool{true, false} {
		f := newFake(t)
		c, old := clientFor(t, f)
		var saved [][2]*Key
		c.OnKeys = func(cur, next *Key) error { saved = append(saved, [2]*Key{cur, next}); return nil }
		f.answer = func(route string, b map[string]any, key string) (int, any) {
			if route == "rotate" && serverGotIt {
				nk := b["key"].(string)
				if !Verify(nk, RotateText(f.origin(), f.device, nk), b["proof"].(string)) || key != old.Public() {
					return 401, map[string]any{"error": "proof"}
				}
				f.keys = []string{nk} // the old key fails from now on
			}
			return 200, map[string]any{"ok": true, "jobs": []any{}, "cancel": []any{}, "now": f.now()}
		}
		f.lose = func(route string) bool { return route == "rotate" }
		if err := c.Rotate(context.Background()); err == nil {
			t.Fatal("the answer was lost")
		}
		cur, next := c.Keys()
		if cur != old || next == nil || len(saved) == 0 || saved[len(saved)-1][1] != next {
			t.Fatal("both keys are kept, and saved, while the answer is unknown")
		}
		f.lose = nil
		if err := c.Do(context.Background(), "poll", map[string]any{}, nil); err != nil {
			t.Fatalf("server got it %v: %v", serverGotIt, err)
		}
		r := f.requests()
		cur2, next2 := c.Keys()
		if serverGotIt {
			if r[len(r)-1].Key != next.Public() || cur2 != next || next2 != nil {
				t.Errorf("the new key worked and is kept: %+v", r[len(r)-1])
			}
		} else {
			if len(r) < 3 || r[len(r)-2].Signed || r[len(r)-1].Key != old.Public() || cur2 != old || next2 != nil {
				t.Errorf("the new key was refused, the old one worked and is kept: %+v", r)
			}
		}
		if last := saved[len(saved)-1]; last[0] != cur2 || last[1] != nil {
			t.Error("what is kept is saved, and the other key is gone")
		}
	}
	// An answer that came: the new key at once.
	f := newFake(t)
	c, _ := clientFor(t, f)
	f.answer = func(route string, b map[string]any, key string) (int, any) {
		if route == "rotate" {
			f.keys = []string{b["key"].(string)}
		}
		return 200, map[string]any{"ok": true, "now": f.now()}
	}
	if err := c.Rotate(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cur, next := c.Keys(); next != nil || cur.Public() != f.keys[0] {
		t.Error("the new key is the key")
	}
}
