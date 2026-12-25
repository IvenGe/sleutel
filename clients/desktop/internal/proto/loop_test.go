package proto

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

type recorder struct {
	mu        sync.Mutex
	jobs      []Job
	cancels   []string
	restarted []string
	revoked   int
	cloned    int
	online    []bool
}

func (r *recorder) Report() any  { return map[string]any{"terms": map[string]string{"commands": "ask"}} }
func (r *recorder) Jobs(j []Job) { r.mu.Lock(); r.jobs = append(r.jobs, j...); r.mu.Unlock() }
func (r *recorder) Cancel(ids []string) {
	r.mu.Lock()
	r.cancels = append(r.cancels, ids...)
	r.mu.Unlock()
}
func (r *recorder) Restarted(j string) {
	r.mu.Lock()
	r.restarted = append(r.restarted, j)
	r.mu.Unlock()
}
func (r *recorder) Revoked() { r.mu.Lock(); r.revoked++; r.mu.Unlock() }
func (r *recorder) Cloned()  { r.mu.Lock(); r.cloned++; r.mu.Unlock() }
func (r *recorder) Connected(on bool, _ error) {
	r.mu.Lock()
	r.online = append(r.online, on)
	r.mu.Unlock()
}

func job(id string, expires int64) map[string]any {
	return map[string]any{"id": id, "chat": map[string]any{"id": "c1", "title": "Plan the trip"}, "from": "model", "to": "Anthropic", "tainted": []string{},
		"created": expires - 120e3, "expires": expires, "act": map[string]any{"do": "run", "command": "git status", "timeout": 60}}
}

// The poll loop: every job of an answer is acked in the next poll, also those it refuses; a job id seen before is not
// given again; a job past its end is refused as expired; the cancels and a restart are handed on; revoked ends the loop.
func TestThePollLoop(t *testing.T) {
	f := newFake(t)
	c, _ := clientFor(t, f)
	rec := &recorder{}
	n := 0
	f.answer = func(route string, b map[string]any, key string) (int, any) {
		if route != "poll" {
			return 200, map[string]any{"ok": true, "now": f.now()}
		}
		n++
		now := f.now()
		switch n {
		case 1:
			return 200, map[string]any{"jobs": []any{job("j-aaaaaaaaaaaa", now+60e3), job("j-bbbbbbbbbbbb", now-1)}, "cancel": []any{}, "now": now, "restarted": "j-zzzzzzzzzzzz"}
		case 2:
			return 200, map[string]any{"jobs": []any{job("j-aaaaaaaaaaaa", now+60e3)}, "cancel": []any{"j-aaaaaaaaaaaa"}, "now": now}
		}
		return 401, map[string]any{"error": "revoked"}
	}
	l := &Loop{C: c, H: rec, Sleep: func(context.Context, time.Duration) error { return nil }}
	err := l.Run(context.Background())
	if !errors.Is(err, ErrRevoked) || rec.revoked != 1 {
		t.Fatalf("revoked ends the loop: %v", err)
	}
	if len(rec.jobs) != 1 || rec.jobs[0].ID != "j-aaaaaaaaaaaa" || rec.jobs[0].Act.Command != "git status" || rec.jobs[0].Chat.Title != "Plan the trip" {
		t.Errorf("the one new job that has not expired, once: %+v", rec.jobs)
	}
	if len(rec.cancels) != 1 || len(rec.restarted) != 1 || rec.restarted[0] != "j-zzzzzzzzzzzz" {
		t.Errorf("cancels %v restarted %v", rec.cancels, rec.restarted)
	}
	var polls []fakeReq
	var results []fakeReq
	for _, r := range f.requests() {
		if r.Route == "poll" {
			polls = append(polls, r)
		} else if r.Route == "result" {
			results = append(results, r)
		}
	}
	if acked, _ := polls[1].Body["acked"].([]any); len(acked) != 2 {
		t.Errorf("the second poll acks both jobs of the first answer, also the refused one: %v", polls[1].Body)
	}
	if polls[0].Body["report"] == nil {
		t.Error("each poll carries the report")
	}
	if len(results) != 1 || results[0].Body["job"] != "j-bbbbbbbbbbbb" || results[0].Body["status"] != "refused" || results[0].Body["reason"] != "expired" {
		t.Errorf("the expired job is refused: %+v", results)
	}
}

func TestBackOffFromOneSecondToAMinute(t *testing.T) {
	f := newFake(t)
	c, _ := clientFor(t, f)
	n := 0
	f.answer = func(route string, b map[string]any, key string) (int, any) {
		n++
		switch {
		case n <= 8:
			return 503, map[string]any{}
		case n == 9:
			return 200, map[string]any{"jobs": []any{}, "cancel": []any{}, "now": f.now()}
		case n == 10:
			return 502, map[string]any{}
		}
		return 401, map[string]any{"error": "revoked"}
	}
	var waits []time.Duration
	rec := &recorder{}
	l := &Loop{C: c, H: rec, Sleep: func(_ context.Context, d time.Duration) error { waits = append(waits, d); return nil }}
	l.Run(context.Background())
	want := []time.Duration{1, 2, 4, 8, 16, 32, 60, 60, 1}
	if len(waits) != len(want) {
		t.Fatalf("waits %v", waits)
	}
	for i, w := range want {
		if waits[i] != w*time.Second {
			t.Errorf("wait %d: %v, want %v", i, waits[i], w*time.Second)
		}
	}
	if len(rec.online) == 0 || rec.online[0] {
		t.Error("the loop says when it is not connected")
	}
}

func TestClonedPausesOnceAndTheLoopGoesOnSlowlyUntilRevoked(t *testing.T) {
	f := newFake(t)
	c, _ := clientFor(t, f)
	n := 0
	f.answer = func(string, map[string]any, string) (int, any) {
		if n++; n <= 3 {
			return 401, map[string]any{"error": "cloned"}
		}
		return 401, map[string]any{"error": "revoked"}
	}
	var waits []time.Duration
	rec := &recorder{}
	l := &Loop{C: c, H: rec, Sleep: func(_ context.Context, d time.Duration) error { waits = append(waits, d); return nil }}
	l.Run(context.Background())
	if rec.cloned != 1 || rec.revoked != 1 {
		t.Errorf("cloned %d, revoked %d", rec.cloned, rec.revoked)
	}
	for _, w := range waits {
		if w != time.Minute {
			t.Errorf("a cloned device asks once a minute: %v", waits)
		}
	}
}

func TestTheBookRefusesASeenOrExpiredJobAndOneThatIsNone(t *testing.T) {
	b := &Book{}
	j := Job{ID: "j-aaaaaaaaaaaa", Expires: 2000}
	if b.Take(j, 1000) != New || b.Take(j, 1000) != Seen || b.Take(j, 3000) != Seen {
		t.Error("a job id is run once")
	}
	if b.Take(Job{ID: "j-bbbbbbbbbbbb", Expires: 2000}, 2000) != Expired {
		t.Error("a job at its end is expired")
	}
	if b.Take(Job{ID: "j-bbbbbbbbbbbb", Expires: 9000}, 2000) != Seen {
		t.Error("and its id is not run later either")
	}
	if b.Take(Job{ID: "x", Expires: 9000}, 2000) != Bad || b.Take(Job{ID: "j-cccccccccccc"}, 2000) != Bad {
		t.Error("no id of a job, or no end")
	}
}
