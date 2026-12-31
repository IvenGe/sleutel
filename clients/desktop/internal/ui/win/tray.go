// The tray icon on Windows as pure parts (DESIGN device-control §1.8, §6.3), tested on every system: the tooltip and the
// notifications within what Shell_NotifyIconW keeps, the picture of the icon for each state (drawn here, so that no
// file and no other program makes it), and the menu as TrackPopupMenu numbers it. tray_windows.go shows them.
package win

import (
	"image"
	"image/color"
	"math"
	"strings"
	"time"
	"unicode/utf16"

	"sleutel/client/internal/app"
	"sleutel/client/internal/ui"
)

// cut16 keeps s within n UTF-16 units, cutting at a whole character with … at its end.
func cut16(s string, n int) string {
	if len(utf16.Encode([]rune(s))) <= n {
		return s
	}
	var b strings.Builder
	used := 0
	for _, r := range s {
		u := 1
		if r >= 0x10000 {
			u = 2
		}
		if used+u > n-1 {
			break
		}
		b.WriteRune(r)
		used += u
	}
	return b.String() + "…"
}

// TipOf is the tooltip of the tray icon: the client's line, every hard-to-see character as a mark (a chat's title may
// hold any), within the 127 UTF-16 units NOTIFYICONDATA's szTip keeps.
func TipOf(status string) string { return cut16(ui.Plain(status), 127) }

// BalloonOf is a notification as Shell_NotifyIconW shows it: the client's name as its title, the text within the 255
// units of szInfo.
func BalloonOf(text string) (title, body string) { return app.Name, cut16(ui.Plain(text), 255) }

// The colours of the icon's states: grey, the client's own blue (the windows' focus colour), amber, and the frame's red.
var stateColour = map[ui.TrayState]color.RGBA{
	ui.TrayOff:    {0x8a, 0x8a, 0x8a, 0xff},
	ui.TrayIdle:   {0x1f, 0x5f, 0xbf, 0xff},
	ui.TrayAsking: {0xe0, 0x9a, 0x00, 0xff},
	ui.TrayActing: {0xd0, 0x20, 0x20, 0xff},
}

// IconPicture draws the icon of a state, size × size: a key ("sleutel") lying flat, its ring at the left and its bit at
// the right, in the state's colour on a clear ground. The edges are smoothed by coverage, so it reads at 16 px too.
func IconPicture(st ui.TrayState, size int) *image.RGBA {
	c, ok := stateColour[st]
	if !ok {
		c = stateColour[ui.TrayIdle]
	}
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	s := float64(size) / 16 // the shape is laid out on a grid of 16
	cx, cy := 5.0*s, 8.0*s
	outer, inner := 4.5*s, 2.0*s
	inShape := func(x, y float64) bool {
		d := math.Hypot(x-cx, y-cy)
		if d <= outer && d >= inner {
			return true // the ring
		}
		if x >= cx+outer-0.5*s && x <= 15.0*s && y >= 7.0*s && y <= 9.0*s {
			return true // the shaft
		}
		if (x >= 11.0*s && x <= 12.5*s || x >= 13.5*s && x <= 15.0*s) && y >= 9.0*s && y <= 12.0*s {
			return true // the bit's two teeth
		}
		return false
	}
	const n = 4 // 4 × 4 samples a pixel
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			hit := 0
			for j := 0; j < n; j++ {
				for i := 0; i < n; i++ {
					if inShape(float64(x)+(float64(i)+0.5)/n, float64(y)+(float64(j)+0.5)/n) {
						hit++
					}
				}
			}
			if hit == 0 {
				continue
			}
			a := uint32(hit) * 255 / (n * n)
			// Premultiplied, as image.RGBA and Windows' 32-bit icons both are.
			img.SetRGBA(x, y, color.RGBA{uint8(uint32(c.R) * a / 255), uint8(uint32(c.G) * a / 255), uint8(uint32(c.B) * a / 255), uint8(a)})
		}
	}
	return img
}

// A MenuEntry is one item of the tray's menu as Windows makes it: its number (0 for a submenu, which has none), its
// label with & doubled (Windows reads a single & as the mark of a key), and its items.
type MenuEntry struct {
	ID    uint32
	Label string
	Sub   []MenuEntry
}

// MenuOf numbers the menu's items from 1, depth first, and gives what each number does. TrackPopupMenu gives 0 when
// nothing was chosen, which does nothing.
func MenuOf(items []ui.MenuItem) ([]MenuEntry, map[uint32]func()) {
	acts := map[uint32]func(){}
	next := uint32(1)
	var walk func([]ui.MenuItem) []MenuEntry
	walk = func(items []ui.MenuItem) []MenuEntry {
		var out []MenuEntry
		for _, it := range items {
			e := MenuEntry{Label: strings.ReplaceAll(it.Label, "&", "&&")}
			if len(it.Children) > 0 {
				e.Sub = walk(it.Children)
			} else {
				e.ID = next
				next++
				if it.On != nil {
					acts[e.ID] = it.On
				}
			}
			out = append(out, e)
		}
		return out
	}
	return walk(items), acts
}

// A TrayAction is what one notification of the tray icon does.
type TrayAction int

const (
	TrayNothing  TrayAction = iota
	TrayActivate            // the Terms page opens
	TrayMenu                // the menu shows
)

func (a TrayAction) String() string { return [...]string{"nothing", "activate", "menu"}[a] }

// TrayActionOf is what a notification of the icon does (NOTIFYICON_VERSION_4: its code in the low word of lParam). A
// left click comes as WM_LBUTTONUP and then NIN_SELECT, Enter as NIN_KEYSELECT: only NIN_SELECT and NIN_KEYSELECT
// open the Terms page, so that one click opens it once; a right click, or the menu key, is WM_CONTEXTMENU.
func TrayActionOf(code uint32) TrayAction {
	switch code {
	case 0x0400, 0x0401: // NIN_SELECT, NIN_KEYSELECT
		return TrayActivate
	case 0x007b: // WM_CONTEXTMENU
		return TrayMenu
	}
	return TrayNothing
}

// Activations lets one opening of the Terms page through for each press: Windows may send NIN_KEYSELECT twice for
// one Enter, and each opening makes a one-use address and a browser tab.
type Activations struct{ last time.Time }

// ActivationGap is how long after one opening another is taken for the same press.
const ActivationGap = 500 * time.Millisecond

// Take says whether an activation at now opens the Terms page.
func (a *Activations) Take(now time.Time) bool {
	if !a.last.IsZero() && now.Sub(a.last) >= 0 && now.Sub(a.last) < ActivationGap {
		return false
	}
	a.last = now
	return true
}
