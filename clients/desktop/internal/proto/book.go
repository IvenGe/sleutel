package proto

import (
	"regexp"
	"sync"
)

// A Verdict of the job book.
type Verdict int

const (
	New     Verdict = iota // run it
	Seen                   // its id came before: it runs once, so nothing more is done
	Expired                // past its end: refused as expired
	Bad                    // no job: refused as bad-job
)

var jobID = regexp.MustCompile(`^j-[0-9a-z]{4,32}$`)

// The Book remembers the job ids this run took, so that a job sent again (or replayed) never runs twice.
type Book struct {
	mu   sync.Mutex
	seen map[string]int64
}

const bookMs = 30 * 60e3

// Take says what to do with a job that came, by the server's time as this computer reckons it.
func (b *Book) Take(j Job, now int64) Verdict {
	if !jobID.MatchString(j.ID) || j.Expires <= 0 {
		return Bad
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.seen == nil {
		b.seen = map[string]int64{}
	}
	if _, ok := b.seen[j.ID]; ok {
		return Seen
	}
	if len(b.seen) > 10000 {
		for id, at := range b.seen {
			if now-at > bookMs {
				delete(b.seen, id)
			}
		}
	}
	b.seen[j.ID] = now
	if now >= j.Expires {
		return Expired
	}
	return New
}
