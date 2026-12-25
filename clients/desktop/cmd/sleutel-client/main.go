//go:build linux

// Command sleutel-client is the Sleutel client for Linux (DESIGN device-control §6.2): it lets the person's own
// Sleutel run commands on this computer, only as the person allows here.
//
//	sleutel-client                          run the client (the default)
//	sleutel-client pair <link> [--name N]   pair with a Sleutel (the link from Pair a device…), or <address> <code>
//	sleutel-client terms [<what> <value>]   show the terms, or narrow them; widening is only in the client's window
//	sleutel-client pause                    pause the client; resume it in its window
//	sleutel-client log                      what Sleutel did here
//	sleutel-client unpair                   unpair this computer
//	sleutel-client uninstall                unpair and remove everything the client keeps
//	sleutel-client version
//
// It refuses to start as root, in every build: every command it runs would then have root's rights.
package main

import (
	"fmt"
	"os"
	"runtime"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
)

const usage = `Usage: sleutel-client [run | pair <link> [--name N] | pair <address> <code> [--name N] | terms [<what> <value>] | pause | log | unpair | uninstall | version]`

func main() {
	if os.Geteuid() == 0 {
		fmt.Fprintln(os.Stderr, agent.RootText)
		os.Exit(1)
	}
	args := os.Args[1:]
	cmd := "run"
	if len(args) > 0 {
		cmd, args = args[0], args[1:]
	}
	var err error
	switch cmd {
	case "run":
		err = run()
	case "pair":
		err = pairCommand(args)
	case "terms":
		err = termsCommand(args)
	case "pause":
		err = pauseCommand()
	case "resume":
		err = resumeCommand()
	case "log":
		err = logCommand(args)
	case "unpair":
		err = unpairCommand()
	case "uninstall":
		err = uninstallCommand()
	case "version", "--version":
		fmt.Printf("sleutel-client %s (%s/%s)\n", app.Version, runtime.GOOS, runtime.GOARCH)
	case "help", "--help", "-h":
		fmt.Println(usage)
	default:
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
	}
}
