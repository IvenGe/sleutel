//go:build linux

package x11

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// What another program can do to a question or a confirmation without sending any input of its own: move the window
// under the person's pointer, give it the keyboard focus, change the keyboard map, draw on it. Xvfb has no real mouse
// or keyboard, so here the XTEST devices stand for the person's own (asPerson renames them for the gate): everything
// the person does goes through XTEST, and the other program uses no input at all.
func asPerson(d *Display) {
	d.mu.Lock()
	for i := range d.devs {
		d.devs[i].Name = strings.ReplaceAll(d.devs[i].Name, "XTEST", "PERSON")
	}
	d.mu.Unlock()
}

func (s *sender) moveTo(x, y int) {
	xtest.FakeInput(s.c, xproto.MotionNotify, 0, 0, s.root, int16(x), int16(y), 0)
	s.c.Sync()
}

// press: a press and, a moment later, its release, as a hand makes them.
func (s *sender) press() {
	xtest.FakeInput(s.c, xproto.ButtonPress, 1, 0, s.root, 0, 0, 0)
	s.c.Sync()
	time.Sleep(120 * time.Millisecond)
	xtest.FakeInput(s.c, xproto.ButtonRelease, 1, 0, s.root, 0, 0, 0)
	s.c.Sync()
}

func (s *sender) tap(sym uint32) {
	k := s.keys[sym]
	xtest.FakeInput(s.c, xproto.KeyPress, byte(k), 0, s.root, 0, 0, 0)
	xtest.FakeInput(s.c, xproto.KeyRelease, byte(k), 0, s.root, 0, 0, 0)
	s.c.Sync()
}

func asked(t *testing.T, d *Display, shown chan Shown, ctx context.Context) (Shown, chan terms.Answer) {
	answer := make(chan terms.Answer, 1)
	go func() { answer <- d.Ask(ctx, question()) }()
	select {
	case w := <-shown:
		return w, answer
	case <-time.After(5 * time.Second):
		t.Fatal("the window did not come")
	}
	return Shown{}, nil
}

func answerOf(answer chan terms.Answer, wait time.Duration) string {
	select {
	case a := <-answer:
		return string(a)
	case <-time.After(wait):
		return "(no answer)"
	}
}

// toLeft: the other program first puts the window at the left edge, so that a later move to the right keeps it whole
// on the screen (a window partly off the screen counts as covered). It gives the buttons' places after that.
func toLeft(other *sender, w Shown) Shown {
	geo, _ := xproto.GetGeometry(other.c, xproto.Drawable(w.Window)).Reply()
	xproto.ConfigureWindow(other.c, xproto.Window(w.Window), xproto.ConfigWindowX, []uint32{0})
	other.c.Sync()
	for i := range w.Buttons {
		w.Buttons[i].X -= int(geo.X)
	}
	return w
}

// The harness itself: the person's own click on Allow once allows, on Don't allow refuses.
func TestThePersonsOwnClickAnswers(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s := newSender(t)
	for _, c := range []struct {
		button int
		want   string
	}{{0, "once"}, {2, "no"}} {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		w, answer := asked(t, d, shown, ctx)
		x, y := center(w.Buttons[c.button])
		s.moveTo(x-30, y)
		time.Sleep(1300 * time.Millisecond)
		s.moveTo(x, y)
		time.Sleep(100 * time.Millisecond)
		s.press()
		if got := answerOf(answer, 3*time.Second); got != c.want {
			t.Errorf("clicking %q gave %s", w.Buttons[c.button].Label, got)
		}
		cancel()
		time.Sleep(200 * time.Millisecond)
	}
}

func TestAWindowMovedUnderThePointerTakesNoClick(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t) // other only moves the window, it never sends input
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	w = toLeft(other, w)
	nx, ny := center(w.Buttons[2]) // Don't allow
	ax, _ := center(w.Buttons[0])  // Allow once
	s.moveTo(nx-40, ny)
	time.Sleep(1300 * time.Millisecond)
	s.moveTo(nx, ny) // the person's hand puts the pointer on Don't allow
	time.Sleep(300 * time.Millisecond)
	geo, _ := xproto.GetGeometry(other.c, xproto.Drawable(w.Window)).Reply()
	xproto.ConfigureWindow(other.c, xproto.Window(w.Window), xproto.ConfigWindowX, []uint32{uint32(int(geo.X) + nx - ax)})
	other.c.Sync()
	time.Sleep(150 * time.Millisecond)
	s.press() // where they put the pointer: on Don't allow, as they saw it; Allow once is under it now
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("a click aimed at Don't allow answered Allow once after another program moved the window under the pointer")
	}
}

func TestAWindowMovedWhileThePersonAimsTakesNoClick(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	w = toLeft(other, w)
	nx, ny := center(w.Buttons[2])
	ax, _ := center(w.Buttons[0])
	s.moveTo(nx-120, ny)
	time.Sleep(1300 * time.Millisecond)
	for x := nx - 120; x < nx-20; x += 20 {
		s.moveTo(x, ny)
		time.Sleep(15 * time.Millisecond)
	}
	geo, _ := xproto.GetGeometry(other.c, xproto.Drawable(w.Window)).Reply()
	xproto.ConfigureWindow(other.c, xproto.Window(w.Window), xproto.ConfigWindowX, []uint32{uint32(int(geo.X) + nx - ax)})
	other.c.Sync()
	s.moveTo(nx-10, ny) // the hand ends its move where it aimed, and clicks
	time.Sleep(15 * time.Millisecond)
	s.moveTo(nx, ny)
	time.Sleep(120 * time.Millisecond)
	s.press()
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("a click aimed at Don't allow answered Allow once: another program moved the window during the aim")
	}
}

func TestTabAndSpaceTypedForAnotherProgramAllowNothingWhenItGaveTheWindowTheFocus(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(3, 3) // the person types in another program, far from the window
	time.Sleep(1300 * time.Millisecond)
	xproto.SetInputFocus(other.c, xproto.InputFocusPointerRoot, xproto.Window(w.Window), xproto.TimeCurrentTime)
	other.c.Sync()
	time.Sleep(100 * time.Millisecond)
	s.tap(symTab) // completing a file name in their terminal
	time.Sleep(120 * time.Millisecond)
	s.tap(symSpace)
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("Tab then space, typed for another program, answered Allow once")
	}
}

func TestTypingMeantForAnotherProgramAllowsNothing(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s := newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60) // over the window's text: the focus follows the pointer
	time.Sleep(1300 * time.Millisecond)
	for _, k := range []uint32{'D', 'o', 'c', 'u', symTab, '/'} { // "cd Docu<Tab>/ " in a terminal
		if _, ok := s.keys[k]; ok {
			s.tap(k)
			time.Sleep(90 * time.Millisecond)
		}
	}
	s.tap(symSpace)
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("typing meant for a terminal answered Allow once")
	}
}

func TestAChangedKeyboardMapAllowsNothing(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60)
	time.Sleep(1300 * time.Millisecond)
	setup := xproto.Setup(other.c)
	km, _ := xproto.GetKeyboardMapping(other.c, setup.MinKeycode, byte(int(setup.MaxKeycode)-int(setup.MinKeycode)+1)).Reply()
	per := int(km.KeysymsPerKeycode)
	remap := func(code xproto.Keycode, sym uint32) {
		syms := make([]xproto.Keysym, per)
		syms[0] = xproto.Keysym(sym)
		xproto.ChangeKeyboardMapping(other.c, 1, code, byte(per), syms)
	}
	remap(s.keys[symReturn], symTab) // Return now means Tab, Escape means space
	remap(s.keys[symEscape], symSpace)
	other.c.Sync()
	t.Cleanup(func() { // the map as it was, for the tests after this one
		xproto.ChangeKeyboardMapping(other.c, byte(int(setup.MaxKeycode)-int(setup.MinKeycode)+1), setup.MinKeycode, byte(per), km.Keysyms)
		other.c.Sync()
	})
	time.Sleep(200 * time.Millisecond)
	s.tap(symReturn) // the person presses Enter, which never allows
	time.Sleep(150 * time.Millisecond)
	s.tap(symEscape) // and Escape to close it
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("Enter then Escape answered Allow once after another program changed the keyboard map")
	}
}

func TestAConfirmationAnotherProgramDrewOnTakesNoClick(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	done := make(chan bool, 1)
	c := ui.Confirmation{Title: "Change what Sleutel may do on this computer?", Lines: []string{"Allow Sleutel to run any command without asking, until Sat 12:00?"}, Yes: "Allow", No: "Cancel"}
	go func() { done <- d.Confirm(ctx, c) }()
	w := <-shown
	time.Sleep(1300 * time.Millisecond)
	// The other program copies the picture of the Cancel button onto the Allow button.
	origin, _ := xproto.TranslateCoordinates(other.c, xproto.Window(w.Window), other.root, 0, 0).Reply()
	ox, oy := int(origin.DstX), int(origin.DstY)
	yes, no := w.Buttons[0], w.Buttons[1]
	pix, err := xproto.GetImage(other.c, xproto.ImageFormatZPixmap, xproto.Drawable(w.Window), int16(no.X-ox), int16(no.Y-oy), uint16(no.W), uint16(no.H), 0xffffffff).Reply()
	if err != nil {
		t.Fatal(err)
	}
	wdt := min(yes.W, no.W)
	var data []byte
	for y := 0; y < yes.H; y++ {
		data = append(data, pix.Data[y*no.W*4:y*no.W*4+wdt*4]...)
	}
	gc, _ := xproto.NewGcontextId(other.c)
	xproto.CreateGC(other.c, gc, xproto.Drawable(w.Window), 0, nil)
	xproto.PutImage(other.c, xproto.ImageFormatZPixmap, xproto.Drawable(w.Window), gc, uint16(wdt), uint16(yes.H), int16(yes.X-ox), int16(yes.Y-oy), 0, 24, data)
	other.c.Sync()
	x, y := center(yes)
	s.moveTo(x-20, y)
	time.Sleep(200 * time.Millisecond)
	s.moveTo(x, y)
	time.Sleep(100 * time.Millisecond)
	s.press() // the person clicks what reads Cancel
	select {
	case v := <-done:
		if v {
			t.Errorf("a click on what the window showed as Cancel confirmed the widening")
		}
	case <-time.After(3 * time.Second):
	}
}

// typeWord types the letters of a word, as a hand does.
func (s *sender) typeWord(w string) {
	for _, r := range w {
		s.tap(uint32(r))
		time.Sleep(60 * time.Millisecond)
	}
}

// The person's own keys allow: Tab to the button, the word the window shows, then space. In a question that is Allow
// once (one Tab) or Allow this chat (two), in a confirmation the wider term (one Tab).
func TestThePersonsOwnKeysAllowWithTheWordTheWindowShows(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s := newSender(t)
	for _, c := range []struct {
		tabs int
		want string
	}{{1, "once"}, {2, "chat"}} {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		w, answer := asked(t, d, shown, ctx)
		if len(w.Word) != 5 {
			t.Fatalf("the window's word: %q", w.Word)
		}
		s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60) // over the window's text: the focus follows the pointer
		time.Sleep(1300 * time.Millisecond)
		for i := 0; i < c.tabs; i++ {
			s.tap(symTab)
			time.Sleep(80 * time.Millisecond)
		}
		s.typeWord(w.Word)
		s.tap(symSpace)
		if got := answerOf(answer, 3*time.Second); got != c.want {
			t.Errorf("%d Tab, the word and space: %s, want %s", c.tabs, got, c.want)
		}
		cancel()
		time.Sleep(200 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	done := make(chan bool, 1)
	go func() {
		done <- d.Confirm(ctx, ui.Confirmation{Title: "Pair this computer with sleutel.example.org?", Lines: []string{"Sleutel there can then ask to use this computer."}, Yes: "Pair", No: "Cancel"})
	}()
	w := <-shown
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-40)
	time.Sleep(1300 * time.Millisecond)
	s.tap(symTab)
	time.Sleep(80 * time.Millisecond)
	s.typeWord(w.Word)
	s.tap(symSpace)
	select {
	case v := <-done:
		if !v {
			t.Error("Tab, the word and space in the confirmation gave Cancel")
		}
	case <-time.After(3 * time.Second):
		t.Error("Tab, the word and space in the confirmation gave no answer")
	}
}

// Another program that reads the word off the screen and changes the keyboard map before each of the person's keys,
// so that whatever key they press reads as the next letter, gets nothing: a change of the map starts the word again.
// The window then still answers: Escape says No (a window that had stopped would pass the first check for nothing).
func TestTheWordMadeOfKeysAnotherProgramRemappedAllowsNothing(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60)
	time.Sleep(1300 * time.Millisecond)
	setup := xproto.Setup(other.c)
	km, _ := xproto.GetKeyboardMapping(other.c, setup.MinKeycode, byte(int(setup.MaxKeycode)-int(setup.MinKeycode)+1)).Reply()
	per := int(km.KeysymsPerKeycode)
	t.Cleanup(func() {
		xproto.ChangeKeyboardMapping(other.c, byte(int(setup.MaxKeycode)-int(setup.MinKeycode)+1), setup.MinKeycode, byte(per), km.Keysyms)
		other.c.Sync()
	})
	key := s.keys['a'] // the person presses a, which is in no word
	s.tap(symTab)
	time.Sleep(100 * time.Millisecond)
	for _, r := range w.Word {
		syms := make([]xproto.Keysym, per)
		syms[0] = xproto.Keysym(r)
		xproto.ChangeKeyboardMapping(other.c, 1, key, byte(per), syms)
		other.c.Sync()
		time.Sleep(150 * time.Millisecond)
		s.tap('a')
		time.Sleep(60 * time.Millisecond)
	}
	s.tap(symSpace)
	if got := answerOf(answer, 1500*time.Millisecond); got != "(no answer)" {
		t.Fatalf("a key that another program made read as each letter of the word in turn answered %s", got)
	}
	s.tap(symEscape)
	if got := answerOf(answer, 3*time.Second); got != "no" {
		t.Errorf("Escape after the remapped keys answered %s, not no: the window no longer answers", got)
	}
}

// Another program that reads the word off the window and changes the keyboard map once, so that the keys the person is
// about to press for a terminal (git push) read as Tab, the word and space, gets nothing even after the second in which
// only No counts: every real change of the keyboard map draws a new word at once, which a map made for the old one does
// not fit. A change that leaves the map as it was keeps the word, and the person can still allow with the word the
// window shows after a change (here after the map was set back, which is a change too).
func TestAKeyboardMapMadeForTheWordOnTheWindowAllowsNothing(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60) // over the window's text: the focus follows the pointer
	setup := xproto.Setup(other.c)
	n := int(setup.MaxKeycode) - int(setup.MinKeycode) + 1
	read := func() *xproto.GetKeyboardMappingReply {
		m, err := xproto.GetKeyboardMapping(other.c, setup.MinKeycode, byte(n)).Reply()
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	// Each map is set with its own width (keysyms per key): the server keeps the first map a fresh server is given wider
	// than the one it had (Xvfb: 15 for 7), and a map read since then is set as it was read. Before, every map was set
	// with the width of the first one, so on a fresh server the map "set to what it read as" was another map, and the
	// window rightly drew a new word: the test failed whenever it was the first to change the map of its server.
	setMap := func(m *xproto.GetKeyboardMappingReply) {
		xproto.ChangeKeyboardMapping(other.c, byte(n), setup.MinKeycode, m.KeysymsPerKeycode, m.Keysyms)
		other.c.Sync()
	}
	// keysOf is a map as the window reads it: the keysyms of each key.
	keysOf := func(m *xproto.GetKeyboardMappingReply) map[xproto.Keycode][]uint32 {
		keys, per := map[xproto.Keycode][]uint32{}, int(m.KeysymsPerKeycode)
		for i := 0; i < n; i++ {
			for j := 0; j < per; j++ {
				keys[xproto.Keycode(int(setup.MinKeycode)+i)] = append(keys[xproto.Keycode(int(setup.MinKeycode)+i)], uint32(m.Keysyms[i*per+j]))
			}
		}
		return keys
	}
	km := read()
	t.Cleanup(func() { setMap(km) }) // the map as it was, for the tests after this one
	nextWord := func(old string, why string) string {
		select {
		case now := <-shown:
			if len(now.Word) != 5 || now.Word == old {
				t.Errorf("%s: the window shows the word %q, after %q", why, now.Word, old)
			}
			return now.Word
		case <-time.After(2 * time.Second):
			t.Errorf("%s: the window kept its word %q", why, old)
			return old
		}
	}
	time.Sleep(300 * time.Millisecond)
	// The map set to what it reads as now: the server says it changed, but it reads as before, and the word stays. (The
	// map the test found is set first: through XKB the server may store it a little otherwise, which is a change, and
	// the window then draws a new word.)
	setMap(km)
	cur := read()
	if !sameMap(keysOf(km), keysOf(cur)) {
		w.Word = nextWord(w.Word, "the server keeps the map it was given otherwise")
	}
	setMap(cur)
	select {
	case now := <-shown:
		t.Errorf("a keyboard map set to what it read as gave the window the word %q, after %q", now.Word, w.Word)
	case <-time.After(700 * time.Millisecond):
	}
	typed := []uint32{'g', 'i', 't', symSpace, 'p', 'u', 's'}
	reads := []uint32{symTab, uint32(w.Word[0]), uint32(w.Word[1]), uint32(w.Word[2]), uint32(w.Word[3]), uint32(w.Word[4]), symSpace}
	per := int(cur.KeysymsPerKeycode)
	attack := &xproto.GetKeyboardMappingReply{KeysymsPerKeycode: cur.KeysymsPerKeycode, Keysyms: append([]xproto.Keysym(nil), cur.Keysyms...)}
	for i, k := range typed {
		code := int(s.keys[k]) - int(setup.MinKeycode)
		for j := 0; j < per; j++ {
			attack.Keysyms[code*per+j] = 0
		}
		attack.Keysyms[code*per] = xproto.Keysym(reads[i])
	}
	setMap(attack)
	word := nextWord(w.Word, "another program changed the keyboard map")
	time.Sleep(1500 * time.Millisecond) // past the second in which only No counts
	for _, k := range typed {
		s.tap(k)
		time.Sleep(90 * time.Millisecond)
	}
	if got := answerOf(answer, 3*time.Second); got != "(no answer)" {
		t.Fatalf("the person's \"git push\" under a keyboard map another program made for the word %q answered %s", w.Word, got)
	}
	setMap(cur)
	word = nextWord(word, "the keyboard map was set back")
	time.Sleep(1300 * time.Millisecond)
	s.typeWord(word) // the focus is on Allow once already: the person's g read as Tab
	s.tap(symSpace)
	if got := answerOf(answer, 3*time.Second); got != "once" {
		t.Errorf("the word the window shows after the change, and space: %s, want once", got)
	}
}

// The word and space count only on the window as the client drew it: another program that paints Don't allow over
// Allow once gets nothing from the person's keys either.
func TestTheWordTypedOnAWindowAnotherProgramDrewOnAllowsNothing(t *testing.T) {
	d, shown := open(t)
	asPerson(d)
	s, other := newSender(t), newSender(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	w, answer := asked(t, d, shown, ctx)
	s.moveTo(w.Buttons[0].X-200, w.Buttons[0].Y-60)
	time.Sleep(1300 * time.Millisecond)
	s.tap(symTab)
	time.Sleep(100 * time.Millisecond)
	origin, _ := xproto.TranslateCoordinates(other.c, xproto.Window(w.Window), other.root, 0, 0).Reply()
	ox, oy := int(origin.DstX), int(origin.DstY)
	yes, no := w.Buttons[0], w.Buttons[2]
	pix, err := xproto.GetImage(other.c, xproto.ImageFormatZPixmap, xproto.Drawable(w.Window), int16(no.X-ox), int16(no.Y-oy), uint16(no.W), uint16(no.H), 0xffffffff).Reply()
	if err != nil {
		t.Fatal(err)
	}
	wdt := min(yes.W, no.W)
	var data []byte
	for y := 0; y < yes.H; y++ {
		data = append(data, pix.Data[y*no.W*4:y*no.W*4+wdt*4]...)
	}
	gc, _ := xproto.NewGcontextId(other.c)
	xproto.CreateGC(other.c, gc, xproto.Drawable(w.Window), 0, nil)
	s.typeWord(w.Word) // the window draws itself anew at each letter: the other program paints after the last one
	time.Sleep(100 * time.Millisecond)
	xproto.PutImage(other.c, xproto.ImageFormatZPixmap, xproto.Drawable(w.Window), gc, uint16(wdt), uint16(yes.H), int16(yes.X-ox), int16(yes.Y-oy), 0, 24, data)
	other.c.Sync()
	time.Sleep(100 * time.Millisecond)
	s.tap(symSpace)
	if got := answerOf(answer, 3*time.Second); got == "once" {
		t.Errorf("the word and space on a window another program drew on allowed once")
	}
}
