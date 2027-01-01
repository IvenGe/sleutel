package proto

import (
	"context"
	"encoding/json"
	"errors"
	"time"
)

// A Job as the server sends it (PROTOCOL.md, A job).
type Job struct {
	ID      string   `json:"id"`
	Chat    Chat     `json:"chat"`
	Private bool     `json:"private"`
	From    string   `json:"from"`
	To      string   `json:"to"`
	Tainted []string `json:"tainted"`
	Created int64    `json:"created"`
	Expires int64    `json:"expires"`
	Act     Act      `json:"act"`
}

type Chat struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// Act is what a job asks: run (a command and its time limit), screenshot (fitted to fit, as format), batch (its steps, in
// the pixels of space: the last screenshot the model saw) or files. Raw is the act as it came: a files job is read from
// it by internal/files, so that a field of the wrong type there refuses that job (bad-job) instead of the whole poll.
type Act struct {
	Do      string            `json:"do"`
	Command string            `json:"command,omitempty"`
	Timeout int               `json:"timeout,omitempty"`
	Fit     *Fit              `json:"fit,omitempty"`
	Format  string            `json:"format,omitempty"`
	Space   []int             `json:"space,omitempty"`
	Steps   []json.RawMessage `json:"steps,omitempty"`
	Raw     json.RawMessage   `json:"-"`
}

// UnmarshalJSON reads an act and keeps its bytes as Raw.
func (a *Act) UnmarshalJSON(b []byte) error {
	type plain Act
	var p plain
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	*a = Act(p)
	a.Raw = append(json.RawMessage(nil), b...)
	return nil
}

// Fit is what a screenshot is fitted to: its long side in pixels and its visual tokens (PROTOCOL.md, A job).
type Fit struct {
	Edge   int `json:"edge"`
	Tokens int `json:"tokens"`
}

// A Result is what the device posts for a job.
type Result struct {
	Job      string  `json:"job"`
	Status   string  `json:"status"`
	Decision *string `json:"decision"`
	Reason   string  `json:"reason,omitempty"`
	Words    string  `json:"words,omitempty"`
	Output   *Output `json:"output,omitempty"`
	Image    *Image  `json:"image,omitempty"`
	Steps    []Step  `json:"steps,omitempty"`
	// Files: what each file of a files job came to, in order (PROTOCOL.md, Files).
	Files []FileResult `json:"files,omitempty"`
}

// A FileResult is one file of a files job: done, refused or failed with its reason and words, the item as it came (op,
// folder, path), and by op: a listing (entries, more, skipped), a read (size, modified, text or data, binary, hidden,
// left) or a write (size, replaced).
type FileResult struct {
	Status   string       `json:"status"`
	Reason   string       `json:"reason,omitempty"`
	Words    string       `json:"words,omitempty"`
	Op       string       `json:"op"`
	Folder   string       `json:"folder"`
	Path     string       `json:"path"`
	Entries  *[]FileEntry `json:"entries,omitempty"`
	More     *int         `json:"more,omitempty"`
	Skipped  *int         `json:"skipped,omitempty"`
	Size     *int64       `json:"size,omitempty"`
	Modified int64        `json:"modified,omitempty"`
	Text     *string      `json:"text,omitempty"`
	Data     *string      `json:"data,omitempty"`
	Binary   bool         `json:"binary,omitempty"`
	Hidden   int          `json:"hidden,omitempty"`
	Left     *int64       `json:"left,omitempty"`
	Replaced *bool        `json:"replaced,omitempty"`
}

// A FileEntry is one entry of a listing: its name, file or folder, its size in bytes (0 for a folder) and when it was
// changed last (ms).
type FileEntry struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

// A Step is what one step of a batch came to (PROTOCOL.md, A result): done, denied, timeout, refused, failed or stopped,
// with its reason; text: what it says back (where the pointer is) or the app a refused step met; words: why it failed;
// image: the picture of a screenshot or a zoom. Steps after the one that ended the batch are not posted.
type Step struct {
	Status string `json:"status"`
	Reason string `json:"reason,omitempty"`
	Text   string `json:"text,omitempty"`
	Words  string `json:"words,omitempty"`
	Image  *Image `json:"image,omitempty"`
}

// An Image is a screenshot in a result: image/jpeg or image/png, as base64, and its size in pixels.
type Image struct {
	Type string `json:"type"`
	Data string `json:"data"`
	W    int    `json:"w"`
	H    int    `json:"h"`
}

type Output struct {
	Text     string `json:"text"`
	Exit     int    `json:"exit"`
	Ms       int64  `json:"ms"`
	TimedOut bool   `json:"timedOut"`
	Clipped  bool   `json:"clipped"`
	Hidden   int    `json:"hidden"`
	Left     int    `json:"left"`
	Binary   bool   `json:"binary,omitempty"`
}

// Post sends a job's result; the answer's cancels are handed back.
func (c *Client) Post(ctx context.Context, r Result) ([]string, error) {
	var a struct {
		Cancel []string `json:"cancel"`
	}
	err := c.Do(ctx, "result", r, &a)
	return a.Cancel, err
}

// State says the device asks or runs a job; the answer's cancels are handed back.
func (c *Client) State(ctx context.Context, job, state string) ([]string, error) {
	var a struct {
		Cancel []string `json:"cancel"`
	}
	err := c.Do(ctx, "state", map[string]string{"job": job, "state": state}, &a)
	return a.Cancel, err
}

// Step says the device is at a step of a batch (counted from 0): sent every 10 seconds while a batch runs, so that the
// page sees how far it is, and the answer's cancels stop it within that time.
func (c *Client) Step(ctx context.Context, job string, step int) ([]string, error) {
	var a struct {
		Cancel []string `json:"cancel"`
	}
	err := c.Do(ctx, "state", map[string]any{"job": job, "state": "running", "step": step}, &a)
	return a.Cancel, err
}

// Bye tells the server that the device unpairs itself.
func (c *Client) Bye(ctx context.Context) error { return c.Do(ctx, "bye", map[string]any{}, nil) }

// A Handler gets what the poll loop hears.
type Handler interface {
	Report() any          // what the device says of itself in each poll
	Jobs([]Job)           // new jobs, in order
	Cancel([]string)      // jobs the page stopped
	Restarted(job string) // the client ended while this job ran: start paused
	Revoked()             // unpaired: stop everything, delete the key and the terms
	Cloned()              // two programs answer with this key: pause
	Connected(on bool, err error)
}

// The Loop polls: each answer's jobs are acked in the next poll (also those it refuses), a job id runs once, an
// expired job is refused, and on failures it waits 1 s, then 2, 4 … up to a minute. Revoked ends it.
type Loop struct {
	C     *Client
	H     Handler
	Book  Book
	Sleep func(context.Context, time.Duration) error
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (l *Loop) refuse(ctx context.Context, j Job, reason string) {
	l.C.Post(ctx, Result{Job: j.ID, Status: "refused", Reason: reason})
}

// Run polls until ctx ends or the device is revoked.
func (l *Loop) Run(ctx context.Context) error {
	wait := l.Sleep
	if wait == nil {
		wait = sleep
	}
	acked := []string{}
	backoff, online, cloned := time.Duration(0), false, false
	for ctx.Err() == nil {
		var a struct {
			Jobs      []Job    `json:"jobs"`
			Cancel    []string `json:"cancel"`
			Restarted string   `json:"restarted"`
		}
		err := l.C.Do(ctx, "poll", map[string]any{"report": l.H.Report(), "acked": acked}, &a)
		switch {
		case err == nil:
		case errors.Is(err, ErrRevoked):
			l.H.Revoked()
			return err
		case errors.Is(err, ErrCloned):
			if !cloned {
				cloned = true
				l.H.Cloned()
			}
			if wait(ctx, time.Minute) != nil {
				return ctx.Err()
			}
			continue
		case ctx.Err() != nil:
			return ctx.Err()
		default:
			if online || backoff == 0 {
				l.H.Connected(false, err)
			}
			online = false
			backoff = min(max(backoff*2, time.Second), time.Minute)
			if wait(ctx, backoff) != nil {
				return ctx.Err()
			}
			continue
		}
		if !online {
			online = true
			l.H.Connected(true, nil)
		}
		if backoff > 0 {
			backoff = 0
		}
		acked = acked[:0]
		var fresh []Job
		now := l.C.ServerNow()
		for _, j := range a.Jobs {
			acked = append(acked, j.ID)
			switch l.Book.Take(j, now) {
			case New:
				fresh = append(fresh, j)
			case Expired:
				l.refuse(ctx, j, "expired")
			case Bad:
				if jobID.MatchString(j.ID) {
					l.refuse(ctx, j, "bad-job")
				}
			}
		}
		if a.Restarted != "" {
			l.H.Restarted(a.Restarted)
		}
		if len(fresh) > 0 {
			l.H.Jobs(fresh)
		}
		if len(a.Cancel) > 0 {
			l.H.Cancel(a.Cancel)
		}
	}
	return ctx.Err()
}
