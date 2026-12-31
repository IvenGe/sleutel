// The tests of the Mac client's menu-bar item as pure parts: its menu, its icon for each state, its notifications and
// what the Terms page says where macOS hides the item or its notifications.
package mac

import (
	"image/color"
	"testing"

	"sleutel/client/internal/ui"
)

func TestTheMenuBarMenuOfAMacShowsTheClientsLineThenItsItems(t *testing.T) {
	var did []string
	items := []ui.MenuItem{
		{Label: "Resume…", On: func() { did = append(did, "resume") }},
		{Label: "What Sleutel did", On: func() { did = append(did, "log") }},
		{Label: "Terms…", On: func() { did = append(did, "terms") }},
		{Label: "Quit", On: func() { did = append(did, "quit") }},
		{Label: "2 programs from Sleutel commands are still running", Children: []ui.MenuItem{{Label: "End them", On: func() { did = append(did, "end") }}}},
	}
	es, acts := MenuOf("Sleutel client: paused. Nothing will happen until you resume.", items)
	if len(es) != 7 || es[0].Label != "Sleutel client: paused. Nothing will happen until you resume." || es[0].Tag != 0 || !es[0].Line {
		t.Fatalf("the menu starts with %+v", es)
	}
	if !es[1].Separator {
		t.Errorf("no line between the client's line and its items: %+v", es[1])
	}
	for i, want := range []string{"Resume…", "What Sleutel did", "Terms…", "Quit"} {
		if es[i+2].Label != want || es[i+2].Tag != i+1 {
			t.Errorf("item %d is %+v, want %q tagged %d", i, es[i+2], want, i+1)
		}
	}
	sub := es[6]
	if sub.Tag != 0 || len(sub.Sub) != 1 || sub.Sub[0].Label != "End them" || sub.Sub[0].Tag != 5 {
		t.Errorf("the submenu %+v", sub)
	}
	for tag := 1; tag <= 5; tag++ {
		acts[tag]()
	}
	if len(did) != 5 || did[0] != "resume" || did[4] != "end" {
		t.Errorf("the tags do %q", did)
	}
	if _, ok := acts[0]; ok {
		t.Error("the client's line does something")
	}
	es, _ = MenuOf("Sleutel client: asking you about the chat “\u202eevil”.", nil)
	if es[0].Label != "Sleutel client: asking you about the chat “⟦U+202E⟧evil”." {
		t.Errorf("a chat's title in the line: %q", es[0].Label)
	}
}

func TestTheMenuBarIconShowsTheStateAsAMacDrawsItsMenuBar(t *testing.T) {
	img, template := MenuBarPicture(ui.TrayIdle, 36)
	if !template || img.Bounds().Dx() != 36 || img.Bounds().Dy() != 36 {
		t.Fatalf("idle: template %v, %v", template, img.Bounds())
	}
	inked := 0
	for i := 0; i < len(img.Pix); i += 4 {
		if img.Pix[i+3] > 0 {
			inked++
			if img.Pix[i] != 0 || img.Pix[i+1] != 0 || img.Pix[i+2] != 0 {
				t.Fatalf("an idle icon is black with alpha, as macOS tints a template: %v", img.Pix[i:i+4])
			}
		}
	}
	if inked < 36*36/10 || inked > 36*36*2/3 {
		t.Errorf("the key covers %d of %d pixels", inked, 36*36)
	}
	for st, want := range map[ui.TrayState]color.RGBA{ui.TrayOff: {0x8a, 0x8a, 0x8a, 0xff}, ui.TrayAsking: {0xe0, 0x9a, 0x00, 0xff}, ui.TrayActing: {0xd0, 0x20, 0x20, 0xff}} {
		img, template := MenuBarPicture(st, 36)
		if template {
			t.Errorf("state %v is a template: macOS would draw it in the menu bar's colour", st)
		}
		if got := solid(img); got != want {
			t.Errorf("state %v is drawn in %v, want %v", st, got, want)
		}
	}
}

// solid is the colour of the picture where it is fully drawn.
func solid(img interface{ At(x, y int) color.Color }) color.RGBA {
	for y := 0; y < 36; y++ {
		for x := 0; x < 36; x++ {
			if c := color.RGBAModel.Convert(img.At(x, y)).(color.RGBA); c.A == 0xff {
				return c
			}
		}
	}
	return color.RGBA{}
}

func TestTheMacSaysWhereItsMenuBarIconIsAndNotifiesAsTheClient(t *testing.T) {
	if HiddenText != "If you do not see the Sleutel icon in the menu bar, macOS has hidden it: System Settings › Menu Bar." {
		t.Errorf("hidden: %q", HiddenText)
	}
	if NoMenuBarText != "macOS did not show the Sleutel icon in the menu bar, so the client is only visible while it acts." {
		t.Errorf("no menu bar: %q", NoMenuBarText)
	}
	title, body := NoteOf("Sleutel ran “git status” for “\u202ePlan”.")
	if title != "Sleutel client" || body != "Sleutel ran “git status” for “⟦U+202E⟧Plan”." {
		t.Errorf("a notification %q, %q", title, body)
	}
	if TipOf("Sleutel client: connected to sleutel.example.org. Nothing is happening.") != "Sleutel client: connected to sleutel.example.org. Nothing is happening." {
		t.Error("the tooltip is not the client's line")
	}
}

func TestTheMacSaysWhereToAllowItsNotifications(t *testing.T) {
	if NotesOffText != "macOS does not show the Sleutel client's notifications. To see them: System Settings › Notifications › Sleutel client." {
		t.Errorf("notifications off: %q", NotesOffText)
	}
}
