// After an update on Windows, the new program is started on its own once this run has let go of its one-run mutex;
// this one then ends, and the new one deletes sleutel-client.old.exe (the running program's old name) at its start.
package main

import (
	"os/exec"
	"path/filepath"
)

func startAgain(program string) error {
	cmd := exec.Command(program)
	cmd.Dir = filepath.Dir(program)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
