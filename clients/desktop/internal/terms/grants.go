package terms

import (
	"slices"
	"sync"
	"time"
)

// Grants are the chat grants, kept in memory only: they end at their time, and earlier at Stop, Pause, unpairing and
// when the client ends (§1.3).
type Grants struct {
	mu   sync.Mutex
	list []ChatGrant
}

// Add keeps "Allow this chat for d" for one chat and one kind, from now. A job without a chat id gets none.
func (g *Grants) Add(chat, kind string, now int64, d time.Duration) {
	if chat == "" {
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.list = slices.DeleteFunc(g.list, func(c ChatGrant) bool { return c.Until <= now || (c.Chat == chat && c.Kind == kind) })
	d = min(max(d, 0), time.Hour) // a chat grant lasts 5, 15 or 60 minutes (ValidateSettings): never more
	g.list = append(g.list, ChatGrant{Chat: chat, Kind: kind, Until: now + d.Milliseconds()})
}

// List gives the grants that still hold, as decide reads them.
func (g *Grants) List(now int64) []ChatGrant {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.list = slices.DeleteFunc(g.list, func(c ChatGrant) bool { return c.Until <= now })
	return slices.Clone(g.list)
}

// Holds says whether a grant for this chat and kind holds now.
func (g *Grants) Holds(chat, kind string, now int64) bool {
	return slices.ContainsFunc(g.List(now), func(c ChatGrant) bool { return c.Chat == chat && c.Kind == kind })
}

// EndAll ends every chat grant (Stop, the stop key, Pause, unpairing).
func (g *Grants) EndAll() {
	g.mu.Lock()
	g.list = nil
	g.mu.Unlock()
}
