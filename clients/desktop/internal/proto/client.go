package proto

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"time"

	"sleutel/client/internal/app"
)

// UserAgent is what the client sends: a plain one, so that Cloudflare's checks can be told what it is
// (sleutel-client/0.1.0 (linux)).
func UserAgent() string { return "sleutel-client/" + app.Version + " (" + runtime.GOOS + ")" }

// NewHTTP is the HTTP client of the protocol: the proxy of the environment, no redirects followed (a redirect is
// Cloudflare Access's sign-in page, never Sleutel), and a limit above the server's 50 s poll.
func NewHTTP() *http.Client {
	return &http.Client{Timeout: 80 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// A Client sends the signed requests of one paired device.
type Client struct {
	Origin string // the server's origin, as the device paired with it
	Base   string // where requests go; the origin, unless a test says otherwise
	Device string
	Run    string // 16 random bytes in hex, new at every start
	HTTP   *http.Client
	Now    func() time.Time
	// OnKeys keeps the keys whenever they change (a rotation, and which of two keys worked).
	OnKeys func(cur, next *Key) error

	mu        sync.Mutex
	cur, next *Key
	offset    int64
}

func NewClient(origin, device string, cur, next *Key) *Client {
	return &Client{Origin: origin, Base: origin, Device: device, Run: randomHex(16), HTTP: NewHTTP(), Now: time.Now, cur: cur, next: next}
}

// Keys gives the key and, while a rotation's answer is unknown, the new one.
func (c *Client) Keys() (cur, next *Key) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cur, c.next
}

func (c *Client) setKeys(cur, next *Key) error {
	c.mu.Lock()
	same := c.cur == cur && c.next == next
	c.cur, c.next = cur, next
	save := c.OnKeys
	c.mu.Unlock()
	if same || save == nil {
		return nil
	}
	return save(cur, next)
}

// Offset is the server's clock minus this computer's, in ms.
func (c *Client) Offset() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.offset
}

// ServerNow is the server's time as this computer reckons it.
func (c *Client) ServerNow() int64 { return c.Now().UnixMilli() + c.Offset() }

func (c *Client) takeNow(now int64, sent, back time.Time) {
	if now <= 0 {
		return
	}
	mid := sent.Add(back.Sub(sent) / 2)
	c.mu.Lock()
	c.offset = now - mid.UnixMilli()
	c.mu.Unlock()
}

// answer is what came back: its status and body.
type answer struct {
	status int
	body   []byte
	header http.Header
}

// classify turns what came back into the protocol's errors: Cloudflare's sign-in page or challenge, something that is
// not Sleutel, and the refusals with their code.
func classify(a answer) error {
	if strings.EqualFold(a.header.Get("cf-mitigated"), "challenge") || bytes.Contains(a.body, []byte("challenge-platform")) || bytes.Contains(a.body, []byte("<title>Just a moment")) {
		return ErrChallenge
	}
	if strings.Contains(a.header.Get("location"), "cloudflareaccess.com") || bytes.Contains(a.body, []byte("cloudflareaccess.com")) {
		return ErrAccess
	}
	var b struct {
		Error string `json:"error"`
	}
	if !json.Valid(a.body) || json.Unmarshal(a.body, &b) != nil {
		return ErrNotSleutel
	}
	if a.status >= 200 && a.status < 300 {
		return nil
	}
	switch b.Error {
	case "revoked":
		return ErrRevoked
	case "cloned":
		return ErrCloned
	case "cancelled":
		return ErrCancelled
	case "expired":
		return ErrExpired
	case "busy":
		return ErrBusy
	case "code":
		return ErrCode
	case "proof":
		return ErrProof
	}
	if a.status == 429 {
		return ErrBusy
	}
	if a.status == 401 || a.status == 403 {
		return ErrRefused
	}
	return &StatusError{Status: a.status, Message: b.Error}
}

// A StatusError is an answer the protocol does not name, such as 502 from a proxy.
type StatusError struct {
	Status  int
	Message string
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("Sleutel answered %d %s", e.Status, e.Message)
}

func send(ctx context.Context, hc *http.Client, req *http.Request) (answer, error) {
	res, err := hc.Do(req.WithContext(ctx))
	if err != nil {
		if ctx.Err() != nil {
			return answer{}, ctx.Err()
		}
		return answer{}, fmt.Errorf("%w: %v", ErrUnreachable, err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return answer{}, fmt.Errorf("%w: %v", ErrUnreachable, err)
	}
	return answer{status: res.StatusCode, body: body, header: res.Header}, nil
}

func (c *Client) signed(ctx context.Context, route string, raw []byte, key *Key) (answer, time.Time, error) {
	path := "/api/client/" + route
	sent := c.Now()
	tm := sent.UnixMilli() + c.Offset()
	nonce := randomHex(16)
	sig, err := key.Sign(RequestText(c.Origin, c.Device, "POST", path, tm, nonce, c.Run, BodySha(raw)))
	if err != nil {
		return answer{}, sent, err
	}
	req, err := http.NewRequest("POST", strings.TrimRight(c.Base, "/")+path, bytes.NewReader(raw))
	if err != nil {
		return answer{}, sent, err
	}
	h := req.Header
	h.Set("x-sleutel", "1")
	h.Set("content-type", "application/json")
	h.Set("user-agent", UserAgent())
	h.Set("x-sleutel-device", c.Device)
	h.Set("x-sleutel-time", fmt.Sprint(tm))
	h.Set("x-sleutel-nonce", nonce)
	h.Set("x-sleutel-run", c.Run)
	h.Set("x-sleutel-sig", sig)
	hc := c.HTTP
	if hc == nil {
		hc = NewHTTP()
	}
	a, err := send(ctx, hc, req)
	return a, sent, err
}

// ServerTime asks the server for its time (GET /api/client/version, which needs no signature) and sets the offset.
func (c *Client) ServerTime(ctx context.Context) error {
	v, err := ServerVersion(ctx, c.HTTP, c.Base)
	if err != nil {
		return err
	}
	c.mu.Lock()
	c.offset = v.Now - c.Now().UnixMilli()
	c.mu.Unlock()
	return nil
}

// Versioned is the answer of GET /api/client/version.
type Versioned struct {
	Version string `json:"version"`
	Now     int64  `json:"now"`
}

// ServerVersion asks a server which client version its checkout carries, and its time.
func ServerVersion(ctx context.Context, hc *http.Client, base string) (Versioned, error) {
	var v Versioned
	req, err := http.NewRequest("GET", strings.TrimRight(base, "/")+"/api/client/version", nil)
	if err != nil {
		return v, err
	}
	req.Header.Set("user-agent", UserAgent())
	if hc == nil {
		hc = NewHTTP()
	}
	a, err := send(ctx, hc, req)
	if err == nil {
		err = classify(a)
	}
	if err == nil {
		err = json.Unmarshal(a.body, &v)
	}
	return v, err
}

// Do sends a signed POST to /api/client/<route> and reads its answer into out. The body is hashed as the bytes that
// are sent. While a rotation's answer is unknown it tries the new key first, then the old one once, and keeps the one
// that worked. A refusal that may be about the time is sent once more after the client asked the server's time.
func (c *Client) Do(ctx context.Context, route string, body any, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	for try := 0; ; try++ {
		cur, next := c.Keys()
		keys := []*Key{cur}
		if next != nil {
			keys = []*Key{next, cur}
		}
		var last error
		for _, k := range keys {
			a, sent, err := c.signed(ctx, route, raw, k)
			if err != nil {
				return err
			}
			err = classify(a)
			if errors.Is(err, ErrRefused) {
				last = err
				continue
			}
			if err != nil {
				return err
			}
			var now struct {
				Now int64 `json:"now"`
			}
			json.Unmarshal(a.body, &now)
			c.takeNow(now.Now, sent, c.Now())
			if next != nil {
				if err := c.setKeys(k, nil); err != nil {
					return err
				}
			}
			if out != nil {
				return json.Unmarshal(a.body, out)
			}
			return nil
		}
		if try > 0 {
			return last
		}
		before := c.Offset()
		if err := c.ServerTime(ctx); err != nil || abs64(c.Offset()-before) < 30e3 {
			return last
		}
	}
}

func abs64(x int64) int64 {
	if x < 0 {
		return -x
	}
	return x
}

// Rotate makes a new key and tells the server, signed with the old key and with proof of the new one. Both keys are
// kept until the answer comes; when it is lost, the next request finds out which one the server holds.
func (c *Client) Rotate(ctx context.Context) error {
	cur, _ := c.Keys()
	next, err := NewKey()
	if err != nil {
		return err
	}
	proof, err := next.Sign(RotateText(c.Origin, c.Device, next.Public()))
	if err != nil {
		return err
	}
	if err := c.setKeys(cur, next); err != nil {
		return err
	}
	raw, _ := json.Marshal(map[string]string{"key": next.Public(), "proof": proof})
	a, _, err := c.signed(ctx, "rotate", raw, cur)
	if err != nil {
		return err // lost: both keys stay
	}
	if err := classify(a); err != nil {
		if errors.Is(err, ErrProof) || errors.Is(err, ErrRefused) || errors.Is(err, ErrRevoked) || errors.Is(err, ErrCloned) {
			c.setKeys(cur, nil) // refused for certain: the new key is no key
		}
		return err
	}
	return c.setKeys(next, nil)
}
