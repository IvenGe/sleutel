// The menu-bar item of the Mac client as pure parts (DESIGN device-control §1.8, §6.4): its menu (the client's line,
// then the same items as the tray's on Linux and Windows, each tagged for NSMenuItem), its tooltip, its icon for each
// state (drawn here, so that no file and no other program makes it), its notifications, and what the Terms page says
// where macOS hides the item. menubar_darwin.go and notify_darwin.go show them.
package mac

import (
	"image"
	"image/color"
	"math"

	"sleutel/client/internal/app"
	"sleutel/client/internal/ui"
)

// HiddenText is the Terms page's line on a Mac, which can hide menu-bar items (§1.8).
const HiddenText = "If you do not see the Sleutel icon in the menu bar, macOS has hidden it: System Settings › Menu Bar."

// NoMenuBarText is the Terms page's line where macOS gave the client no menu-bar item.
const NoMenuBarText = "macOS did not show the Sleutel icon in the menu bar, so the client is only visible while it acts."

// A MenuEntry is one item of the menu-bar item's menu: its tag (from 1; 0 for the line, a separator and a submenu),
// its label, whether it is the client's line (shown, not chosen) or a separator, and its items.
type MenuEntry struct {
	Tag       int
	Label     string
	Line      bool
	Separator bool
	Sub       []MenuEntry
}

// MenuOf is the menu: the client's line at its top, as a Mac's menu-bar items show what they are, a separator, then
// the items tagged from 1, depth first, with what each tag does. A chat's title in the line is shown with every
// hard-to-see character as a mark.
func MenuOf(status string, items []ui.MenuItem) ([]MenuEntry, map[int]func()) {
	acts := map[int]func(){}
	next := 1
	var walk func([]ui.MenuItem) []MenuEntry
	walk = func(items []ui.MenuItem) []MenuEntry {
		var out []MenuEntry
		for _, it := range items {
			e := MenuEntry{Label: ui.Plain(it.Label)}
			if len(it.Children) > 0 {
				e.Sub = walk(it.Children)
			} else {
				e.Tag = next
				next++
				if it.On != nil {
					acts[e.Tag] = it.On
				}
			}
			out = append(out, e)
		}
		return out
	}
	out := []MenuEntry{{Label: ui.Plain(status), Line: true}, {Separator: true}}
	return append(out, walk(items)...), acts
}

// TipOf is the menu-bar item's tooltip: the client's line.
func TipOf(status string) string { return ui.Plain(status) }

// NoteOf is a notification as macOS shows it: the client's name as its title and the text, plain.
func NoteOf(text string) (title, body string) { return app.Name, ui.Plain(text) }

// The colours of the states that are not the usual one (§1.8): grey while paused or not connected, amber while asking
// or while programs are left running, red while acting. Idle, the icon is a template, which macOS draws in the menu
// bar's own colour, light or dark.
var stateColour = map[ui.TrayState]color.RGBA{
	ui.TrayOff:    {0x8a, 0x8a, 0x8a, 0xff},
	ui.TrayAsking: {0xe0, 0x9a, 0x00, 0xff},
	ui.TrayActing: {0xd0, 0x20, 0x20, 0xff},
}

// MenuBarPicture is the icon of a state, px × px (36 for the 18 points of a Retina menu bar): a key ("sleutel") lying
// flat, its ring at the left and its bit at the right, its edges smoothed by coverage; black with alpha for a template
// while idle, else in the state's colour.
func MenuBarPicture(st ui.TrayState, px int) (*image.RGBA, bool) {
	c, coloured := stateColour[st]
	if !coloured {
		c = color.RGBA{0, 0, 0, 0xff}
	}
	img := image.NewRGBA(image.Rect(0, 0, px, px))
	const n = 4 // samples a side
	for y := 0; y < px; y++ {
		for x := 0; x < px; x++ {
			in := 0
			for sy := 0; sy < n; sy++ {
				for sx := 0; sx < n; sx++ {
					if onKey((float64(x)+(float64(sx)+0.5)/n)/float64(px), (float64(y)+(float64(sy)+0.5)/n)/float64(px)) {
						in++
					}
				}
			}
			if in == 0 {
				continue
			}
			a := uint32(in * 255 / (n * n))
			img.SetRGBA(x, y, color.RGBA{uint8(uint32(c.R) * a / 255), uint8(uint32(c.G) * a / 255), uint8(uint32(c.B) * a / 255), uint8(a)})
		}
	}
	return img, !coloured
}

// onKey says whether a point of the unit square is on the key: a ring, a shaft and two teeth.
func onKey(x, y float64) bool {
	d := math.Hypot(x-0.29, y-0.5)
	switch {
	case d <= 0.22 && d >= 0.11:
		return true
	case x >= 0.48 && x <= 0.93 && y >= 0.44 && y <= 0.56:
		return true
	case x >= 0.70 && x <= 0.77 && y >= 0.56 && y <= 0.70, x >= 0.84 && x <= 0.93 && y >= 0.56 && y <= 0.75:
		return true
	}
	return false
}

// NotesOffText is the Terms page's line where macOS shows none of the client's notifications: the person did not allow
// them when macOS asked, or the client runs outside its app.
const NotesOffText = "macOS does not show the Sleutel client's notifications. To see them: System Settings › Notifications › Sleutel client."
