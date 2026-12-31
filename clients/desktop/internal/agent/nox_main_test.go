//go:build linux && !x11test

// Without the tag x11test the agent's tests use no X server: the screen and the hands are pretend ones.
package agent

func ownX() func() { return func() {} }
