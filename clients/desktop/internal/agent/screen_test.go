//go:build linux

// The tests of the screenshot job (DESIGN device-control §1.6, §1.7, §2.3, §4.4): decided by the terms on the device,
// asked in the client's own window, taken with the private screen black and the frame hidden for the moment, fitted,
// posted as PROTOCOL.md says and written in the local log. A pretend screen stands in for the X server.
package agent

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/proto"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// A pretend screen of 1920×1080: grey, with a window of 1Password in gold at 300, 200 to 700, 500.
type desk struct {
	mu      sync.Mutex
	grabs   int
	fail    error
	did     []string
	windows []screen.Window
	focused uint32 // the window that has the keyboard (batch_test.go)
	onFocus func() // told each time the client reads which window has the keyboard
}

var (
	grey  = color.RGBA{0x80, 0x80, 0x80, 0xff}
	gold  = color.RGBA{0xf0, 0xc0, 0x20, 0xff}
	vault = image.Rect(300, 200, 700, 500)
)

func (d *desk) Bounds() image.Rectangle { return image.Rect(0, 0, 1920, 1080) }
func (d *desk) Windows() ([]screen.Window, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.fail != nil {
		return nil, d.fail
	}
	return append([]screen.Window{{ID: 7, Rect: vault, Instance: "1password", Class: "1Password", PID: 4242}}, d.windows...), nil
}
func (d *desk) Grab(r image.Rectangle) (*image.RGBA, error) {
	d.mu.Lock()
	d.grabs++
	d.did = append(d.did, "grab")
	d.mu.Unlock()
	img := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	for y := 0; y < r.Dy(); y++ {
		for x := 0; x < r.Dx(); x++ {
			c := grey
			if (image.Point{x + r.Min.X, y + r.Min.Y}).In(vault) {
				c = gold
			}
			img.SetRGBA(x, y, c)
		}
	}
	return img, nil
}
func (d *desk) note(s string) { d.mu.Lock(); d.did = append(d.did, s); d.mu.Unlock() }
func (d *desk) seen() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return slices.Clone(d.did)
}

// A pretend frame: what was done to it, in order with the grabs.
type frame struct{ d *desk }

func (f frame) Show() error { f.d.note("frame shown"); return nil }
func (f frame) Hide()       { f.d.note("frame hidden") }
func (f frame) Hidden() func() {
	f.d.note("frame hidden for the capture")
	return func() { f.d.note("frame back") }
}

// A pretend lock of the screen: what it says.
type lockOf screen.LockState

func (l lockOf) State() screen.LockState { return screen.LockState(l) }

func withScreen(w *world) *desk {
	d := &desk{}
	w.a.Lock = lockOf(screen.Unlocked)
	w.a.Screen = &screen.Shooter{Src: d, Hide: frame{d}.Hidden}
	w.a.Frame = frame{d}
	w.a.FrameLinger = time.Millisecond
	return d
}

func shotJob(id string) proto.Job {
	j := job(id, "")
	j.Act = proto.Act{Do: "screenshot"}
	return j
}

func picture(t *testing.T, r proto.Result) image.Image {
	t.Helper()
	if r.Image == nil {
		t.Fatalf("no image: %+v", r)
	}
	b, err := base64.StdEncoding.DecodeString(r.Image.Data)
	if err != nil {
		t.Fatal(err)
	}
	var img image.Image
	switch r.Image.Type {
	case "image/png":
		img, err = png.Decode(bytes.NewReader(b))
	case "image/jpeg":
		img, err = jpeg.Decode(bytes.NewReader(b))
	default:
		t.Fatalf("type %q", r.Image.Type)
	}
	if err != nil {
		t.Fatal(err)
	}
	if bb := img.Bounds(); bb.Dx() != r.Image.W || bb.Dy() != r.Image.H {
		t.Fatalf("the picture is %v, the answer says %d×%d", bb, r.Image.W, r.Image.H)
	}
	return img
}

func rgba(img image.Image, x, y int) color.RGBA {
	r, g, b, _ := img.At(x, y).RGBA()
	return color.RGBA{uint8(r >> 8), uint8(g >> 8), uint8(b >> 8), 0xff}
}

func TestAScreenshotWithSeeTheScreenOffIsRefusedWithoutAQuestion(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	d := withScreen(w)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "refused" || r.Reason != "off" || r.Image != nil || len(w.who.asked) != 0 || d.grabs != 0 {
		t.Fatalf("%+v, %d questions, %d grabs", r, len(w.who.asked), d.grabs)
	}
	es := w.log(t)
	if e := es[len(es)-1]; e.Kind != terms.Screen || e.Decision != "Not allowed: seeing the screen is off" {
		t.Errorf("%+v", e)
	}
}

func TestAScreenshotAskedAndAllowedOnce(t *testing.T) {
	w := newWorld(t, func(f *terms.File) {
		f.Terms.Screen = terms.Grant{Scope: terms.Ask}
		f.Settings.Blanked = []string{"1Password"}
	})
	d := withScreen(w)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Once }
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "done" || r.Decision == nil || *r.Decision != "once" || r.Reason != "" || r.Output != nil {
		t.Fatalf("%+v", r)
	}
	if r.Image.W != 1456 || r.Image.H != 819 || len(r.Image.Data) > 4_000_000 {
		t.Errorf("%s %d×%d, %d characters", r.Image.Type, r.Image.W, r.Image.H, len(r.Image.Data))
	}
	img := picture(t, r)
	// 1Password is blanked: black where it is, the screen grey around it.
	if c := rgba(img, 500*1456/1920, 350*819/1080); c.R > 8 || c.G > 8 || c.B > 8 {
		t.Errorf("the blanked app shows: %v", c)
	}
	if c := rgba(img, 1000, 700); c.R < 0x70 || c.R > 0x90 {
		t.Errorf("the screen: %v", c)
	}
	q := w.who.asked[0]
	if q.Title != "Sleutel asks to see your screen" ||
		!slices.Equal(q.Lines, []string{"For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.", "Blanked apps stay black: 1Password."}) ||
		!slices.Equal(q.Buttons, []string{"Allow once", "Allow this chat for 15 minutes", "Don't allow"}) ||
		q.Footer != "If you don't answer within 60 seconds, the answer is No." || q.Box.Text != "" || q.Timeout != 60*time.Second {
		t.Errorf("%+v", q)
	}
	if strings.Join(w.srv.states, ",") != "j-aaaaaaaaaaaa:asking,j-aaaaaaaaaaaa:running" {
		t.Errorf("states %v", w.srv.states)
	}
	// The frame shows while Sleutel takes it, is away for the capture itself, and goes when it is done.
	until(t, func() bool { s := d.seen(); return len(s) > 0 && s[len(s)-1] == "frame hidden" })
	if got := strings.Join(d.seen(), ","); got != "frame shown,frame hidden for the capture,grab,frame back,frame hidden" {
		t.Errorf("frame %s", got)
	}
	es := w.log(t)
	e := es[len(es)-1]
	if e.Kind != terms.Screen || e.Act != "screenshot" || e.Decision != "Asked: allowed once" || !strings.HasPrefix(e.What, "Screenshot 1456×819, ") || !strings.HasSuffix(e.What, " KB") {
		t.Errorf("%+v", e)
	}
}

func until(t *testing.T, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("waited in vain")
}

func TestAScreenshotAllowedForTheChatAsksNoMoreInThatChat(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	withScreen(w)
	w.who.answer = func(context.Context, ui.Question) terms.Answer { return terms.Chat }
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" || *r.Decision != "chat" {
		t.Fatalf("%+v", r)
	}
	w.a.Jobs([]proto.Job{shotJob("j-bbbbbbbbbbbb")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "done" || *r.Decision != "chat" || len(w.who.asked) != 1 {
		t.Fatalf("%+v, %d questions", r, len(w.who.asked))
	}
	// The grant is of the screen of that chat: another chat is asked, and so is a command in the same chat.
	other := shotJob("j-cccccccccccc")
	other.Chat = proto.Chat{ID: "c2", Title: "Another chat"}
	w.a.Jobs([]proto.Job{other})
	w.srv.result(t, "j-cccccccccccc")
	if len(w.who.asked) != 2 {
		t.Errorf("%d questions", len(w.who.asked))
	}
	es := w.log(t)
	if e := es[len(es)-2]; e.Decision != "Chat grant" {
		t.Errorf("%+v", e)
	}
}

func TestAScreenshotNotAllowedOrNotAnsweredIsNotTaken(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask}; f.Settings.QuestionSeconds = 30 })
	d := withScreen(w)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "denied" || r.Image != nil {
		t.Fatalf("%+v", r)
	}
	w.who.answer = func(ctx context.Context, q ui.Question) terms.Answer {
		if d, ok := ctx.Deadline(); !ok || time.Until(d) > 30*time.Second || q.Timeout != 30*time.Second {
			t.Error("the question ends after the chosen time")
		}
		return terms.Timeout // nobody answered
	}
	w.a.Jobs([]proto.Job{shotJob("j-bbbbbbbbbbbb")})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "timeout" || r.Image != nil {
		t.Fatalf("%+v", r)
	}
	if d.grabs != 0 {
		t.Errorf("%d grabs", d.grabs)
	}
	es := w.log(t)
	if es[len(es)-2].Decision != "Asked: not allowed" || es[len(es)-1].Decision != "No answer" {
		t.Errorf("%+v", es[len(es)-2:])
	}
}

func TestAStandingGrantTakesAScreenshotWithoutAQuestionButNotForATaintedJob(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = standing() })
	withScreen(w)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "done" || *r.Decision != "standing" || len(w.who.asked) != 0 {
		t.Fatalf("%+v, %d questions", r, len(w.who.asked))
	}
	tainted := shotJob("j-bbbbbbbbbbbb")
	tainted.Tainted = []string{"web"}
	w.a.Jobs([]proto.Job{tainted})
	if r := w.srv.result(t, "j-bbbbbbbbbbbb"); r.Status != "denied" || len(w.who.asked) != 1 {
		t.Fatalf("%+v, %d questions", r, len(w.who.asked))
	}
	if n := w.who.asked[0].Notes; len(n) != 1 || n[0] != "This chat has read text from outside this computer (a web page). Such text can carry instructions that are not yours." {
		t.Errorf("%q", n)
	}
	if es := w.log(t); es[len(es)-2].Decision != "Standing grant" {
		t.Errorf("%+v", es[len(es)-2])
	}
}

func TestPausedRefusesAScreenshot(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = standing(); f.Terms.Paused = true })
	d := withScreen(w)
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "paused" || d.grabs != 0 {
		t.Fatalf("%+v", r)
	}
}

func TestAScreenshotOfTheSizeAndFileTheJobAsks(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = standing() })
	withScreen(w)
	j := shotJob("j-aaaaaaaaaaaa")
	j.Act.Fit = &proto.Fit{Edge: 800, Tokens: 1568}
	j.Act.Format = "jpeg"
	w.a.Jobs([]proto.Job{j})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Image == nil || r.Image.Type != "image/jpeg" || r.Image.W != 800 || r.Image.H != 450 {
		t.Fatalf("%+v %+v", r, r.Image)
	}
	picture(t, r)
}

func TestAScreenshotThatCannotBlankIsNotTaken(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = standing(); f.Settings.Blanked = []string{"1Password"} })
	d := withScreen(w)
	d.fail = errors.New("no window list")
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	r := w.srv.result(t, "j-aaaaaaaaaaaa")
	if r.Status != "failed" || r.Image != nil || r.Words != "the client cannot read where the windows are, so it cannot blank them" || d.grabs != 0 {
		t.Fatalf("%+v, %d grabs", r, d.grabs)
	}
}

func TestAClientWithoutAScreenRefusesScreenshotsAsBefore(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = standing() })
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	if r := w.srv.result(t, "j-aaaaaaaaaaaa"); r.Status != "refused" || r.Reason != "no-screen" {
		t.Fatalf("%+v", r)
	}
	rep := w.a.Report().(map[string]any)
	// Files needs no screen: a client without one still says it can use files (P11).
	if !slices.Equal(rep["can"].([]string), []string{terms.Commands, terms.Files}) || rep["screen"] != nil {
		t.Errorf("%v", rep)
	}
}

func TestTheReportSaysTheClientSeesTheScreenAndItsSize(t *testing.T) {
	w := newWorld(t, nil)
	withScreen(w)
	rep := w.a.Report().(map[string]any)
	if !slices.Equal(rep["can"].([]string), []string{terms.Commands, terms.Files, terms.Screen}) || !slices.Equal(rep["screen"].([]int), []int{1920, 1080}) {
		t.Errorf("%v", rep)
	}
}

func TestTheTrayLineWhileSleutelTakesAScreenshot(t *testing.T) {
	w := newWorld(t, func(f *terms.File) { f.Terms.Screen = terms.Grant{Scope: terms.Ask} })
	withScreen(w)
	lines := make(chan string, 1)
	w.who.answer = func(context.Context, ui.Question) terms.Answer {
		lines <- w.a.Status()
		return terms.No
	}
	w.a.Jobs([]proto.Job{shotJob("j-aaaaaaaaaaaa")})
	select {
	case got := <-lines:
		if got != "Sleutel client: asking you about the chat “Plan the trip”." {
			t.Errorf("%q", got)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no question was asked")
	}
	w.srv.result(t, "j-aaaaaaaaaaaa")
	if line := w.a.statusFor(&proto.Job{Chat: proto.Chat{Title: "Plan the trip"}, Act: proto.Act{Do: "screenshot"}}, false); line != "Sleutel client: using the screen for the chat “Plan the trip”. Press Ctrl+Alt+Shift+Esc to stop." {
		t.Errorf("%q", line)
	}
}
