//go:build linux || windows || darwin

// The client's subcommands, the same on Linux and Windows (DESIGN device-control §1.9, §7.10): run (the default),
// pair, terms, pause, resume, log, unpair, uninstall and version. Each system's main checks its start first.
package main

import (
	"fmt"
	"os"
	"runtime"

	"sleutel/client/internal/app"
)

const usage = `Usage: sleutel-client [run | pair <link> [--name N] | pair <address> <code> [--name N] | terms [<what> <value>] | pause | log | unpair | uninstall | version]`

// dispatch runs a subcommand and ends the program with its outcome.
func dispatch(args []string) {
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
