//go:build linux || darwin

// What the Linux and the Mac runners share: the person's home folder, the owner a command's marks carry, and the
// working folder of commands, ~/Sleutel unless the terms name another.
package shell

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
)

func (r *Runner) home() string {
	if r.Home != "" {
		return r.Home
	}
	h, _ := os.UserHomeDir()
	return h
}

// owner names the home this runner works for: the sentinels and the marks of its commands carry it, so that a runner
// takes on only what a runner of the same home left.
func (r *Runner) owner() string {
	sum := sha256.Sum256([]byte(filepath.Clean(r.home())))
	return hex.EncodeToString(sum[:8])
}

// Dir is the working folder, ~ written out.
func (r *Runner) Dir() string {
	w := r.Workdir
	if w == "" {
		w = "~/Sleutel"
	}
	if w == "~" || strings.HasPrefix(w, "~/") {
		w = filepath.Join(r.home(), strings.TrimPrefix(w, "~"))
	}
	return w
}

func executable(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0
}

func or(s, alt string) string {
	if s != "" {
		return s
	}
	return alt
}
