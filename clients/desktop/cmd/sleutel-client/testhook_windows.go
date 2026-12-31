//go:build windows && sleutel_testhooks

// In a build with the test hook, a client started with SLEUTEL_CLIENT_TESTHOOK may start elevated: GitHub's Windows
// runner runs every job elevated, and only such a build is tested there (§6.6). Such a build is never released:
// clients/build.sh refuses it by its marker.
package main

import (
	"fmt"
	"os"

	"sleutel/client/internal/testhook"
)

func init() {
	mayRunElevated = func() bool {
		if os.Getenv("SLEUTEL_CLIENT_TESTHOOK") == "" {
			return false
		}
		fmt.Fprintln(os.Stderr, testhook.Marker)
		return true
	}
}
