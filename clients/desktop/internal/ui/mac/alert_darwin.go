//go:build darwin

// The client's own windows on a Mac (DESIGN device-control §1.6, §1.9, §2.8, §6.1, §6.4): an NSAlert whose accessory
// view is a scrolling, non-editable plain NSTextView in Menlo (the question, the confirmation of a wider term, Resume,
// pairing, the first-run screen), with the notes in amber and the countdown under it. Its buttons' action is the
// client's own: a button acts only when NSApp.currentEvent, the event behind the action, is the person's own click on
// it (Gate), and the press of that click, which a local event monitor records for each of the client's windows as it
// comes, went down on that same button; so a press through the Accessibility interface (AXPress), a performClick:, an
// event another program posted, or a press elsewhere let go over the button does nothing. The window floats above other apps' windows, stays when another app is in front, is the
// client's own by its title, and every AppKit call is made on the main thread, where Main runs the event loop.
package mac

import (
	"context"
	"image"
	"os"
	"sync"
	"time"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/macos"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

var (
	selNew                     = objc.RegisterName("new")
	selSetMessageText          = objc.RegisterName("setMessageText:")
	selSetInformativeText      = objc.RegisterName("setInformativeText:")
	selAddButtonWithTitle      = objc.RegisterName("addButtonWithTitle:")
	selSetAccessoryView        = objc.RegisterName("setAccessoryView:")
	selLayout                  = objc.RegisterName("layout")
	selWindow                  = objc.RegisterName("window")
	selSetTag                  = objc.RegisterName("setTag:")
	selTag                     = objc.RegisterName("tag")
	selSetTarget               = objc.RegisterName("setTarget:")
	selSetAction               = objc.RegisterName("setAction:")
	selSetKeyEquivalent        = objc.RegisterName("setKeyEquivalent:")
	selSetHidesOnDeactivate    = objc.RegisterName("setHidesOnDeactivate:")
	selCenter                  = objc.RegisterName("center")
	selMakeKeyAndOrderFront    = objc.RegisterName("makeKeyAndOrderFront:")
	selActivateIgnoringOthers  = objc.RegisterName("activateIgnoringOtherApps:")
	selCurrentEvent            = objc.RegisterName("currentEvent")
	selType                    = objc.RegisterName("type")
	selTimestamp               = objc.RegisterName("timestamp")
	selCGEvent                 = objc.RegisterName("CGEvent")
	selLocationInWindow        = objc.RegisterName("locationInWindow")
	selCharacters              = objc.RegisterName("characters")
	selBounds                  = objc.RegisterName("bounds")
	selConvertRectToView       = objc.RegisterName("convertRect:toView:")
	selConvertRectToScreen     = objc.RegisterName("convertRectToScreen:")
	selProcessInfo             = objc.RegisterName("processInfo")
	selSystemUptime            = objc.RegisterName("systemUptime")
	selInitWithFrame           = objc.RegisterName("initWithFrame:")
	selSetFrame                = objc.RegisterName("setFrame:")
	selAddSubview              = objc.RegisterName("addSubview:")
	selSetHasVerticalScroller  = objc.RegisterName("setHasVerticalScroller:")
	selSetBorderType           = objc.RegisterName("setBorderType:")
	selContentSize             = objc.RegisterName("contentSize")
	selSetDocumentView         = objc.RegisterName("setDocumentView:")
	selSetMinSize              = objc.RegisterName("setMinSize:")
	selSetMaxSize              = objc.RegisterName("setMaxSize:")
	selSetVerticallyResizable  = objc.RegisterName("setVerticallyResizable:")
	selSetHorizontallyResizabl = objc.RegisterName("setHorizontallyResizable:")
	selSetAutoresizingMask     = objc.RegisterName("setAutoresizingMask:")
	selTextContainer           = objc.RegisterName("textContainer")
	selSetContainerSize        = objc.RegisterName("setContainerSize:")
	selSetWidthTracksTextView  = objc.RegisterName("setWidthTracksTextView:")
	selSetRichText             = objc.RegisterName("setRichText:")
	selSetImportsGraphics      = objc.RegisterName("setImportsGraphics:")
	selSetEditable             = objc.RegisterName("setEditable:")
	selSetSelectable           = objc.RegisterName("setSelectable:")
	selSetTextContainerInset   = objc.RegisterName("setTextContainerInset:")
	selSetString               = objc.RegisterName("setString:")
	selFontWithNameSize        = objc.RegisterName("fontWithName:size:")
	selUserFixedPitchFont      = objc.RegisterName("userFixedPitchFontOfSize:")
	selSystemFontSize          = objc.RegisterName("systemFontSize")
	selWrappingLabel           = objc.RegisterName("wrappingLabelWithString:")
	selSetPreferredMaxWidth    = objc.RegisterName("setPreferredMaxLayoutWidth:")
	selSetStringValue          = objc.RegisterName("setStringValue:")
	selSystemOrangeColor       = objc.RegisterName("systemOrangeColor")
	selSecondaryLabelColor     = objc.RegisterName("secondaryLabelColor")
	selScreens                 = objc.RegisterName("screens")
	selObjectAtIndex           = objc.RegisterName("objectAtIndex:")
	selCount                   = objc.RegisterName("count")
	selDefaultCenter           = objc.RegisterName("defaultCenter")
	selAddObserver             = objc.RegisterName("addObserver:selector:name:object:")
	selRemoveObserver          = objc.RegisterName("removeObserver:name:object:")
	selObject                  = objc.RegisterName("object")
	selButtons                 = objc.RegisterName("buttons")
	selPress                   = objc.RegisterName("sleutelPress:")
	selWindowChanged           = objc.RegisterName("sleutelWindowChanged:")
	selAddLocalMonitor         = objc.RegisterName("addLocalMonitorForEventsMatchingMask:handler:")
	selEventNumber             = objc.RegisterName("eventNumber")
)

const (
	nsModalPanelLevel     = 8
	nsBezelBorder         = 2
	nsViewWidthSizable    = 2
	nsJoinAllSpacesAndAux = 1<<0 | 1<<8 // canJoinAllSpaces | fullScreenAuxiliary
)

type nsPoint struct{ X, Y float64 }

// target is the one object of the client's own that its buttons, its menu-bar item and its windows' notifications
// send their actions to; the class is registered once a process.
var target = sync.OnceValues(func() (objc.ID, error) {
	if err := loadApp(); err != nil {
		return 0, err
	}
	cls, err := objc.RegisterClass("SleutelClientTarget", objc.GetClass("NSObject"), nil, nil, []objc.MethodDef{
		{Cmd: selPress, Fn: buttonPressed},
		{Cmd: selWindowChanged, Fn: windowChanged},
		{Cmd: selPick, Fn: picked},
		{Cmd: selMenuNeedsUpdate, Fn: menuNeedsUpdate},
	})
	if err != nil {
		return 0, err
	}
	return objc.ID(cls).Send(selNew), nil
})

// nsApp is NSApp.
func nsApp() objc.ID { return objc.ID(objc.GetClass("NSApplication")).Send(selSharedApplication) }

// uptime is the time in the base of NSEvent's timestamps: seconds since the Mac started.
func uptime() float64 {
	return objc.Send[float64](objc.ID(objc.GetClass("NSProcessInfo")).Send(selProcessInfo), selSystemUptime)
}

// mainScreen is the screen whose bottom left corner is AppKit's origin, in Quartz's points (the main display).
func mainScreen() image.Rectangle {
	all := objc.ID(objc.GetClass("NSScreen")).Send(selScreens)
	if all == 0 || objc.Send[uint](all, selCount) == 0 {
		return image.Rectangle{}
	}
	f := objc.Send[nsRect](all.Send(selObjectAtIndex, uint(0)), selFrame)
	return image.Rect(0, 0, int(f.W), int(f.H))
}

// A dialog is one window of the client's own while it shows.
type dialog struct {
	alert, win, footer objc.ID
	number             int
	al                 Alert
	mu                 sync.Mutex
	gate               Gate
	downs              []Down // the last presses of the left button this window received, the newest last
	result             chan int
}

// keptDowns is how many presses a window keeps: a click's release follows its press at once.
const keptDowns = 8

// watchDowns adds, once a process, the local event monitor that records every press of the left mouse button a window
// of the client's own receives (recordDown). It sees the press before NSButton's tracking takes the click over, which
// then consumes the release: the press is the part of a click the client hears for itself. On the main thread.
var watchDowns = sync.OnceFunc(func() {
	handler := objc.NewBlock(func(_ objc.Block, ev objc.ID) objc.ID {
		if ev != 0 {
			recordDown(ev)
		}
		return ev // every event goes on as it came
	})
	if m := objc.ID(objc.GetClass("NSEvent")).Send(selAddLocalMonitor, uint64(1)<<NSLeftMouseDown, handler); m != 0 {
		m.Send(selRetain) // kept for the life of the client
	}
})

// recordDown records a press of the left button that went to one of the client's windows: its eventNumber, time,
// source process and the button it went down on.
func recordDown(ev objc.ID) {
	d := dialogOf(objc.Send[int](ev, selWindowNumber))
	if d == nil {
		return
	}
	dn := Down{Seen: true, Number: objc.Send[int](ev, selEventNumber), Time: objc.Send[float64](ev, selTimestamp), SourcePID: -1, Button: -1}
	if cg := objc.Send[uintptr](ev, selCGEvent); cg != 0 && loadTap() == nil {
		dn.SourcePID = cgEventGetIntegerValueField(cg, cgEventSourceUnixProcess)
	}
	at := objc.Send[nsPoint](ev, selLocationInWindow)
	all := d.alert.Send(selButtons)
	for i := uint(0); all != 0 && i < objc.Send[uint](all, selCount); i++ {
		if b := all.Send(selObjectAtIndex, i); inButton(b, at) {
			dn.Button = objc.Send[int](b, selTag)
		}
	}
	d.mu.Lock()
	d.downs = append(d.downs, dn)
	if len(d.downs) > keptDowns {
		d.downs = d.downs[len(d.downs)-keptDowns:]
	}
	d.mu.Unlock()
}

// downOf is the press this window recorded with an eventNumber, none where it recorded none; d.mu held.
func (d *dialog) downOf(number int) Down {
	for i := len(d.downs) - 1; i >= 0; i-- {
		if d.downs[i].Number == number {
			return d.downs[i]
		}
	}
	return Down{}
}

// inButton says whether a place in a window's coordinates is on a button.
func inButton(button objc.ID, at nsPoint) bool {
	r := objc.Send[nsRect](button, selConvertRectToView, objc.Send[nsRect](button, selBounds), objc.ID(0))
	return at.X >= r.X && at.X < r.X+r.W && at.Y >= r.Y && at.Y < r.Y+r.H
}

var (
	dialogsMu sync.Mutex
	dialogs   = map[int]*dialog{}
)

func dialogOf(n int) *dialog {
	dialogsMu.Lock()
	defer dialogsMu.Unlock()
	return dialogs[n]
}

// buttonPressed is the action of every button of the client's windows: the button acts only on the person's own click.
func buttonPressed(_ objc.ID, _ objc.SEL, sender objc.ID) {
	if sender == 0 {
		return
	}
	d := dialogOf(objc.Send[int](sender.Send(selWindow), selWindowNumber))
	if d == nil {
		return
	}
	button := objc.Send[int](sender, selTag)
	p := currentPress(sender)
	covered := p.Type == NSLeftMouseUp && d.coveredAt(sender)
	d.mu.Lock()
	if p.Type == NSLeftMouseUp {
		p.Down = d.downOf(p.Number)
	}
	ok := d.gate.Decide(button, 0, p, uptime(), covered)
	d.mu.Unlock()
	if ok {
		select {
		case d.result <- button:
		default:
		}
	}
}

// currentPress reads NSApp.currentEvent as a Press: an event without a CGEvent behind it (AppKit's own) has no source
// process to tell, and counts as a program's.
func currentPress(button objc.ID) Press {
	ev := nsApp().Send(selCurrentEvent)
	if ev == 0 {
		return Press{None: true}
	}
	p := Press{Type: int(objc.Send[uint](ev, selType)), Window: objc.Send[int](ev, selWindowNumber), Time: objc.Send[float64](ev, selTimestamp), SourcePID: -1}
	if cg := objc.Send[uintptr](ev, selCGEvent); cg != 0 && loadTap() == nil {
		p.SourcePID = cgEventGetIntegerValueField(cg, cgEventSourceUnixProcess)
	}
	switch p.Type {
	case NSLeftMouseDown, NSLeftMouseUp:
		p.InButton = inButton(button, objc.Send[nsPoint](ev, selLocationInWindow))
		p.Number = objc.Send[int](ev, selEventNumber) // a mouse event's own; other kinds have none to ask for
	case NSKeyDown:
		p.Key = macos.GoString(macos.Ref(ev.Send(selCharacters)))
	}
	return p
}

// coveredAt says whether another program's window lies over a button now; where that cannot be read, it does.
func (d *dialog) coveredAt(button objc.ID) bool {
	r := objc.Send[nsRect](button, selConvertRectToView, objc.Send[nsRect](button, selBounds), objc.ID(0))
	s := objc.Send[nsRect](d.win, selConvertRectToScreen, r)
	main := mainScreen()
	if main.Empty() {
		return true
	}
	cov, err := screen.MacCovered(os.Getpid(), uint32(d.number), Quartz([4]float64{s.X, s.Y, s.W, s.H}, main))
	return err != nil || cov
}

// windowChanged is told when a window of the client's comes to the front, moves or is uncovered: its buttons wait a
// second again, so that a click meant for what was there cannot land on them.
func windowChanged(_ objc.ID, _ objc.SEL, note objc.ID) {
	if note == 0 {
		return
	}
	n := objc.Send[int](note.Send(selObject), selWindowNumber)
	if d := dialogOf(n); d != nil {
		d.mu.Lock()
		d.gate.Show(n, uptime())
		d.mu.Unlock()
	}
}

// The notifications after which a window's buttons wait a second again.
var changedNotes = []string{"NSWindowDidBecomeKeyNotification", "NSWindowDidMoveNotification", "NSWindowDidChangeOcclusionStateNotification"}

// Asker shows the client's own windows on this Mac, one at a time. OnShown, where set, is handed each window once it
// is up (the test hook and the tests).
type Asker struct {
	mu      sync.Mutex
	OnShown func(Shown)
}

// Shown is a window of the client's own as it shows: its title and number, its buttons in NSAlert's order, and where
// each stands in Quartz's points.
type Shown struct {
	Title   string
	Number  int
	Labels  []string
	Buttons []objc.ID
	Rects   []image.Rectangle
}

// NewAsker gives the asker of this Mac's windows; it asks only while the main thread runs the event loop.
func NewAsker() *Asker { return &Asker{} }

// Ask shows a question and gives the person's answer; No when ctx ends first, when its time is up, or where no window
// can be shown.
func (a *Asker) Ask(ctx context.Context, q ui.Question) terms.Answer {
	al := QuestionAlert(q)
	return AnswerOf(len(q.Buttons), al.Choice(a.show(ctx, al, q.Timeout)))
}

// Confirm shows a yes-or-no window; Yes counts only from the person's own click.
func (a *Asker) Confirm(ctx context.Context, c ui.Confirmation) bool {
	al := ConfirmAlert(c)
	return al.Choice(a.show(ctx, al, 0)) == 0
}

// show runs one window until one of its buttons is chosen (its place in NSAlert's order), or ctx or its time ends
// (-1).
func (a *Asker) show(ctx context.Context, al Alert, timeout time.Duration) int {
	if !Running() {
		return -1
	}
	t, err := target()
	if err != nil {
		return -1
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	var end time.Time
	if timeout > 0 {
		end = time.Now().Add(timeout)
	}
	left := func() int {
		if end.IsZero() {
			return -1
		}
		return max(0, int(time.Until(end).Round(time.Second)/time.Second))
	}
	var d *dialog
	var shown Shown
	Sync(func() {
		if d = build(al, t, left()); d != nil {
			shown = d.shown()
		}
	})
	if d == nil {
		return -1
	}
	if a.OnShown != nil {
		go a.OnShown(shown)
	}
	defer Sync(func() { d.close(t) })
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var deadline <-chan time.Time
	if !end.IsZero() {
		tm := time.NewTimer(time.Until(end))
		defer tm.Stop()
		deadline = tm.C
	}
	for {
		select {
		case i := <-d.result:
			return i
		case <-ctx.Done():
			return -1
		case <-deadline:
			return -1
		case <-tick.C:
			if !end.IsZero() {
				text := al.FooterText(left())
				OnMain(func() { d.footer.Send(selSetStringValue, nsString(text)) })
			}
		}
	}
}

// monoSize is the text size of the box: the system's own (13 points unless the person changed it).
func monoSize() float64 {
	if s := objc.Send[float64](objc.ID(objc.GetClass("NSFont")), selSystemFontSize); s > 0 {
		return s
	}
	return 13
}

// label is a wrapping label of a width, in a colour (0: the label's own).
func label(text string, width float64, colour objc.ID) (objc.ID, float64) {
	l := objc.ID(objc.GetClass("NSTextField")).Send(selWrappingLabel, nsString(text))
	l.Send(selSetPreferredMaxWidth, width)
	l.Send(selSetSelectable, false)
	if colour != 0 {
		l.Send(selSetTextColor, colour)
	}
	return l, objc.Send[nsSize](l, selFittingSize).H
}

// build makes and shows the window of an alert; on the main thread.
func build(al Alert, t objc.ID, left int) *dialog {
	watchDowns()
	alert := objc.ID(objc.GetClass("NSAlert")).Send(selNew)
	if alert == 0 {
		return nil
	}
	alert.Send(selSetMessageText, nsString(al.Message))
	alert.Send(selSetInformativeText, nsString(""))
	for i, b := range al.Buttons {
		btn := alert.Send(selAddButtonWithTitle, nsString(b))
		btn.Send(selSetTag, i)
		btn.Send(selSetTarget, t)
		btn.Send(selSetAction, selPress)
		if i > 0 { // only the first, the No, takes Return
			btn.Send(selSetKeyEquivalent, nsString(""))
		}
	}
	size := monoSize()
	visible := objc.Send[nsRect](objc.ID(objc.GetClass("NSScreen")).Send(selMainScreen), selVisibleFrame)
	lay := LayoutFor(al.Text, CellOf(size), Size{visible.W, visible.H})
	w := lay.Box.W
	footer, fh := label(al.FooterText(left), w, objc.ID(objc.GetClass("NSColor")).Send(selSecondaryLabelColor))
	var notes objc.ID
	var nh float64
	if len(al.Notes) > 0 {
		notes, nh = label(al.NotesText(), w, objc.ID(objc.GetClass("NSColor")).Send(selSystemOrangeColor))
	}
	gap := 8.0
	total := lay.Box.H + gap + fh
	if notes != 0 {
		total += nh + gap
	}
	box := objc.ID(objc.GetClass("NSView")).Send(selAlloc).Send(selInitWithFrame, nsRect{0, 0, w, total})
	footer.Send(selSetFrame, nsRect{0, 0, w, fh})
	box.Send(selAddSubview, footer)
	y := fh + gap
	if notes != 0 {
		notes.Send(selSetFrame, nsRect{0, y, w, nh})
		box.Send(selAddSubview, notes)
		y += nh + gap
	}
	sv := objc.ID(objc.GetClass("NSScrollView")).Send(selAlloc).Send(selInitWithFrame, nsRect{0, y, w, lay.Box.H})
	sv.Send(selSetHasVerticalScroller, true)
	sv.Send(selSetBorderType, uint(nsBezelBorder))
	content := objc.Send[nsSize](sv, selContentSize)
	tv := objc.ID(objc.GetClass("NSTextView")).Send(selAlloc).Send(selInitWithFrame, nsRect{0, 0, content.W, content.H})
	tv.Send(selSetMinSize, nsSize{0, content.H})
	tv.Send(selSetMaxSize, nsSize{1e7, 1e7})
	tv.Send(selSetVerticallyResizable, true)
	tv.Send(selSetHorizontallyResizabl, false)
	tv.Send(selSetAutoresizingMask, uint(nsViewWidthSizable))
	tc := tv.Send(selTextContainer)
	tc.Send(selSetContainerSize, nsSize{content.W, 1e7})
	tc.Send(selSetWidthTracksTextView, true)
	tv.Send(selSetRichText, false) // plain text: <b>, &amp; and the like show as typed
	tv.Send(selSetImportsGraphics, false)
	tv.Send(selSetEditable, false)
	tv.Send(selSetSelectable, true)
	font := objc.ID(objc.GetClass("NSFont")).Send(selFontWithNameSize, nsString("Menlo"), size)
	if font == 0 {
		font = objc.ID(objc.GetClass("NSFont")).Send(selUserFixedPitchFont, size)
	}
	tv.Send(selSetFont, font)
	tv.Send(selSetTextContainerInset, nsSize{0, 4})
	tv.Send(selSetString, nsString(al.Text))
	sv.Send(selSetDocumentView, tv)
	box.Send(selAddSubview, sv)
	tv.Send(selRelease)
	sv.Send(selRelease)
	alert.Send(selSetAccessoryView, box)
	box.Send(selRelease)
	alert.Send(selLayout)
	win := alert.Send(selWindow)
	win.Send(selSetTitle, nsString(al.Title))
	win.Send(selSetHidesOnDeactivate, false) // a panel hides while another app is in front; a question stays
	win.Send(selSetLevel, nsModalPanelLevel)
	win.Send(selSetCollectionBehavior, uint(nsJoinAllSpacesAndAux))
	win.Send(selCenter)
	nsApp().Send(selActivateIgnoringOthers, true)
	win.Send(selMakeKeyAndOrderFront, objc.ID(0))
	win.Send(selOrderFrontRegardless)
	n := objc.Send[int](win, selWindowNumber)
	d := &dialog{alert: alert, win: win, footer: footer, number: n, al: al, result: make(chan int, 1)}
	d.gate.Show(n, uptime())
	dialogsMu.Lock()
	dialogs[n] = d
	dialogsMu.Unlock()
	if kit, err := macos.Framework(appKitPath); err == nil {
		nc := objc.ID(objc.GetClass("NSNotificationCenter")).Send(selDefaultCenter)
		for _, name := range changedNotes {
			if s, err := macos.Constant(kit, name); err == nil {
				nc.Send(selAddObserver, t, selWindowChanged, objc.ID(s), win)
			}
		}
	}
	return d
}

// shown is the window as it shows now; on the main thread.
func (d *dialog) shown() Shown {
	s := Shown{Title: d.al.Title, Number: d.number, Labels: d.al.Buttons}
	all := d.alert.Send(selButtons)
	main := mainScreen()
	for i := uint(0); all != 0 && i < objc.Send[uint](all, selCount); i++ {
		b := all.Send(selObjectAtIndex, i)
		r := objc.Send[nsRect](b, selConvertRectToView, objc.Send[nsRect](b, selBounds), objc.ID(0))
		g := objc.Send[nsRect](d.win, selConvertRectToScreen, r)
		s.Buttons = append(s.Buttons, b)
		s.Rects = append(s.Rects, Quartz([4]float64{g.X, g.Y, g.W, g.H}, main))
	}
	return s
}

// close takes the window away and lets go of it; on the main thread.
func (d *dialog) close(t objc.ID) {
	objc.ID(objc.GetClass("NSNotificationCenter")).Send(selDefaultCenter).Send(selRemoveObserver, t, objc.ID(0), d.win)
	dialogsMu.Lock()
	delete(dialogs, d.number)
	dialogsMu.Unlock()
	d.win.Send(selOrderOut, objc.ID(0))
	d.alert.Send(selRelease)
}
