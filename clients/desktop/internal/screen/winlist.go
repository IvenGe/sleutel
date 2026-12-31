// The windows of a Windows desktop as Sleutel sees them (DESIGN device-control §2.3, §5.4, §6.3): what the client read
// of each top-level window (source_windows.go: EnumWindows, its process, its styles) made into the screen's windows,
// the same Window the agent reads on every platform. Pure, so that what counts as a window, an app, a terminal, a
// window that takes no clicks and a window that runs above the client is tested on every system.
package screen

import (
	"image"
	"strings"

	"sleutel/client/internal/protocol"
	"sleutel/client/internal/winsec"
)

// A WinWindow is what the client read of one top-level window: its handle, where it is (GetWindowRect, the resize
// borders included, which take clicks too), whether it shows (IsWindowVisible, not IsIconic, not cloaked by DWM: on
// another virtual desktop, or a suspended app's), its extended style, whether its display affinity keeps it out of every
// capture, and its process: id, program file name, integrity level (with the error of reading it).
type WinWindow struct {
	Handle                   uint32
	Rect                     image.Rectangle
	Visible, Iconic, Cloaked bool
	ExStyle                  uint32
	Excluded                 bool // WDA_EXCLUDEFROMCAPTURE
	PID                      int
	Image                    string // the program's file name: chrome.exe
	Class, Title             string
	Integrity                uint32
	IntegrityErr             error
}

// The extended window styles that let every click through a window: layered and transparent together (a
// WS_EX_TRANSPARENT window that is not layered still takes clicks).
const (
	wsExTransparent = 0x00000020
	wsExLayered     = 0x00080000
)

func (w WinWindow) clickThrough() bool {
	return w.ExStyle&wsExLayered != 0 && w.ExStyle&wsExTransparent != 0
}

var winTerminals = protocol.Terminals()["windows"]

// winTerminal names the terminal or Run dialog a window is (terminals.json): by its program's file name, or by its
// window class (a console window runs whatever program, and conhost draws it), in any case. The Run dialog is
// Explorer's dialog (#32770), whatever language its title is in, or a dialog titled Run: Explorer's other dialogs count
// too, which makes more a terminal, never less. An entry for a program's dialogs (Task Manager's Create new task)
// counts every #32770 of that program, whatever its title; one for typing alone is winTypes'.
func winTerminal(w WinWindow) string {
	for _, t := range winTerminals {
		switch {
		case t.Typing:
		case t.Match == "Run":
			if w.Class == "#32770" && (strings.EqualFold(w.Image, "explorer.exe") || w.Title == "Run") {
				return t.Name
			}
		case t.Dialog:
			if w.Class == "#32770" && strings.EqualFold(t.Match, w.Image) {
				return t.Name
			}
		case strings.EqualFold(t.Match, w.Image) || strings.EqualFold(t.Match, w.Class):
			return t.Name
		}
	}
	return ""
}

// winTypes names a window that runs what is typed into it while a click there is only a click (terminals.json, typing:
// File Explorer's windows, by their class, whose address bar runs a command line with its arguments).
func winTypes(w WinWindow) string {
	for _, t := range winTerminals {
		if t.Typing && (strings.EqualFold(t.Match, w.Image) || strings.EqualFold(t.Match, w.Class)) {
			return t.Name
		}
	}
	return ""
}

// winApp names a window's app as the person reads it on Windows: its program without .exe, else its window class,
// else its title.
func winApp(w WinWindow) string {
	name := w.Image
	if len(name) > 4 && strings.EqualFold(name[len(name)-4:], ".exe") {
		name = name[:len(name)-4]
	}
	for _, n := range []string{name, w.Class, w.Title} {
		if n = strings.TrimSpace(n); n != "" {
			return n
		}
	}
	return ""
}

// WinWindows makes the windows EnumWindows listed (top first) into the screen's windows from the bottom up. self is
// the client's process and own its integrity level. A window that does not show is none. The client's own frame, kept
// out of every capture and letting every click through, is not on the screen as Sleutel sees it: it is in no picture,
// and a click there goes to the window below. Where Windows cannot keep it out of captures (before Windows 10 2004),
// it is listed, and black in a shot as every window of the client's is.
func WinWindows(raw []WinWindow, self int, own uint32) []Window {
	out := make([]Window, 0, len(raw))
	for i := len(raw) - 1; i >= 0; i-- {
		w := raw[i]
		if !w.Visible || w.Iconic || w.Cloaked || w.Rect.Empty() {
			continue
		}
		if w.PID == self && w.Excluded && w.clickThrough() {
			continue
		}
		win := Window{ID: w.Handle, Rect: w.Rect, Class: w.Image, Instance: w.Class, Title: w.Title, PID: w.PID,
			App: winApp(w), Terminal: winTerminal(w), TypesCommands: winTypes(w), Elevated: winsec.Higher(own, winsec.Process{Integrity: w.Integrity, Err: w.IntegrityErr})}
		if w.clickThrough() {
			win.Input = []image.Rectangle{}
		}
		out = append(out, win)
	}
	return out
}
