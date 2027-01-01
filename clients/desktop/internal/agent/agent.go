// Package agent is the client at work: it takes the jobs the poll loop hears, decides each by the terms, asks the
// person in the client's own window when the terms say so, runs what was allowed, posts the result and writes the
// local log; and it carries out what the server says of the device (revoked, cloned, restarted), what another program
// did to the terms file, the stop key, and every change of the terms, of which only the client's own window may widen.
package agent

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/input"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/redact"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Server is what the agent says to the server (proto.Client).
type Server interface {
	Post(ctx context.Context, r proto.Result) ([]string, error)
	State(ctx context.Context, job, state string) ([]string, error)
	Bye(ctx context.Context) error
}

// Runner runs commands (shell.Runner).
type Runner interface {
	Run(ctx context.Context, s shell.Spec) shell.Result
	Stop(job string) bool
	StopAll() int
	Adopt(job string)
	AdoptLeft() int
	Left() []shell.Program
	EndLeft() int
	Running() bool
	ShellPath() string
	Dir() string
	// Program is the file a command's first word runs, as the shell finds it, and whether commands can change it.
	Program(word string) (path string, changeable bool)
}

// A Frame is the frame of the screen (internal/ui/x11).
type Frame interface {
	Show() error
	Hide()
}

// A Watcher hears the person at this computer take over the mouse or keyboard while Sleutel acts on them (internal/ui/x11):
// person gets a value at their first key, button or move of the pointer from the moment Watch is called, and stop ends
// the watch.
type Watcher interface {
	Watch() (person <-chan struct{}, stop func())
}

// ErrNotChanged: the person did not confirm a widening.
var ErrNotChanged = errors.New("Nothing was changed.")

// An Agent is one run of the client on a paired computer.
type Agent struct {
	Store  *store.Store
	Log    *logbook.Book
	Runner Runner
	Asker  ui.Asker
	Notify ui.Notifier
	Server Server
	Now    func() time.Time
	Grants terms.Grants
	// Apply puts the settings to work (the shell and the working folder of the runner) when they are read or changed.
	Apply func(terms.Settings)
	// Screen takes screenshots of this computer; nil where the client cannot see the screen (no X server).
	Screen *screen.Shooter
	// Frame is the red frame that shows while Sleutel acts on the screen; FrameLinger how long it stays after.
	Frame       Frame
	FrameLinger time.Duration
	// Input is the mouse and keyboard of this computer; nil where the client cannot use them (no X server).
	Input input.Device
	// The limits of a batch, 0 for BatchLimit, ServerLimit and StateEvery (batch.go); the tests make them shorter.
	BatchLimit, ServerLimit, StateEvery time.Duration
	// Lock tells whether the screen of this session is locked; nil where nothing here can tell (an unknown lock).
	Lock screen.Lock
	// Takeover hears the person take over while a batch acts; nil where the client cannot tell (no X server).
	Takeover Watcher
	// TakeoverPause is how long after a take-over Sleutel asks nothing and acts not: 0 for TakeoverPause (batch.go).
	TakeoverPause time.Duration
	// Windows: the client runs on Windows, whose people read the whole working folder (C:\Users\you\Sleutel) and whose
	// questions say that Windows asks for administrator rights itself (§1.6, §2.7).
	Windows bool
	// Mac: the Terms page says that macOS asks for a command's own rights, or that commands have the client's (a runner
	// that says whether it disclaims its commands' responsibility, §6.4).
	Mac bool
	// NoStopKey: the stop key does not reach the client wherever the person is (a Wayland desktop, whose XWayland gets
	// the key only while an X window has the keyboard): the tray line says where to stop Sleutel instead (§1.8).
	NoStopKey bool
	// StopKeyOf, where set, says what the stop key is now and whether it reaches the client wherever the person is: a
	// Wayland desktop binds it in its own dialog, may bind another key than asked or none, and may take it away again
	// in its settings. It stands in for NoStopKey and the key's usual name.
	StopKeyOf func() (name string, everywhere bool)
	// NoInput says why this desktop gives no app the mouse and keyboard with the person's consent (Sway, Hyprland:
	// §2.7), for a batch that would use them; empty where the client says only that it cannot.
	NoInput string

	mu      sync.Mutex
	st      store.State
	cloned  bool
	online  bool
	lastEnd int64
	current *proto.Job
	asking  bool
	queue   []proto.Job
	wake    chan struct{}
	active  map[string]context.CancelFunc
	stopped map[string]bool  // the jobs that are stopped, whoever stopped them: every path reads this one mark
	why     map[string]error // why a job was stopped when not by Stop in Sleutel: the stop key (a take-over, §1.8), a pause or Off here
	acting  map[string]bool  // the batches that use the screen or the mouse and keyboard now
	tookAt  int64            // when the person last took over (ms), for the pause after it
	quit    bool
	sent    map[string]kept     // the results of the last 10 minutes, for a cancel of a job that is no longer here
	shots   map[string]fit.Shot // the last screenshot of each chat, whose pixels the model's coordinates are in

	frameMu    sync.Mutex
	frameGen   int
	frameTimer *time.Timer
}

// A result kept since it was made.
type kept struct {
	r  proto.Result
	at int64
}

func (a *Agent) now() time.Time {
	if a.Now != nil {
		return a.Now()
	}
	return time.Now()
}

func (a *Agent) ms() int64 { return a.now().UnixMilli() }

func (a *Agent) note(e logbook.Entry) {
	if a.Log != nil {
		a.Log.Add(e)
	}
}

func (a *Agent) say(text string) {
	if a.Notify != nil {
		a.Notify.Notify(text)
	}
}

// State is what the client keeps now.
func (a *Agent) State() store.State {
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.st
	s.Terms = s.Terms.Clone()
	return s
}

// Paired says whether the client is paired with a server.
func (a *Agent) Paired() bool { return a.State().Pairing != nil }

func (a *Agent) name() string {
	if p := a.State().Pairing; p != nil && p.Name != "" {
		return p.Name
	}
	return "this computer"
}

func (a *Agent) host() string {
	if p := a.State().Pairing; p != nil {
		return proto.HostOf(p.Origin)
	}
	return ""
}

// saveLocked writes the state; a.mu is held.
func (a *Agent) saveLocked() {
	if err := a.Store.Save(a.st); err != nil {
		a.say("The Sleutel client could not keep its terms: " + err.Error())
	}
}

// pauseLocked pauses and ends every chat grant; a.mu is held.
func (a *Agent) pauseLocked() {
	a.st.Terms.Terms.Paused = true
	a.Grants.EndAll()
	a.saveLocked()
}

// Start reads the terms (a change by another program turns everything off and pauses), starts paused when a job was
// running when the client last ended, trims the log, watches the terms file and takes jobs.
func (a *Agent) Start(ctx context.Context) error {
	if err := a.Load(); err != nil {
		return err
	}
	if a.Log != nil {
		a.Log.Trim()
	}
	if err := a.Store.Watch(ctx, a.tampered); err != nil {
		return err
	}
	go a.work(ctx)
	return nil
}

// Load reads the terms as Start does, without taking jobs: for the command line when no client runs.
func (a *Agent) Load() error {
	st, why, err := a.Store.Load()
	if err != nil {
		return err
	}
	a.mu.Lock()
	a.st = st
	a.wake = make(chan struct{}, 1)
	a.active = map[string]context.CancelFunc{}
	a.acting = map[string]bool{}
	a.stopped = map[string]bool{}
	a.why = map[string]error{}
	if why != "" {
		a.saveLocked()
	}
	job, marked := a.Store.Marked()
	if marked {
		a.Runner.Adopt(job) // the stop key ends what that command left behind
		a.pauseLocked()
		a.Store.Unmark()
	}
	// Programs that the commands of an earlier run left running: that run may have been ended between two jobs, by
	// one of them. They are counted (no widening while they run) and the stop key ends them; the client starts paused.
	left := a.Runner.AdoptLeft()
	if left > 0 && !marked {
		a.pauseLocked()
	}
	if a.Log != nil {
		a.Log.Days, a.Log.LeaveTypedOut = st.Terms.Settings.LogDays, st.Terms.Settings.LeaveTypedOut
	}
	a.mu.Unlock()
	if why != "" {
		a.note(logbook.Entry{From: "terms", Event: why})
		a.say(why)
	}
	if marked {
		a.note(logbook.Entry{From: "restart", Event: RestartText})
		a.say(RestartText)
	} else if left > 0 {
		a.note(logbook.Entry{From: "restart", Event: LeftText(left)})
		a.say(LeftText(left))
	}
	if a.Apply != nil {
		a.Apply(st.Terms.Settings)
	}
	return nil
}

// tampered: the terms file was changed by another program while the client ran.
func (a *Agent) tampered(why string) {
	a.mu.Lock()
	a.st.Terms = a.st.Terms.Off()
	a.st.Restore = ""
	a.Grants.EndAll()
	a.saveLocked()
	a.mu.Unlock()
	a.stopEverythingBy(errPausedHere) // the terms are all Off and paused: a batch that acts says it was paused here
	a.note(logbook.Entry{From: "terms", Event: why})
	a.say(why)
}

// ---- the poll loop's handler ----

// Report is what the device says of itself in each poll (shown in the page, never trusted).
func (a *Agent) Report() any {
	st := a.State()
	scopes, standing := map[string]string{}, map[string]int64{}
	for _, k := range terms.Kinds {
		g := st.Terms.Terms.Of(k)
		scopes[k] = g.Scope
		if g.Scope == terms.Allow {
			standing[k] = g.Until
		}
	}
	a.mu.Lock()
	cloned := a.cloned
	a.mu.Unlock()
	rep := map[string]any{"terms": scopes, "standing": standing, "paused": st.Terms.Terms.Paused || cloned, "locked": a.Screen != nil && a.lockState() == screen.Locked,
		"shell": shell.Family(a.Runner.ShellPath()), "workdir": tilde(a.Runner.Dir(), a.Store.P.Home, string(filepath.Separator)), "can": []string{terms.Commands, terms.Files}}
	if a.Screen != nil { // this client sees the screen: the page offers the model the screenshot, and the mouse and keyboard
		b := a.Screen.Src.Bounds()
		rep["can"], rep["screen"] = []string{terms.Commands, terms.Files, terms.Screen}, []int{b.Dx(), b.Dy()}
		if a.Input != nil {
			rep["can"] = []string{terms.Commands, terms.Input, terms.Files, terms.Screen}
		}
	}
	// The folders of Files by the names the client gave them, never their paths: the page names them to the AI.
	if fs := st.Terms.Settings.Folders; len(fs) > 0 {
		rep["folders"] = folderNames(fs)
	}
	return rep
}

func (a *Agent) shownDir() string { return a.shown(a.Runner.Dir()) }

// shown is a path as the person reads it (shownIn).
func (a *Agent) shown(d string) string {
	return a.shownIn(d, a.Store.P.Home, string(filepath.Separator))
}

// shownIn is a path as the person reads it: the home folder written as ~, but on Windows, whose people do not know ~,
// the whole path (§1.6: "PowerShell, in C:\Users\you\Sleutel:"). It is their own computer.
func (a *Agent) shownIn(d, home, sep string) string {
	if a.Windows {
		return d
	}
	return tilde(d, home, sep)
}

// tilde is a path with the home folder written as ~: also what the device reports to the server, which never gets the
// person's account name (§3.3).
func tilde(d, home, sep string) string {
	if home != "" && (d == home || strings.HasPrefix(d, home+sep)) {
		return "~" + strings.TrimPrefix(d, home)
	}
	return d
}

// Jobs takes new jobs; they are done one after another, in order.
func (a *Agent) Jobs(jobs []proto.Job) {
	a.mu.Lock()
	a.queue = append(a.queue, jobs...)
	a.mu.Unlock()
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

// Cancel stops jobs the page stopped: a question closes, a command ends with every program it started, a job that
// waits its turn never runs. A job that is not here (it is done, and the server did not get its result; or it never
// came) gets its result again, or stopped: the page's Stop then ends.
func (a *Agent) Cancel(ids []string) {
	a.mu.Lock()
	var stop []context.CancelFunc
	var again []proto.Result
	for _, id := range ids {
		if c, ok := a.active[id]; ok {
			stop = append(stop, c)
		} else if !a.queuedLocked(id) {
			if k, ok := a.sent[id]; ok {
				again = append(again, k.r)
			} else if !a.stopped[id] {
				again = append(again, proto.Result{Job: id, Status: "stopped"})
			}
		}
		a.stopped[id] = true
	}
	a.mu.Unlock()
	for _, c := range stop {
		c()
	}
	for _, id := range ids {
		a.Runner.Stop(id)
	}
	for _, r := range again {
		a.post(context.Background(), r)
	}
}

// queuedLocked says whether a job waits its turn or is the one being done; a.mu is held.
func (a *Agent) queuedLocked(id string) bool {
	if a.current != nil && a.current.ID == id {
		return true
	}
	for _, j := range a.queue {
		if j.ID == id {
			return true
		}
	}
	return false
}

// Restarted: the server says the client ended while a job ran; it starts paused.
func (a *Agent) Restarted(string) {
	a.mu.Lock()
	a.pauseLocked()
	a.mu.Unlock()
	a.note(logbook.Entry{From: "restart", Event: RestartText})
	a.say(RestartText)
}

// Cloned: two programs answer with this key; the client pauses.
func (a *Agent) Cloned() {
	a.mu.Lock()
	a.cloned = true
	a.pauseLocked()
	a.mu.Unlock()
	a.stopEverything()
	text := ClonedText(a.name())
	a.note(logbook.Entry{From: "server", Event: text})
	a.say(text)
}

// Revoked: unpaired in Sleutel. Like the stop key, then the key and the terms are deleted.
func (a *Agent) Revoked() {
	a.stopEverything()
	a.forget()
	a.note(logbook.Entry{From: "server", Event: UnpairedText})
	a.say(UnpairedText)
}

// Connected notes whether the client reaches the server.
func (a *Agent) Connected(on bool, _ error) {
	a.mu.Lock()
	a.online = on
	a.mu.Unlock()
	if a.Notify != nil {
		a.Notify.Status(a.Status())
	}
}

// forget deletes the key and the terms: everything off, no pairing.
func (a *Agent) forget() {
	for _, n := range []string{store.DeviceKey, store.DeviceKeyNew} {
		a.Store.Keyring.Delete(n)
	}
	a.mu.Lock()
	a.st = store.State{Terms: terms.Defaults()}
	a.cloned = false
	a.saveLocked()
	a.mu.Unlock()
}

// stopEverything ends every question and command, every program Sleutel commands started, every chat grant, and the
// jobs that wait.
func (a *Agent) stopEverything() int { return a.stopEverythingBy(nil) }

// stopEverythingBy stops what runs; cause is why, when it is not Stop in Sleutel (nil): the stop key (errTakeover) or
// the terms paused here, which a batch that acts says in its result.
func (a *Agent) stopEverythingBy(cause error) int {
	a.mu.Lock()
	var stop []context.CancelFunc
	for id, c := range a.active {
		a.stopLocked(id, cause)
		stop = append(stop, c)
	}
	for _, j := range a.queue {
		a.stopped[j.ID] = true
	}
	a.mu.Unlock()
	for _, c := range stop {
		c()
	}
	a.frameOff()
	if a.Input != nil { // every key and button Sleutel holds is let go
		a.Input.Release()
	}
	a.Grants.EndAll()
	return a.Runner.StopAll()
}

// Quit ends the client: what runs is stopped, and when a command was running, its mark stays, so that the client
// starts paused (a pkill from a command ends the same way as a crash, §2.8).
func (a *Agent) Quit() {
	a.mu.Lock()
	a.quit = true
	a.mu.Unlock()
	a.stopEverything()
}

// Idle says whether no job is at work now: a job that was stopped still writes its result and the log once it ends, so
// whoever removes the client's folders after a quit (the tests) waits for this first.
func (a *Agent) Idle() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.current == nil
}

// SetPairing keeps a new pairing; its terms start with everything off (§1.3).
func (a *Agent) SetPairing(p store.Pairing) {
	a.mu.Lock()
	a.st = store.State{Terms: terms.Defaults(), Pairing: &p}
	a.cloned = false
	a.Grants.EndAll()
	a.saveLocked()
	a.mu.Unlock()
	a.note(logbook.Entry{From: "pairing", Event: "Paired with " + proto.HostOf(p.Origin) + " as “" + p.Name + "”"})
}

// SetKeyAt notes when the device key was made.
func (a *Agent) SetKeyAt(t int64) {
	a.mu.Lock()
	if a.st.Pairing != nil {
		p := *a.st.Pairing
		p.KeyAt = t
		a.st.Pairing = &p
		a.saveLocked()
	}
	a.mu.Unlock()
}

// StopKey stops what runs, ends the chat grants and pauses (§1.8). It is the person at this computer: a batch it stops
// stops as a take-over, the frame's own words ("Ctrl+Alt+Shift+Esc stops it"). It pauses first, so that nothing that
// is stuck while it stops the rest (an X server that does not answer) keeps the client from pausing.
func (a *Agent) StopKey() {
	a.tookOver()
	a.mu.Lock()
	a.pauseLocked()
	a.mu.Unlock()
	n := a.stopEverythingBy(errTakeover)
	a.note(logbook.Entry{From: "stop key", Event: fmt.Sprintf("Stopped and paused; ended %s", programs(n))})
	a.say(StopTextIn(a.menuName()))
}

func programs(n int) string {
	if n == 1 {
		return "1 program"
	}
	return fmt.Sprintf("%d programs", n)
}

// ---- jobs ----

func (a *Agent) work(ctx context.Context) {
	for {
		a.mu.Lock()
		if len(a.queue) == 0 {
			a.mu.Unlock()
			select {
			case <-ctx.Done():
				return
			case <-a.wake:
			}
			continue
		}
		j := a.queue[0]
		a.queue = a.queue[1:]
		a.current = &j
		a.mu.Unlock()
		a.handle(ctx, j)
		a.mu.Lock()
		a.current, a.asking = nil, false
		delete(a.stopped, j.ID)
		delete(a.why, j.ID)
		a.mu.Unlock()
	}
}

func decision(s string) *string { return &s }

// KeepMs is how long a result is tried and kept: as long as the server waits for a job it gave (its LOST_MS).
const KeepMs = 10 * 60e3

// post sends a result. One that does not reach the server (no network, a proxy's 502, a challenge, busy) is sent
// again after 1, 2, 4 … 30 seconds, for 10 minutes at most; one the server refuses for good (unpaired, cloned) is
// dropped. The result is kept for those 10 minutes, for a cancel of a job that is no longer here.
func (a *Agent) post(ctx context.Context, r proto.Result) {
	a.mu.Lock()
	if a.sent == nil {
		a.sent = map[string]kept{}
	}
	t := a.ms()
	for id, k := range a.sent {
		if t-k.at > KeepMs || len(a.sent) > 200 {
			delete(a.sent, id)
		}
	}
	a.sent[r.Job] = kept{r, t}
	a.mu.Unlock()
	if a.send(ctx, r) {
		return
	}
	go func() {
		for wait := time.Second; a.ms()-t < KeepMs; wait = min(2*wait, 30*time.Second) {
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
			if a.send(ctx, r) {
				return
			}
		}
	}()
}

// send posts a result once; it says whether that is done with (taken, or refused for good).
func (a *Agent) send(ctx context.Context, r proto.Result) bool {
	cancels, err := a.Server.Post(ctx, r)
	if err == nil && len(cancels) > 0 {
		go a.Cancel(cancels)
	}
	var se *proto.StatusError
	again := errors.Is(err, proto.ErrUnreachable) || errors.As(err, &se) || errors.Is(err, proto.ErrNotSleutel) || errors.Is(err, proto.ErrChallenge) || errors.Is(err, proto.ErrBusy)
	return !again
}

// kindOf is the kind of the terms a job is of (§2.2).
func kindOf(j proto.Job) string {
	switch j.Act.Do {
	case "screenshot":
		return terms.Screen
	case "batch":
		return terms.Input
	case "files":
		return terms.Files
	}
	return terms.Commands
}

func (a *Agent) entry(j proto.Job) logbook.Entry {
	return logbook.Entry{Chat: j.Chat.ID, Title: j.Chat.Title, Private: j.Private, From: j.From, Kind: kindOf(j), Act: j.Act.Do, What: j.Act.Command}
}

// A permitter is a screen or a mouse and keyboard that says what the system does not let the client do with it (macOS:
// Screen & System Audio Recording, Accessibility), empty where it allows. Where it does not, a job is refused as
// refused-by-os with what is missing, before anything is asked or done: the client says which grant is missing and never
// works round it (§2.7). A platform without such grants has no permitter.
type permitter interface{ Permitted() string }

// permitWords is what the system does not let the client do with a screen or a mouse and keyboard, empty where it lets.
func permitWords(v any) string {
	if p, ok := v.(permitter); ok {
		return p.Permitted()
	}
	return ""
}

// refuseWords refuses a job for a reason with what was said of it (the system's words), and logs them.
func (a *Agent) refuseWords(ctx context.Context, j proto.Job, reason, words string) {
	a.post(ctx, proto.Result{Job: j.ID, Status: "refused", Reason: reason, Words: words})
	e := a.entry(j)
	e.Decision = "Not allowed: " + words
	a.note(e)
}

func (a *Agent) refuse(ctx context.Context, j proto.Job, reason string) {
	a.post(ctx, proto.Result{Job: j.ID, Status: "refused", Reason: reason})
	e := a.entry(j)
	words := reasonWords[reason]
	if reason == "off" {
		words = offWords[kindOf(j)]
	}
	e.Decision = "Not allowed: " + words
	a.note(e)
}

func (a *Agent) isStopped(id string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.stopped[id]
}

// grantChat is the chat a chat grant counts for. A line typed in Sleutel's terminal is the person's own: its question
// names no chat and says nothing of the AI, so "Allow this chat" chosen there holds for that chat's terminal lines only,
// never for the AI's commands in it. A grant chosen at a question about the AI's command named the chat, and covers its
// terminal lines too (grantsFor).
func grantChat(j proto.Job) string {
	if j.From == "terminal" && j.Chat.ID != "" {
		return "terminal:" + j.Chat.ID
	}
	return j.Chat.ID
}

// grantsFor gives the chat grants as Decide reads them for job j: for a line typed in Sleutel's terminal, a grant of the
// AI's commands in its chat counts too.
func grantsFor(list []terms.ChatGrant, j proto.Job) []terms.ChatGrant {
	key := grantChat(j)
	if key == j.Chat.ID {
		return list
	}
	out := slices.Clone(list)
	for _, g := range list {
		if g.Chat == j.Chat.ID {
			g.Chat = key
			out = append(out, g)
		}
	}
	return out
}

// Why a standing grant would allow a command that is asked about: the one note its question carries (the program found
// through the PATH first, as one note of the kind is enough).
type askWhy struct {
	planted    string // the file the first word runs, one that commands can change
	filesOpen  bool   // Files may write without asking now
	filesWrote bool   // Files wrote without asking after the grant was set, and what it wrote is still there
}

// decide reads the terms for a job now, with why it asks where a standing grant would allow it but for the file its
// first word runs, Files writing without asking now (which can change what any command reads: its Makefile, its
// conftest.py, the script it is given, the program itself), or a write of Files without a question since the grant was
// set (terms.Job.FilesOpen, FilesWrote): a grant of some commands is then no grant of those alone, whatever the first
// word names.
func (a *Agent) decide(j proto.Job) (d terms.Decision, why askWhy) {
	a.mu.Lock()
	t := a.st.Terms.Terms
	t.Cloned = a.cloned
	folders := a.st.Terms.Settings.Folders
	wrote := a.st.FilesWrote
	a.mu.Unlock()
	now := a.ms()
	fam := shell.Family(a.Runner.ShellPath())
	job := terms.Job{Kind: terms.Commands, Command: j.Act.Command, Shell: fam, Chat: grantChat(j), Tainted: j.Tainted, FilesWrote: wrote}
	var path string
	if words := terms.Plain(j.Act.Command, fam); len(words) > 0 {
		path, job.Changeable = a.Runner.Program(words[0])
	}
	all := a.Grants.List(now)
	grants := grantsFor(all, j)
	job.FilesOpen = filesUnasked(t, folders, all, now)
	d = terms.Decide(t, grants, job, terms.Step{}, now)
	if d.Result != terms.Asks || !(job.Changeable || job.FilesOpen || job.FilesWrote != 0) {
		return d, askWhy{}
	}
	bare := job
	bare.Changeable, bare.FilesOpen, bare.FilesWrote = false, false, 0
	if was := terms.Decide(t, grants, bare, terms.Step{}, now); was.Result != terms.Allowed || was.Via != "standing" {
		return d, askWhy{}
	}
	byPath := job
	byPath.FilesOpen, byPath.FilesWrote = false, 0
	if terms.Decide(t, grants, byPath, terms.Step{}, now).Result == terms.Asks {
		return d, askWhy{planted: a.shown(path)}
	}
	open := job
	open.FilesWrote = 0
	if terms.Decide(t, grants, open, terms.Step{}, now).Result == terms.Asks {
		return d, askWhy{filesOpen: true}
	}
	return d, askWhy{filesWrote: true}
}

// filesUnasked says whether Files may write here now without a question in some chat: by a standing grant, whatever a
// job says the chat has read (the server writes that), or by a grant of any chat (the server names a job's chat too).
// With no folder chosen Files can write nothing, and it does not count.
func filesUnasked(t terms.Terms, folders []terms.Folder, grants []terms.ChatGrant, now int64) bool {
	if len(folders) == 0 {
		return false
	}
	if terms.Decide(t, nil, terms.Job{Kind: terms.Files}, terms.Step{}, now).Result == terms.Allowed {
		return true
	}
	return t.Files.Scope != terms.Off && slices.ContainsFunc(grants, func(g terms.ChatGrant) bool { return g.Kind == terms.Files && g.Until > now })
}

// wroteUnasked keeps, with the terms, that Files writes here now without a question: what it writes is still there once
// Files asks again, so a grant of some commands set before now asks until the person gives it again (askWhy.filesWrote).
// It is kept before the file is written, so that a client that ends in the middle still knows. The time kept is never
// before the grant of commands it follows, nor before the last such write: a clock set back since the grant (or a grant
// set ahead of the clock) would make the write look older than the grant, and the grant would hold.
func (a *Agent) wroteUnasked() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.st.FilesWrote = max(a.ms(), a.st.FilesWrote, a.st.Terms.Terms.Commands.Set)
	a.saveLocked()
}

// handle does one job: decide, ask when the terms say so, run, post, log.
func (a *Agent) handle(ctx context.Context, j proto.Job) {
	if a.isStopped(j.ID) {
		a.post(ctx, proto.Result{Job: j.ID, Status: "stopped"})
		return
	}
	switch j.Act.Do {
	case "run":
		if strings.TrimSpace(j.Act.Command) == "" {
			a.refuse(ctx, j, "bad-job")
			return
		}
	case "screenshot":
		if a.Screen == nil {
			a.refuse(ctx, j, "no-screen")
		} else {
			a.screenshot(ctx, j)
		}
		return
	case "batch":
		a.batch(ctx, j)
		return
	case "files":
		a.filesJob(ctx, j)
		return
	default:
		a.refuse(ctx, j, "bad-job")
		return
	}
	d, why := a.decide(j)
	if d.Result == terms.Refuse {
		a.refuse(ctx, j, d.Reason)
		return
	}
	via, asked := d.Via, d.Result == terms.Asks
	settings := a.State().Terms.Settings
	if asked {
		answer, stopped := a.ask(ctx, j, settings, why)
		if a.notAllowed(ctx, j, answer, stopped) {
			return
		}
		via = string(answer)
		if answer == terms.Chat {
			a.Grants.Add(grantChat(j), terms.Commands, a.ms(), time.Duration(settings.ChatMinutes)*time.Minute)
		}
		// Paused, turned off or unpaired while the question was open: the answer no longer counts.
		if d, _ := a.decide(j); d.Result == terms.Refuse {
			a.refuse(ctx, j, d.Reason)
			return
		}
	}
	a.run(ctx, j, via, asked, settings)
}

// notAllowed posts and logs what a question came to when it lets nothing happen (stopped in Sleutel, no answer, Don't
// allow), and says so.
func (a *Agent) notAllowed(ctx context.Context, j proto.Job, answer terms.Answer, stopped bool) bool {
	e := a.entry(j)
	switch {
	case stopped:
		a.post(ctx, proto.Result{Job: j.ID, Status: "stopped"})
		e.Decision = "Stopped in Sleutel"
	case answer == terms.Timeout:
		a.post(ctx, proto.Result{Job: j.ID, Status: "timeout"})
		e.Decision = "No answer"
	case !answer.Allows():
		a.post(ctx, proto.Result{Job: j.ID, Status: "denied"})
		e.Decision = "Asked: not allowed"
	default:
		return false
	}
	a.note(e)
	return true
}

func (a *Agent) ask(ctx context.Context, j proto.Job, s terms.Settings, why askWhy) (terms.Answer, bool) {
	return a.askWith(ctx, j, s, QuestionFor(j, Where{Host: a.host(), Shell: shell.Family(a.Runner.ShellPath()), Dir: a.shownDir(), Seconds: s.QuestionSeconds, ChatMinutes: s.ChatMinutes,
		Planted: why.planted, FilesOpen: why.filesOpen, FilesWrote: why.filesWrote, Windows: a.Windows}))
}

// askWith asks a question about a job in the client's own window, for as long as the terms say (30 to 300 seconds);
// stopped says the page stopped the job meanwhile.
func (a *Agent) askWith(ctx context.Context, j proto.Job, s terms.Settings, q ui.Question) (terms.Answer, bool) {
	if cancels, err := a.stateWithin(ctx, j.ID, "asking"); err == nil && len(cancels) > 0 {
		go a.Cancel(cancels)
	}
	qctx, cancel := context.WithTimeout(ctx, time.Duration(min(max(s.QuestionSeconds, 30), 300))*time.Second)
	defer cancel()
	a.mu.Lock()
	a.active[j.ID], a.asking = cancel, true
	stopped := a.stopped[j.ID]
	a.mu.Unlock()
	answer := terms.No
	if !stopped {
		answer = a.Asker.Ask(qctx, q)
	}
	a.mu.Lock()
	delete(a.active, j.ID)
	a.asking = false
	stopped = a.stopped[j.ID]
	a.mu.Unlock()
	if !stopped && errors.Is(qctx.Err(), context.DeadlineExceeded) {
		answer = terms.Timeout
	}
	return answer, stopped
}

func decisionWords(via string, asked bool, minutes int) string {
	switch {
	case asked && via == "once":
		return "Asked: allowed once"
	case asked && via == "chat":
		return fmt.Sprintf("Asked: allowed this chat for %d minutes", minutes)
	case via == "chat":
		return "Chat grant"
	}
	return "Standing grant"
}

func resultWords(r shell.Result, hidden int) string {
	if r.Stopped {
		return "Stopped in Sleutel"
	}
	s := fmt.Sprintf("exit %d, %.1f s", r.Exit, float64(r.Ms)/1000)
	if r.TimedOut {
		s += ", stopped at its time limit"
	}
	if r.Binary {
		s += ", output not text"
	}
	if hidden > 0 {
		s += fmt.Sprintf(", %d hidden", hidden)
	}
	if r.Left > 0 {
		s += ", " + programs(r.Left) + " left running"
	}
	return s
}

func (a *Agent) run(ctx context.Context, j proto.Job, via string, asked bool, s terms.Settings) {
	if cancels, err := a.Server.State(ctx, j.ID, "running"); err == nil && len(cancels) > 0 {
		go a.Cancel(cancels)
	}
	rctx, cancel := context.WithCancel(ctx)
	defer cancel()
	a.mu.Lock()
	a.active[j.ID] = cancel
	stopped := a.stopped[j.ID]
	a.mu.Unlock()
	if stopped {
		cancel()
	}
	a.Store.Mark(j.ID)
	timeout := j.Act.Timeout
	if timeout <= 0 {
		timeout = 60
	}
	spec := shell.Spec{Job: j.ID, Command: j.Act.Command, Timeout: time.Duration(min(timeout, 90)) * time.Second}
	if s.HideSecrets {
		spec.Hide, spec.HideTail = redact.Hide, redact.HideTail // over the output before it is cut
	}
	res := a.Runner.Run(rctx, spec)
	a.mu.Lock()
	quit := a.quit
	a.mu.Unlock()
	if quit {
		return // the client ends during a command: the mark stays, so that it starts paused
	}
	a.Store.Unmark()
	a.mu.Lock()
	delete(a.active, j.ID)
	a.lastEnd = a.ms()
	a.mu.Unlock()
	text, hidden := res.Text, res.Hidden
	status := "done"
	if res.Stopped {
		status = "stopped"
	}
	a.post(ctx, proto.Result{Job: j.ID, Status: status, Decision: decision(via),
		Output: &proto.Output{Text: text, Exit: res.Exit, Ms: res.Ms, TimedOut: res.TimedOut, Clipped: res.Clipped, Hidden: hidden, Left: res.Left, Binary: res.Binary}})
	e := a.entry(j)
	e.Decision, e.Result = decisionWords(via, asked, s.ChatMinutes), resultWords(res, hidden)
	a.note(e)
	if !asked && !res.Stopped {
		a.say(a.ranText(j, via))
	}
}

// ranText is the notification of a command that ran under a grant, without a question (§1.8).
func (a *Agent) ranText(j proto.Job, via string) string {
	cmd := strings.SplitN(j.Act.Command, "\n", 2)[0]
	if r := []rune(cmd); len(r) > 60 {
		cmd = string(r[:60]) + "…"
	}
	until := a.State().Terms.Terms.Commands.Until
	how := "allowed until " + terms.When(until, a.ms())
	if via == "chat" {
		how = "allowed in this chat for a while"
		for _, g := range grantsFor(a.Grants.List(a.ms()), j) {
			if g.Chat == grantChat(j) && g.Kind == terms.Commands {
				how = "allowed in this chat until " + terms.When(g.Until, a.ms())
			}
		}
	}
	return fmt.Sprintf("Sleutel ran “%s” for “%s” (%s).", cmd, OneLine(j.Chat.Title), how)
}

// ---- the terms ----

func (a *Agent) activity() terms.Activity {
	a.mu.Lock()
	act := terms.Activity{Running: a.current != nil, LastEnd: a.lastEnd}
	a.mu.Unlock()
	act.Running = act.Running || a.Runner.Running()
	act.Left = len(a.Runner.Left())
	return act
}

// Can says whether this client can do a kind at all: commands everywhere, the screen where it sees one (an X server),
// the mouse and keyboard where it can also tell which window is where.
func (a *Agent) Can(kind string) bool {
	return kind == terms.Commands || kind == terms.Files || (kind == terms.Screen && a.Screen != nil) || (kind == terms.Input && a.Screen != nil && a.Input != nil)
}

// Standing says whether "Allow without asking until…" is offered for a kind on this computer. For the screen and the
// mouse and keyboard it needs a client that shows when it acts (the frame) and can tell whether the screen is locked
// (§1.8, §1.9, §6.2); where it cannot, it asks every time.
func (a *Agent) Standing(kind string) bool {
	switch kind {
	case terms.Commands, terms.Files:
		return true
	case terms.Screen, terms.Input:
		return a.Can(kind) && a.Frame != nil && a.lockState() != screen.LockUnknown
	}
	return false
}

// NoStanding says why Allow without asking is not offered for the screen or the mouse and keyboard here, or nothing
// when it is (or the kind is not one of the two).
func (a *Agent) NoStanding(kind string) string {
	if (kind != terms.Screen && kind != terms.Input) || !a.Can(kind) || a.Standing(kind) {
		return ""
	}
	if a.lockState() == screen.LockUnknown {
		return NoStandingText(kind)
	}
	return NoFrameText(kind)
}

// lockState is whether the screen is locked now; unknown where nothing here can tell.
func (a *Agent) lockState() screen.LockState {
	if a.Lock == nil {
		return screen.LockUnknown
	}
	return a.Lock.State()
}

// noStandingWhile leaves out the standing grants of the screen and of the mouse and keyboard while the lock cannot be
// told (§1.9, §6.2): they ask instead.
func noStandingWhile(t terms.Terms, lock screen.LockState) terms.Terms {
	if lock != screen.LockUnknown {
		return t
	}
	if t.Screen.Scope == terms.Allow {
		t.Screen.Scope = terms.Ask
	}
	if t.Input.Scope == terms.Allow {
		t.Input.Scope = terms.Ask
	}
	return t
}

// MayWidenNow says whether the client's window may ask for a widening now (a new pairing is one): not while Sleutel
// works here, within 30 seconds after it did, or while programs that its commands started still run (§2.8).
func (a *Agent) MayWidenNow() error { return terms.MayWiden(terms.Window, a.activity(), a.ms()) }

// ChangeTerms changes the terms from a source. Narrowing is applied at once; a widening only after the client's own
// window asked and the person said yes there, never from the command line, and never while Sleutel works here (§2.8).
func (a *Agent) ChangeTerms(ctx context.Context, next terms.File, src terms.Source) error {
	cur := a.State().Terms
	now := a.ms()
	changes := terms.Changes(cur, next, now)
	if len(changes) == 0 {
		return nil
	}
	// A number out of its range is no narrowing (a negative time would never end): refused from every source.
	if err := terms.ValidateSettings(next.Settings); err != nil {
		return err
	}
	// A folder of Files that is added is checked here whatever sent it: only a real folder, named as the client names it.
	warnings, err := a.checkFolders(cur, next)
	if err != nil {
		return err
	}
	if terms.Widens(cur, next, now) {
		// A standing grant this computer does not offer for its kind is refused, from every source: nothing else
		// may make the client see the screen or use it without asking.
		for _, k := range []string{terms.Screen, terms.Input} {
			was, g := cur.Terms.Of(k), next.Terms.Of(k)
			if g.Scope == terms.Allow && !a.Standing(k) && (was.Scope != terms.Allow || g.Until > was.Until || g.Set != was.Set) {
				return errors.New(a.NoStanding(k))
			}
		}
		if err := terms.MayWiden(src, a.activity(), now); err != nil {
			return err
		}
		if err := terms.Validate(next, now); err != nil {
			return err
		}
		c := ui.Confirmation{Title: "Change what Sleutel may do on this computer?", Lines: append(strings.Split(terms.Confirmation(cur, next, now), "\n"), warnings...), Yes: "Allow", No: "Cancel"}
		if cur.Terms.Paused && !next.Terms.Paused && len(changes) == 1 {
			c = ui.Confirmation{Title: "Resume Sleutel on this computer?", Yes: "Resume", No: "Stay paused"}
		}
		if !a.Asker.Confirm(ctx, c) {
			return ErrNotChanged
		}
		if err := terms.MayWiden(terms.Window, a.activity(), a.ms()); err != nil {
			return err // Sleutel began to work here while the window was open
		}
	}
	a.mu.Lock()
	a.st.Terms = next.Clone()
	if next.Terms.Paused {
		a.Grants.EndAll()
	}
	if offAt(next) {
		a.st.Restore = "" // the desktop asks again the next time
	}
	if a.Log != nil {
		a.Log.Days, a.Log.LeaveTypedOut = next.Settings.LogDays, next.Settings.LeaveTypedOut
	}
	a.saveLocked()
	a.mu.Unlock()
	if a.Apply != nil {
		a.Apply(next.Settings)
	}
	if cause := stopsActing(cur, next); cause != nil {
		a.stopActing(cause)
	}
	for _, c := range changes {
		a.note(logbook.Entry{From: "terms", Event: c.Line(src)})
	}
	return nil
}

// offAt says whether terms have the screen or the mouse and keyboard Off: then no restore token of the desktop's
// RemoteDesktop session is kept (§2.7).
func offAt(f terms.File) bool {
	return f.Terms.Of(terms.Screen).Scope == terms.Off || f.Terms.Of(terms.Input).Scope == terms.Off
}

// RestoreToken is the restore token of the desktop's last RemoteDesktop session (Wayland), kept with the terms: sent
// again, it stands for the person's choice in the desktop's dialog, which then shows no more.
func (a *Agent) RestoreToken() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.st.Restore
}

// KeepRestoreToken keeps the desktop's new restore token with the terms ("" for none: a token is good for one start).
// While the screen or the mouse and keyboard is Off, none is kept.
func (a *Agent) KeepRestoreToken(t string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if offAt(a.st.Terms) {
		t = ""
	}
	if a.st.Restore == t {
		return
	}
	a.st.Restore = t
	a.saveLocked()
}

// stopsActing says whether a change of the terms ends what Sleutel does on the screen now, and why: a pause, or the
// screen or the mouse and keyboard turned Off (nil: it goes on). A narrowing works at once, also in the middle of a step
// that types a long text (§1.9). An app added to the blanked ones counts from the next thing the batch reads of the
// screen (privateNow), so that a question open meanwhile can still be answered with that app black.
func stopsActing(cur, next terms.File) error {
	if next.Terms.Paused && !cur.Terms.Paused {
		return errPausedHere
	}
	var off []string
	for _, kind := range []string{terms.Screen, terms.Input} {
		if next.Terms.Of(kind).Scope == terms.Off && cur.Terms.Of(kind).Scope != terms.Off {
			off = append(off, kind)
		}
	}
	if len(off) > 0 {
		return &hereStop{reason: "off", kinds: off}
	}
	return nil
}

// stopActing stops every batch that acts now, for cause (paused or Off here), and lets go of every key and button.
func (a *Agent) stopActing(cause error) {
	a.mu.Lock()
	var stop []context.CancelFunc
	for id := range a.acting {
		a.stopLocked(id, cause)
		if c, ok := a.active[id]; ok {
			stop = append(stop, c)
		}
	}
	a.mu.Unlock()
	for _, c := range stop {
		c()
	}
	if a.Input != nil {
		a.Input.Release()
	}
}

// stopLocked marks a job stopped, with its cause unless that is Stop in Sleutel (nil); a.mu is held. A job keeps the
// cause of the first stop: its batch's context keeps that one too, and the question's path reads it here.
func (a *Agent) stopLocked(id string, cause error) {
	if cause != nil && !a.stopped[id] {
		a.why[id] = cause
	}
	a.stopped[id] = true
}

// LeftRunning counts the programs that Sleutel commands started and that still run.
func (a *Agent) LeftRunning() int { return len(a.Runner.Left()) }

// EndLeft ends the programs that Sleutel commands left running (the tray's End them), which only narrows.
func (a *Agent) EndLeft(src terms.Source) int {
	n := a.Runner.EndLeft()
	if n > 0 {
		a.note(logbook.Entry{From: "terms", Event: "Ended " + programs(n) + " that Sleutel commands left running (" + where(src) + ")"})
	}
	return n
}

// EndedText says what EndLeft did.
func EndedText(n int) string {
	if n == 0 {
		return "No program that Sleutel commands started is running."
	}
	return "Ended " + programs(n) + " that Sleutel commands started."
}

// ClearLog empties the local log, once the client's own window asked; the clearing itself is the first new line.
func (a *Agent) ClearLog(src terms.Source) error {
	if a.Log == nil {
		return nil
	}
	if err := a.Log.Clear(); err != nil {
		return err
	}
	a.note(logbook.Entry{From: "terms", Event: "The log was cleared (" + where(src) + ")"})
	return nil
}

func where(src terms.Source) string { return src.Where() }

// Pause pauses the client; it stays paused until Resume.
func (a *Agent) Pause(src terms.Source) error {
	next := a.State().Terms
	next.Terms.Paused = true
	return a.ChangeTerms(context.Background(), next, src)
}

// Resume asks the client's own window first.
func (a *Agent) Resume(ctx context.Context, src terms.Source) error {
	next := a.State().Terms
	next.Terms.Paused = false
	return a.ChangeTerms(ctx, next, src)
}

// Unpair unpairs this computer from its side: it stops everything, says bye (signed), and deletes the key and the
// terms whether or not the server answered. It gives the text to show when the server was not reached.
func (a *Agent) Unpair(ctx context.Context) string {
	name := a.name()
	a.stopEverything()
	err := a.Server.Bye(ctx)
	a.forget()
	a.note(logbook.Entry{From: "pairing", Event: "Unpaired on this computer"})
	if err != nil {
		return NotReachedText(name)
	}
	return ""
}

// ---- the tray ----

// Status is the tray's line (§1.8).
func (a *Agent) Status() string {
	st := a.State()
	left := len(a.Runner.Left())
	a.mu.Lock()
	defer a.mu.Unlock()
	switch {
	case st.Terms.Terms.Paused || a.cloned:
		return "Sleutel client: paused. Nothing will happen until you resume."
	case a.current != nil:
		return a.statusFor(a.current, a.asking)
	case left == 1:
		return "Sleutel client: 1 program that Sleutel commands started is still running."
	case left > 1:
		return fmt.Sprintf("Sleutel client: %d programs that Sleutel commands started are still running.", left)
	case !a.online:
		return "Sleutel client: not connected; trying again."
	}
	host := ""
	if st.Pairing != nil {
		host = proto.HostOf(st.Pairing.Origin)
	}
	return "Sleutel client: connected to " + host + ". Nothing is happening."
}

// stopKeyName is the stop key as the person at this computer presses it: Control+Option+Shift+Esc on a Mac (§1.8).
func (a *Agent) stopKeyName() string {
	if a.Mac {
		return "Control+Option+Shift+Esc"
	}
	return "Ctrl+Alt+Shift+Esc"
}

// menuName is the menu the client's icon opens here: the one in the menu bar on a Mac, the tray's elsewhere.
func (a *Agent) menuName() string {
	if a.Mac {
		return MenuBarMenu
	}
	return TrayMenu
}

// statusFor is the tray's line while the client is at a job: asking about it, or at work on it.
func (a *Agent) statusFor(j *proto.Job, asking bool) string {
	chat := "“" + OneLine(j.Chat.Title) + "”"
	switch {
	case asking:
		return "Sleutel client: asking you about the chat " + chat + "."
	case (j.Act.Do == "screenshot" || j.Act.Do == "batch") && a.StopKeyOf != nil:
		if name, ok := a.StopKeyOf(); ok {
			return "Sleutel client: using the screen for the chat " + chat + ". Press the stop key your desktop set (" + name + ") to stop."
		}
		return "Sleutel client: using the screen for the chat " + chat + ". Stop it in " + a.menuName() + "."
	case (j.Act.Do == "screenshot" || j.Act.Do == "batch") && a.NoStopKey:
		return "Sleutel client: using the screen for the chat " + chat + ". Stop it in " + a.menuName() + "."
	case j.Act.Do == "screenshot" || j.Act.Do == "batch":
		return "Sleutel client: using the screen for the chat " + chat + ". Press " + a.stopKeyName() + " to stop."
	}
	return "Sleutel client: running a command for the chat " + chat + "."
}

// Escaped: a program that a command started ended that command's sentinel, so what it started may run unseen (the
// runner still finds what carries the job's mark). The client pauses and says so.
func (a *Agent) Escaped(job string) {
	a.mu.Lock()
	a.pauseLocked()
	a.mu.Unlock()
	a.note(logbook.Entry{From: "terms", Event: EscapedText})
	a.say(EscapedText)
}
