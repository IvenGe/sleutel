//go:build linux

package main

// newDesk gives what the client shows on this computer: its own windows, notifications, the tray, the stop key and
// the browser for its Terms page. The test hook of a test build wraps it in a file of its own (ui_testhook.go).
var newDesk = realDesk
