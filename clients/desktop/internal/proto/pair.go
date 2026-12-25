package proto

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Pairing is what a device sends about itself when it pairs.
type Pairing struct {
	Code   string   `json:"code"`
	Name   string   `json:"name"`
	OS     string   `json:"os"`
	OSText string   `json:"osText"`
	Kind   string   `json:"kind"`
	Client string   `json:"client"`
	Can    []string `json:"can"`
}

// Paired is what the server answered: the device's id and the check code, with the origin the device paired with.
type Paired struct {
	Origin, Device, Check string
	Now                   int64
}

// Pair posts the pairing (unsigned, with the proof that the device holds key). The caller then waits for the page's
// confirm with WaitConfirm. The person was asked in the client's own window before this.
func Pair(ctx context.Context, hc *http.Client, address string, p Pairing, key *Key) (Paired, error) {
	origin, err := OriginOf(address)
	if err != nil {
		return Paired{}, err
	}
	code := NormalCode(p.Code)
	if code == "" {
		return Paired{}, ErrCode
	}
	proof, err := key.Sign(PairText(origin, code, key.Public()))
	if err != nil {
		return Paired{}, err
	}
	if p.Kind == "" {
		p.Kind = "computer"
		if p.OS == "android" {
			p.Kind = "phone"
		}
	}
	p.Code = code
	body := struct {
		Pairing
		Key   string `json:"key"`
		Proof string `json:"proof"`
	}{p, key.Public(), proof}
	raw, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", strings.TrimRight(address, "/")+"/api/client/pair", bytes.NewReader(raw))
	if !strings.Contains(address, "://") {
		req, err = http.NewRequest("POST", origin+"/api/client/pair", bytes.NewReader(raw))
	}
	if err != nil {
		return Paired{}, ErrAddress
	}
	req.Header.Set("x-sleutel", "1")
	req.Header.Set("content-type", "application/json")
	req.Header.Set("user-agent", UserAgent())
	if hc == nil {
		hc = NewHTTP()
	}
	a, err := send(ctx, hc, req)
	if err != nil {
		return Paired{}, err
	}
	if err := classify(a); err != nil {
		if errors.Is(err, ErrRefused) {
			return Paired{}, ErrCode
		}
		return Paired{}, err
	}
	var out struct {
		ID    string `json:"id"`
		Check string `json:"check"`
		Now   int64  `json:"now"`
	}
	if json.Unmarshal(a.body, &out) != nil || !strings.HasPrefix(out.ID, "pd-") {
		return Paired{}, ErrNotSleutel
	}
	// The client shows the check code of its own key, never the server's: a key swapped on the way shows up as another
	// code in the page. A server that names another one now did not get this key.
	own, _ := CheckCode(key.Public())
	if out.Check != own {
		return Paired{}, ErrNotSleutel
	}
	return Paired{Origin: origin, Device: out.ID, Check: own, Now: out.Now}, nil
}

// WaitConfirm polls, signed, until the page confirms the pairing (nil), cancels it (ErrCancelled) or the pairing
// expires (ErrExpired).
func (c *Client) WaitConfirm(ctx context.Context) error {
	for {
		var a struct {
			Pending bool `json:"pending"`
			Paired  bool `json:"paired"`
		}
		err := c.Do(ctx, "poll", map[string]any{"acked": []string{}}, &a)
		switch {
		case err != nil:
			var se *StatusError
			if errors.As(err, &se) || errors.Is(err, ErrUnreachable) {
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-time.After(2 * time.Second):
				}
				continue
			}
			return err
		case a.Paired:
			return nil
		case !a.Pending:
			return nil // an answer with jobs: paired
		}
	}
}
