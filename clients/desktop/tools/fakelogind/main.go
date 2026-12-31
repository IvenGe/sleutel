//go:build linux

// Command fakelogind gives test/client/linux-screen.test.js a system bus of its own with a pretend logind on it
// (internal/testbus): it prints the bus's address, then takes one word a line on its standard input. It is a tool of the
// tests and is never released; the client under test is told the address in DBUS_SYSTEM_BUS_ADDRESS, never the system
// bus of the computer.
//
//	lock      the session is locked
//	unlock    the session is not locked
//	gone      logind leaves the bus: nothing tells the lock
//	back      logind is there again, not locked
//
// Each word is answered with "ok". The bus ends when the standard input does.
package main

import (
	"bufio"
	"fmt"
	"os"

	"sleutel/client/internal/testbus"
)

func main() {
	b, err := testbus.Start()
	must(err)
	defer b.Stop()
	serve := func(locked bool) *testbus.Logind {
		l, err := testbus.ServeLogind(b.Addr, "c2", locked)
		must(err)
		return l
	}
	l := serve(false)
	fmt.Println(b.Addr)
	in := bufio.NewScanner(os.Stdin)
	for in.Scan() {
		switch in.Text() {
		case "lock", "unlock":
			if l == nil {
				l = serve(false)
			}
			l.SetLocked(in.Text() == "lock")
		case "gone":
			if l != nil {
				l.Close()
				l = nil
			}
		case "back":
			if l == nil {
				l = serve(false)
			}
		default:
			fmt.Println("unknown:", in.Text())
			continue
		}
		fmt.Println("ok")
	}
}

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
