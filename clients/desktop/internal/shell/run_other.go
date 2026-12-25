//go:build !linux

package shell

import "context"

// A Runner on a system whose client comes later (Windows: a job object; macOS: zsh with responsibility disclaimed)
// runs nothing yet.
type Runner struct {
	Shell, Workdir, Home string
	Scope                func() bool
	SystemdRun           string
	Systemctl            string
}

const notYet = "Commands are not built for this system yet."

func (r *Runner) Run(ctx context.Context, s Spec) Result { return Result{Text: notYet, Exit: -1} }
func (r *Runner) Stop(string) bool                       { return false }
func (r *Runner) StopAll() int                           { return 0 }
func (r *Runner) Left() []Program                        { return nil }
func (r *Runner) EndLeft() int                           { return 0 }
func (r *Runner) Running() bool                          { return false }
func (r *Runner) ShellPath() string                      { return r.Shell }
func (r *Runner) Dir() string                            { return r.Workdir }

// Init and HideMemory are the Linux client's subreaper and its hidden memory.
func Init() error       { return nil }
func HideMemory() error { return nil }
