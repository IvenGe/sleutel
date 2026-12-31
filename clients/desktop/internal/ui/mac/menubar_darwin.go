//go:build darwin

// The menu-bar item of the Mac client (DESIGN device-control §1.8, §6.4): an NSStatusItem whose icon shows the client's
// state and whose tooltip is its line, with a menu made anew each time it opens (menuNeedsUpdate:) from the client's
// one list of items, the line at its top. A menu can be clicked by any program, so its items only narrow or open the
// client's own window first (Resume…, Unpair…), as on Linux and Windows; each item runs on a goroutine of its own, so
// that an item that asks (Resume…) does not hold the main thread its window needs.
package mac

import (
	"bytes"
	"errors"
	"image/png"
	"sync"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/macos"
	"sleutel/client/internal/ui"
)

var (
	selSystemStatusBar      = objc.RegisterName("systemStatusBar")
	selStatusItemWithLength = objc.RegisterName("statusItemWithLength:")
	selRetain               = objc.RegisterName("retain")
	selButton               = objc.RegisterName("button")
	selSetImage             = objc.RegisterName("setImage:")
	selSetToolTip           = objc.RegisterName("setToolTip:")
	selToolTip              = objc.RegisterName("toolTip")
	selInitWithTitle        = objc.RegisterName("initWithTitle:")
	selSetAutoenablesItems  = objc.RegisterName("setAutoenablesItems:")
	selSetDelegate          = objc.RegisterName("setDelegate:")
	selSetMenu              = objc.RegisterName("setMenu:")
	selRemoveAllItems       = objc.RegisterName("removeAllItems")
	selInitItem             = objc.RegisterName("initWithTitle:action:keyEquivalent:")
	selSetEnabled           = objc.RegisterName("setEnabled:")
	selAddItem              = objc.RegisterName("addItem:")
	selSeparatorItem        = objc.RegisterName("separatorItem")
	selSetSubmenu           = objc.RegisterName("setSubmenu:")
	selInitWithData         = objc.RegisterName("initWithData:")
	selSetSize              = objc.RegisterName("setSize:")
	selSetTemplate          = objc.RegisterName("setTemplate:")
	selPick                 = objc.RegisterName("sleutelPick:")
	selMenuNeedsUpdate      = objc.RegisterName("menuNeedsUpdate:")
)

// iconPoints is the icon's size in the menu bar; it is drawn at twice that for Retina displays.
const iconPoints = 18

// A MenuBar is the client's item in the menu bar.
type MenuBar struct {
	item, menu objc.ID
	items      func() []ui.MenuItem
	mu         sync.Mutex
	line       string
	acts       map[int]func()
	icons      map[ui.TrayState]objc.ID
}

// theBar is the one item; its menu's delegate (the client's target) finds it here.
var (
	barMu  sync.Mutex
	theBar *MenuBar
)

// StartMenuBar shows the item; items gives the menu as it is now. Without the main thread's event loop there is none.
func StartMenuBar(items func() []ui.MenuItem, _ func()) (*MenuBar, error) {
	if !Running() {
		return nil, errNoMainThread
	}
	t, err := target()
	if err != nil {
		return nil, err
	}
	b := &MenuBar{items: items, icons: map[ui.TrayState]objc.ID{}}
	Sync(func() {
		item := objc.ID(objc.GetClass("NSStatusBar")).Send(selSystemStatusBar).Send(selStatusItemWithLength, -1.0)
		if item == 0 {
			return
		}
		b.item = item.Send(selRetain) // the status bar does not keep it
		menu := objc.ID(objc.GetClass("NSMenu")).Send(selAlloc).Send(selInitWithTitle, nsString("Sleutel client"))
		menu.Send(selSetAutoenablesItems, false)
		menu.Send(selSetDelegate, t)
		b.item.Send(selSetMenu, menu)
		b.menu = menu
		b.setIcon(ui.TrayIdle)
	})
	if b.item == 0 {
		return nil, errors.New(NoMenuBarText)
	}
	barMu.Lock()
	theBar = b
	barMu.Unlock()
	return b, nil
}

// icon is the NSImage of a state, made once.
func (b *MenuBar) icon(st ui.TrayState) objc.ID {
	if img, ok := b.icons[st]; ok {
		return img
	}
	pic, template := MenuBarPicture(st, 2*iconPoints)
	var buf bytes.Buffer
	if png.Encode(&buf, pic) != nil {
		return 0
	}
	data := macos.Data(buf.Bytes()) // a CFData, which is an NSData
	img := objc.ID(objc.GetClass("NSImage")).Send(selAlloc).Send(selInitWithData, objc.ID(data))
	macos.Release(data)
	if img != 0 {
		img.Send(selSetSize, nsSize{iconPoints, iconPoints})
		img.Send(selSetTemplate, template)
	}
	b.icons[st] = img
	return img
}

// setIcon shows a state's icon; on the main thread.
func (b *MenuBar) setIcon(st ui.TrayState) {
	if btn := b.item.Send(selButton); btn != 0 {
		btn.Send(selSetImage, b.icon(st))
	}
}

// SetStatus shows the client's line as the tooltip and at the top of the menu, and its state in the icon.
func (b *MenuBar) SetStatus(text string, st ui.TrayState) {
	b.mu.Lock()
	b.line = text
	b.mu.Unlock()
	OnMain(func() {
		b.setIcon(st)
		if btn := b.item.Send(selButton); btn != 0 {
			btn.Send(selSetToolTip, nsString(TipOf(text)))
		}
	})
}

// Tip is the tooltip the item shows now, as AppKit has it (the tests).
func (b *MenuBar) Tip() string {
	var tip string
	Sync(func() {
		if btn := b.item.Send(selButton); btn != 0 {
			tip = macos.GoString(macos.Ref(btn.Send(selToolTip)))
		}
	})
	return tip
}

// fill makes the menu anew from the client's items; on the main thread, as macOS opens it.
func (b *MenuBar) fill(t objc.ID) {
	b.mu.Lock()
	line := b.line
	b.mu.Unlock()
	entries, acts := MenuOf(line, b.items())
	b.mu.Lock()
	b.acts = acts
	b.mu.Unlock()
	b.menu.Send(selRemoveAllItems)
	addEntries(b.menu, entries, t)
}

func addEntries(menu objc.ID, entries []MenuEntry, t objc.ID) {
	for _, e := range entries {
		if e.Separator {
			menu.Send(selAddItem, objc.ID(objc.GetClass("NSMenuItem")).Send(selSeparatorItem))
			continue
		}
		it := objc.ID(objc.GetClass("NSMenuItem")).Send(selAlloc).Send(selInitItem, nsString(e.Label), objc.SEL(0), nsString(""))
		switch {
		case e.Line:
			it.Send(selSetEnabled, false)
		case len(e.Sub) > 0:
			sub := objc.ID(objc.GetClass("NSMenu")).Send(selAlloc).Send(selInitWithTitle, nsString(e.Label))
			sub.Send(selSetAutoenablesItems, false)
			addEntries(sub, e.Sub, t)
			it.Send(selSetSubmenu, sub)
			sub.Send(selRelease)
		default:
			it.Send(selSetTarget, t)
			it.Send(selSetAction, selPick)
			it.Send(selSetTag, e.Tag)
		}
		menu.Send(selAddItem, it)
		it.Send(selRelease)
	}
}

// menuNeedsUpdate is the menu's delegate: macOS asks it as the menu opens.
func menuNeedsUpdate(self objc.ID, _ objc.SEL, _ objc.ID) {
	barMu.Lock()
	b := theBar
	barMu.Unlock()
	if b != nil {
		b.fill(self)
	}
}

// picked is the action of every item: what its tag does, on a goroutine of its own.
func picked(_ objc.ID, _ objc.SEL, sender objc.ID) {
	barMu.Lock()
	b := theBar
	barMu.Unlock()
	if b == nil || sender == 0 {
		return
	}
	tag := objc.Send[int](sender, selTag)
	b.mu.Lock()
	fn := b.acts[tag]
	b.mu.Unlock()
	if fn != nil {
		go fn()
	}
}
