//go:build linux && sleutel_testhooks

package main

import (
	"context"
	"fmt"
	"os"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/testhook"
	"sleutel/client/internal/ui/x11"
)

// In a build with the test hook, a client started with SLEUTEL_CLIENT_TESTHOOK answers its questions from that
// folder (internal/testhook). Such a build is never released: clients/build.sh refuses it.
func init() {
	dir := os.Getenv("SLEUTEL_CLIENT_TESTHOOK")
	if dir == "" {
		return
	}
	real := newDesk
	newDesk = func(interactive bool) *desk {
		d := real(interactive)
		h := &testhook.Hook{Dir: dir, Real: d.asker, Notes: d.notify}
		if d.display != nil {
			d.display.OnShown = func(s x11.Shown) { h.Shown(s) }
		}
		d.asker, d.notify, d.open = h, h, h.Open
		if d.windows == "none" {
			d.windows = "test hook" // the hook answers where no window could
		}
		hooked = h
		return d
	}
	afterStart = func(ctx context.Context, c *core) {
		fmt.Fprintln(os.Stderr, testhook.Marker)
		go hooked.Terms(ctx, func(f terms.File) { c.a.SetTermsForTest(f) })
	}
}

var hooked *testhook.Hook
