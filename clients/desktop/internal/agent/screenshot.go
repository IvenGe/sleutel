// The screenshot job (DESIGN device-control §1.6, §1.7, §2.3, §4.4, §5.4): the terms of See the screen decide it, the
// client's own window asks when they say so, and only then is the screen taken: with the private screen black (the
// blanked apps and every window of the client's own), the frame shown while Sleutel takes it and hidden for the moment
// of the capture, fitted to what the model takes, posted as PROTOCOL.md says and written in the local log. The page and
// the server can ask for a screenshot; they cannot make one happen that the terms here do not allow.
package agent

import (
	"context"
	"errors"
	"fmt"
	"image"
	"strings"
	"time"

	"sleutel/client/internal/fit"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
)

// frameLinger is how long the frame stays after Sleutel is done on the screen, so that a person sees it also for a
// screenshot that takes a moment.
const frameLinger = 2 * time.Second

// decideOf reads the terms for a job of a kind that is no command (the screen), with what decide needs of it.
func (a *Agent) decideOf(j proto.Job, kind string) terms.Decision {
	lock := a.lockState() // a locked screen is refused; one that cannot be told is asked about, never seen by a standing grant
	a.mu.Lock()
	t := a.st.Terms.Terms
	t.Cloned = a.cloned
	a.mu.Unlock()
	now := a.ms()
	return terms.Decide(noStandingWhile(t, lock), grantsFor(a.Grants.List(now), j), terms.Job{Kind: kind, Chat: grantChat(j), Tainted: j.Tainted},
		terms.Step{Locked: lock == screen.Locked}, now)
}

// fitOf is the fit a job asks, within its bounds, or the default (1456 pixels, 1568 tokens).
func fitOf(f *proto.Fit) fit.Fit {
	if f == nil {
		return fit.Default
	}
	return fit.Fit{Edge: f.Edge, Tokens: f.Tokens}.Sane()
}

// formatOf is the file a job asks: jpeg or png, or none (the smaller of the two).
func formatOf(s string) string {
	if s == "jpeg" || s == "png" {
		return s
	}
	return ""
}

func (a *Agent) screenshot(ctx context.Context, j proto.Job) {
	d := a.decideOf(j, terms.Screen)
	if d.Result == terms.Refuse {
		a.refuse(ctx, j, d.Reason)
		return
	}
	if words := permitWords(a.Screen.Src); words != "" { // the system does not let the client see the screen
		a.refuseWords(ctx, j, "refused-by-os", words)
		return
	}
	via, asked := d.Via, d.Result == terms.Asks
	settings := a.State().Terms.Settings
	if asked && a.inTakeoverPause() { // the person took over a moment ago: no question pops up while they work (§1.8)
		a.post(ctx, proto.Result{Job: j.ID, Status: "stopped", Reason: errTakeover.Error()})
		e := a.entry(j)
		e.Result = "Stopped: " + batchWords[errTakeover.Error()]
		a.note(e)
		return
	}
	if asked {
		answer, stopped := a.askWith(ctx, j, settings, ScreenQuestionFor(j, settings))
		if a.notAllowed(ctx, j, answer, stopped) {
			return
		}
		via = string(answer)
		if answer == terms.Chat {
			a.Grants.Add(grantChat(j), terms.Screen, a.ms(), time.Duration(settings.ChatMinutes)*time.Minute)
		}
		// Paused, turned off or unpaired while the question was open: the answer no longer counts.
		if d := a.decideOf(j, terms.Screen); d.Result == terms.Refuse {
			a.refuse(ctx, j, d.Reason)
			return
		}
	}
	if cancels, err := a.stateWithin(ctx, j.ID, "running"); err == nil && len(cancels) > 0 {
		go a.Cancel(cancels)
	}
	if a.isStopped(j.ID) {
		a.post(ctx, proto.Result{Job: j.ID, Status: "stopped"})
		return
	}
	a.frameOn()
	// The blanked apps as they are now: one the person added while the question was open is black too.
	img, err := a.Screen.Take(image.Rectangle{}, a.privateNow())
	var pic fit.Picture
	if err == nil {
		pic, err = fit.Make(img, fitOf(j.Act.Fit), formatOf(j.Act.Format))
	}
	a.frameLater()
	a.mu.Lock()
	a.lastEnd = a.ms()
	a.mu.Unlock()
	e := a.entry(j)
	e.Decision = decisionWords(via, asked, settings.ChatMinutes)
	var refused *screen.Refused
	if errors.As(err, &refused) { // the desktop's own dialog said no: the person's answer there (§2.7)
		a.post(ctx, proto.Result{Job: j.ID, Status: "refused", Reason: "refused-by-os", Words: refused.Words})
		e.Result = "Not taken: " + refused.Words
		a.note(e)
		return
	}
	if err != nil {
		words := err.Error()
		if !errors.Is(err, screen.ErrNoWindows) && !errors.Is(err, screen.ErrCannotBlank) {
			words = "the screen could not be taken: " + words
		}
		a.post(ctx, proto.Result{Job: j.ID, Status: "failed", Decision: decision(via), Words: words})
		e.Result = "Not taken: " + words
		a.note(e)
		return
	}
	a.keepShot(j, fit.Shot{Screen: a.Screen.Src.Bounds(), W: pic.W, H: pic.H})
	a.post(ctx, proto.Result{Job: j.ID, Status: "done", Decision: decision(via), Image: &proto.Image{Type: pic.Type, Data: pic.Base64(), W: pic.W, H: pic.H}})
	e.What = "Screenshot " + pic.Words()
	a.note(e)
}

// keepShot keeps how the last screenshot of a chat was made: the model's next coordinates are pixels of it (§4.4).
func (a *Agent) keepShot(j proto.Job, s fit.Shot) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.shots == nil {
		a.shots = map[string]fit.Shot{}
	}
	a.shots[j.Chat.ID] = s
}

// LastShot is the last screenshot taken for a chat, and whether there is one.
func (a *Agent) LastShot(chat string) (fit.Shot, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	s, ok := a.shots[chat]
	return s, ok
}

// frameOn shows the frame: Sleutel acts on the screen now.
func (a *Agent) frameOn() {
	if a.Frame == nil {
		return
	}
	a.frameMu.Lock()
	defer a.frameMu.Unlock()
	a.frameGen++
	if a.frameTimer != nil {
		a.frameTimer.Stop()
	}
	if err := a.Frame.Show(); err != nil {
		a.note(logbook.Entry{From: "screen", Event: "The frame could not be shown: " + err.Error()})
	}
}

// frameLater takes the frame away a moment after Sleutel is done, unless it acts on the screen again before.
func (a *Agent) frameLater() {
	if a.Frame == nil {
		return
	}
	linger := a.FrameLinger
	if linger <= 0 {
		linger = frameLinger
	}
	a.frameMu.Lock()
	defer a.frameMu.Unlock()
	gen := a.frameGen
	a.frameTimer = time.AfterFunc(linger, func() {
		a.frameMu.Lock()
		defer a.frameMu.Unlock()
		if a.frameGen == gen {
			a.Frame.Hide()
		}
	})
}

// frameOff takes the frame away at once: the stop key, a stop of everything.
func (a *Agent) frameOff() {
	if a.Frame == nil {
		return
	}
	a.frameMu.Lock()
	defer a.frameMu.Unlock()
	a.frameGen++
	if a.frameTimer != nil {
		a.frameTimer.Stop()
	}
	a.Frame.Hide()
}

// blankedLine names the apps the screenshot leaves black, in the question (§1.6).
func blankedLine(apps []string) string {
	var names []string
	for _, a := range apps {
		if a = strings.TrimSpace(a); a != "" {
			names = append(names, OneLine(a))
		}
	}
	if len(names) == 0 {
		return ""
	}
	return fmt.Sprintf("Blanked apps stay black: %s.", strings.Join(names, ", "))
}
