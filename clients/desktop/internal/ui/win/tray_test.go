// The tray icon on Windows as pure parts (DESIGN device-control §1.8, §6.3): its tooltip and notifications within
// what Shell_NotifyIconW keeps, its picture for each state, and its menu as TrackPopupMenu numbers it.
package win

import (
	"image/color"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"sleutel/client/internal/ui"
)

func units(s string) int { return len(utf16.Encode([]rune(s))) }

func TestTheTrayTooltipKeepsTheClientsLineWithinWhatWindowsShows(t *testing.T) {
	short := "Sleutel client: connected to sleutel.example.org. Nothing is happening."
	if got := TipOf(short); got != short {
		t.Errorf("a short line is kept whole: %q", got)
	}
	long := "Sleutel client: using the screen for the chat “" + strings.Repeat("A trip to the mountains 😀 ", 6) + "”. Press Ctrl+Alt+Shift+Esc to stop."
	got := TipOf(long)
	if units(got) > 127 || !strings.HasSuffix(got, "…") || !strings.HasPrefix(long, strings.TrimSuffix(got, "…")) {
		t.Errorf("a long line is cut at 127 UTF-16 units with … at its end: %d units, %q", units(got), got)
	}
	// A cut never splits a character that takes two UTF-16 units.
	for n := 120; n < 130; n++ {
		s := strings.Repeat("x", n) + "😀😀😀😀😀😀😀😀"
		got := TipOf(s)
		if units(got) > 127 || strings.ContainsRune(got, '\uFFFD') || !utf16Whole(got) {
			t.Errorf("%d: %q is not whole characters within 127 units", n, got)
		}
	}
	// A line from a chat's title shows its hard-to-see characters as marks, as the client's window does.
	if got := TipOf("Sleutel client: asking you about the chat “a\u202eb”."); !strings.Contains(got, "⟦U+202E⟧") {
		t.Errorf("the bidi control is not shown as a mark: %q", got)
	}
}

func utf16Whole(s string) bool {
	u := utf16.Encode([]rune(s))
	for i := 0; i < len(u); i++ {
		if utf16.IsSurrogate(rune(u[i])) {
			if i+1 >= len(u) || u[i] >= 0xdc00 {
				return false
			}
			i++
		}
	}
	return true
}

func TestANotificationOnWindowsHasTheClientsNameAndTheWholeTextItCanHold(t *testing.T) {
	title, body := BalloonOf("Sleutel ran “git status” for “Plan the trip” (allowed until Fri 18:00).")
	if title != "Sleutel client" || body != "Sleutel ran “git status” for “Plan the trip” (allowed until Fri 18:00)." {
		t.Errorf("%q / %q", title, body)
	}
	_, body = BalloonOf(strings.Repeat("Sleutel ran a long command. ", 20))
	if units(body) > 255 || !strings.HasSuffix(body, "…") {
		t.Errorf("a long notification is cut at 255 UTF-16 units: %d", units(body))
	}
}

func TestTheTrayIconShowsTheClientsStateInItsColour(t *testing.T) {
	want := map[ui.TrayState]color.RGBA{
		ui.TrayOff:    {0x8a, 0x8a, 0x8a, 0xff}, // grey: paused or not connected
		ui.TrayIdle:   {0x1f, 0x5f, 0xbf, 0xff}, // the client's own blue: connected, nothing happens
		ui.TrayAsking: {0xe0, 0x9a, 0x00, 0xff}, // amber: asking, or programs left running
		ui.TrayActing: {0xd0, 0x20, 0x20, 0xff}, // red, as the frame: Sleutel acts here
	}
	for _, size := range []int{16, 20, 24, 32, 48, 256} {
		for st, c := range want {
			img := IconPicture(st, size)
			if b := img.Bounds(); b.Dx() != size || b.Dy() != size {
				t.Fatalf("%d px: the picture is %v", size, b)
			}
			if a := img.RGBAAt(0, 0).A; a != 0 {
				t.Errorf("%d px, %v: the corner is not clear (alpha %d)", size, st, a)
			}
			// The ring of the key, at the left, is in the state's colour.
			if got := img.RGBAAt(size*3/32, size/2); got != c {
				t.Errorf("%d px, %v: %v, want %v", size, st, got, c)
			}
		}
	}
	if IconPicture(ui.TrayIdle, 32).RGBAAt(16, 16) == IconPicture(ui.TrayActing, 32).RGBAAt(16, 16) && IconPicture(ui.TrayIdle, 32).RGBAAt(6, 16) == IconPicture(ui.TrayActing, 32).RGBAAt(6, 16) {
		t.Error("two states draw the same icon")
	}
}

func TestTheTrayMenuIsNumberedForWindowsAndEachNumberDoesItsItem(t *testing.T) {
	var did []string
	on := func(s string) func() { return func() { did = append(did, s) } }
	items := []ui.MenuItem{
		{Label: "Stop and pause", On: on("stop")},
		{Label: "What Sleutel did", On: on("log")},
		{Label: "Terms…", On: on("terms")},
		{Label: "Unpair & remove…", On: on("remove")},
		{Label: "2 programs from Sleutel commands are still running", Children: []ui.MenuItem{{Label: "End them", On: on("end")}}},
		{Label: "Quit", On: on("quit")},
	}
	entries, acts := MenuOf(items)
	if len(entries) != 6 || entries[0].ID != 1 || entries[0].Label != "Stop and pause" {
		t.Fatalf("%+v", entries)
	}
	if entries[3].Label != "Unpair && remove…" {
		t.Errorf("an & in a label is shown, not read as Windows' mark of a key: %q", entries[3].Label)
	}
	sub := entries[4]
	if sub.ID != 0 || len(sub.Sub) != 1 || sub.Sub[0].Label != "End them" {
		t.Errorf("a submenu has no number of its own, its items do: %+v", sub)
	}
	seen := map[uint32]bool{}
	var walk func([]MenuEntry)
	walk = func(es []MenuEntry) {
		for _, e := range es {
			if e.ID != 0 {
				if seen[e.ID] {
					t.Errorf("number %d twice", e.ID)
				}
				seen[e.ID] = true
			}
			walk(e.Sub)
		}
	}
	walk(entries)
	for _, id := range []uint32{sub.Sub[0].ID, entries[5].ID, entries[0].ID} {
		if acts[id] == nil {
			t.Fatalf("number %d does nothing", id)
		}
		acts[id]()
	}
	if strings.Join(did, ",") != "end,quit,stop" {
		t.Errorf("did %v", did)
	}
	if acts[0] != nil || acts[999] != nil {
		t.Error("a number of no item does something (0 is TrackPopupMenu's: nothing chosen)")
	}
}

func TestOneClickOrOneEnterOnTheTrayIconOpensTheTermsPageOnce(t *testing.T) {
	// NOTIFYICON_VERSION_4 sends a left click as WM_LBUTTONUP and then NIN_SELECT, both to the icon's message.
	cases := []struct {
		name  string
		code  uint32
		wants TrayAction
	}{
		{"NIN_SELECT", 0x0400, TrayActivate},
		{"NIN_KEYSELECT", 0x0401, TrayActivate},
		{"WM_CONTEXTMENU", 0x007b, TrayMenu},
		{"WM_LBUTTONUP", 0x0202, TrayNothing},
		{"WM_LBUTTONDOWN", 0x0201, TrayNothing},
		{"WM_MOUSEMOVE", 0x0200, TrayNothing},
		{"WM_RBUTTONUP", 0x0205, TrayNothing},
	}
	for _, c := range cases {
		if got := TrayActionOf(c.code); got != c.wants {
			t.Errorf("%s: %v, want %v", c.name, got, c.wants)
		}
	}
	// A left click as Windows sends it, and Enter, which may come as NIN_KEYSELECT twice: one Terms page each.
	t0 := time.Unix(1000, 0)
	var a Activations
	opened := 0
	for i, code := range []uint32{0x0202, 0x0400} {
		if TrayActionOf(code) == TrayActivate && a.Take(t0.Add(time.Duration(i)*time.Millisecond)) {
			opened++
		}
	}
	if opened != 1 {
		t.Errorf("one click opened the Terms page %d times", opened)
	}
	if a.Take(t0.Add(100 * time.Millisecond)) {
		t.Error("a second NIN_KEYSELECT of the same Enter opened it again")
	}
	if !a.Take(t0.Add(2 * time.Second)) {
		t.Error("a click two seconds later opens it again")
	}
}
