//go:build linux && x11test

// The X server of the agent's tests of the tag x11test: one of their own, as they move the pointer, click and type, and
// go test runs the tests of internal/ui/x11 at the same time on the X server of xvfb-run.
package agent

import (
	"fmt"
	"os"

	"sleutel/client/internal/screen/testwin"
)

func ownX() func() {
	d, stop, err := testwin.Start(1920, 1080, 24)
	if err != nil {
		fmt.Fprintln(os.Stderr, "no X server of their own for the agent's tests:", err)
		os.Exit(1)
	}
	os.Setenv("DISPLAY", d)
	os.Setenv("XAUTHORITY", "/dev/null")
	return stop
}
