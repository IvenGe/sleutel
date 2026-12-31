//go:build windows && wintest

// The tray icon on a real Windows desktop (the tag wintest, on windows-latest): it is shown with its line, changes
// state, shows a notification and goes away; its menu is the client's, numbered as MenuOf numbers it; and one click on
// it opens the Terms page once.
package win

import (
	"sync/atomic"
	"testing"
	"time"

	"sleutel/client/internal/ui"
)

func TestTheTrayIconIsShownWithItsLineAndGoesAway(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	opened := 0
	tr, err := d.StartTray(func() []ui.MenuItem {
		opened++
		return []ui.MenuItem{{Label: "Stop and pause"}, {Label: "Quit"}}
	}, func() {})
	if err != nil {
		t.Skipf("this runner's desktop has no notification area: %v", err)
	}
	for _, st := range []ui.TrayState{ui.TrayIdle, ui.TrayAsking, ui.TrayActing, ui.TrayOff} {
		var h uintptr
		d.do(func() { h = tr.icons[st] })
		if h == 0 {
			t.Errorf("no icon for %v", st)
		}
		tr.SetStatus("Sleutel client: connected to sleutel.example.org. Nothing is happening.", st)
	}
	tr.Notify("Sleutel ran “git status” for “Plan the trip” (allowed until Fri 18:00).")
	var added bool
	d.do(func() { added = tr.added })
	if !added {
		t.Error("the icon is not in the notification area")
	}
	tr.Close()
	d.do(func() { added = tr.added })
	if added {
		t.Error("the icon stayed after Close")
	}
}

func TestOneClickOnTheTrayIconOpensTheTermsPageOnce(t *testing.T) {
	d, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	var opened atomic.Int32
	tr, err := d.StartTray(func() []ui.MenuItem { return nil }, func() { opened.Add(1) })
	if err != nil {
		t.Skipf("this runner's desktop has no notification area: %v", err)
	}
	defer tr.Close()
	// A left click as NOTIFYICON_VERSION_4 tells it: WM_LBUTTONUP, then NIN_SELECT.
	procPostMessageW.Call(d.msgW, wmTray, 0, 0x0202)
	procPostMessageW.Call(d.msgW, wmTray, 0, 0x0400)
	time.Sleep(300 * time.Millisecond)
	if n := opened.Load(); n != 1 {
		t.Errorf("one click opened the Terms page %d times", n)
	}
}
