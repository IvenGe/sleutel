// The windows of a Windows desktop as the client reads them (DESIGN device-control §2.3, §5.4, §6.3), over given
// values: what EnumWindows lists, top first, becomes the screen's windows from the bottom up, each with its app, the
// terminal or Run dialog it is, whether its process runs above the client, and where it takes clicks; the frame, kept
// out of every capture and letting every click through, is not among them.
package screen

import (
	"errors"
	"image"
	"slices"
	"testing"

	"sleutel/client/internal/winsec"
)

const (
	exLayered     = 0x00080000
	exTransparent = 0x00000020
	exToolWindow  = 0x00000080
	exNoActivate  = 0x08000000
)

func TestTheWindowsOfAWindowsDesktopAreReadFromTheBottomUpWithTheirAppsAndLevels(t *testing.T) {
	const self = 900
	denied := errors.New("access is denied")
	raw := []WinWindow{ // top first, as EnumWindows gives them
		{Handle: 0x10, Rect: image.Rect(0, 0, 1920, 4), Visible: true, ExStyle: exLayered | exTransparent | exToolWindow | exNoActivate, Excluded: true, PID: self, Image: "sleutel-client.exe", Class: "SleutelFrame"},
		{Handle: 0x11, Rect: image.Rect(600, 300, 1400, 700), Visible: true, Excluded: true, PID: self, Image: "sleutel-client.exe", Class: "SleutelWindow", Title: "Sleutel client: question", Integrity: winsec.Medium},
		{Handle: 0x20, Rect: image.Rect(100, 100, 900, 700), Visible: true, PID: 4100, Image: "Taskmgr.exe", Class: "TaskManagerWindow", Title: "Task Manager", Integrity: winsec.High},
		{Handle: 0x21, Rect: image.Rect(200, 200, 600, 500), Visible: true, PID: 4200, Image: "cmd.exe", Class: "ConsoleWindowClass", Title: "Command Prompt", Integrity: winsec.Medium},
		{Handle: 0x22, Rect: image.Rect(300, 300, 700, 600), Visible: true, PID: 4300, Image: "python.exe", Class: "ConsoleWindowClass", Title: "Python", Integrity: winsec.Medium},
		{Handle: 0x23, Rect: image.Rect(10, 900, 410, 1060), Visible: true, PID: 2000, Image: "explorer.exe", Class: "#32770", Title: "Uitvoeren", Integrity: winsec.Medium},
		{Handle: 0x24, Rect: image.Rect(0, 0, 500, 500), Visible: false, PID: 4400, Image: "hidden.exe", Class: "Hidden"},
		{Handle: 0x25, Rect: image.Rect(0, 0, 500, 500), Visible: true, Iconic: true, PID: 4500, Image: "minimized.exe", Class: "Min"},
		{Handle: 0x26, Rect: image.Rect(0, 0, 500, 500), Visible: true, Cloaked: true, PID: 4600, Image: "ApplicationFrameHost.exe", Class: "ApplicationFrameWindow", Title: "On another desktop"},
		{Handle: 0x27, Rect: image.Rect(50, 50, 50, 50), Visible: true, PID: 4700, Image: "empty.exe", Class: "Empty"},
		{Handle: 0x28, Rect: image.Rect(0, 0, 1920, 1080), Visible: true, ExStyle: exLayered | exTransparent, PID: 4800, Image: "overlay.exe", Class: "Dimmer", Integrity: winsec.Medium},
		{Handle: 0x29, Rect: image.Rect(400, 100, 1600, 900), Visible: true, PID: 4900, Image: "chrome.exe", Class: "Chrome_WidgetWin_1", Title: "Plan the trip", Integrity: winsec.Medium},
		{Handle: 0x2a, Rect: image.Rect(1620, 750, 1780, 850), Visible: true, PID: 5000, Image: "", Class: "Locked", Title: "A window whose process cannot be opened", IntegrityErr: denied},
		{Handle: 0x2b, Rect: image.Rect(0, 0, 1920, 1080), Visible: true, PID: 2000, Image: "explorer.exe", Class: "Progman", Title: "Program Manager", Integrity: winsec.Medium},
	}
	ws := WinWindows(raw, self, winsec.Medium)
	var ids []uint32
	for _, w := range ws {
		ids = append(ids, w.ID)
	}
	// From the bottom up; hidden, minimized, cloaked (another virtual desktop) and empty windows are none, and the
	// frame, out of every capture and letting every click through, is not on the screen as Sleutel sees it.
	if want := []uint32{0x2b, 0x2a, 0x29, 0x28, 0x23, 0x22, 0x21, 0x20, 0x11}; !slices.Equal(ids, want) {
		t.Fatalf("the windows %x, want %x", ids, want)
	}
	by := map[uint32]Window{}
	for _, w := range ws {
		by[w.ID] = w
	}
	check := func(id uint32, app, terminal string, elevated bool) {
		t.Helper()
		w := by[id]
		if w.App != app || w.Terminal != terminal || w.Elevated != elevated {
			t.Errorf("%#x: app %q terminal %q elevated %v, want %q %q %v", id, w.App, w.Terminal, w.Elevated, app, terminal, elevated)
		}
	}
	check(0x20, "Taskmgr", "", true)                 // Task Manager runs as administrator
	check(0x21, "cmd", "Command Prompt", false)      // by its program
	check(0x22, "python", "Console", false)          // a console window, whatever program it runs
	check(0x23, "explorer", "the Run dialog", false) // Explorer's dialog, whatever language its title is in
	check(0x29, "chrome", "", false)
	check(0x2a, "Locked", "", true) // no program name to read, and a token that cannot be opened: elevated
	check(0x11, "sleutel-client", "", false)
	if w := by[0x29]; w.Rect != image.Rect(400, 100, 1600, 900) || w.PID != 4900 || w.Class != "chrome.exe" || w.Instance != "Chrome_WidgetWin_1" || w.Title != "Plan the trip" || w.Input != nil {
		t.Errorf("chrome: %+v", w)
	}
	// A layered window that lets clicks through takes none: a click there goes to the window below it.
	if w := by[0x28]; w.Input == nil || len(w.Input) != 0 {
		t.Errorf("the dimmer takes clicks: %+v", w.Input)
	}
	if got, _ := At(ws, image.Pt(1500, 200)); got.ID != 0x29 {
		t.Errorf("a click at 1500, 200 goes to %#x", got.ID)
	}
	if got, _ := At(ws, image.Pt(1700, 800)); got.ID != 0x2a {
		t.Errorf("a click at 1700, 800 goes to %#x", got.ID)
	}
	if got, _ := At(ws, image.Pt(1000, 450)); got.ID != 0x11 {
		t.Errorf("a click at 1000, 450 goes to %#x, not the client's own window over the others", got.ID)
	}
	if got, _ := At(ws, image.Pt(5, 2)); got.ID != 0x2b {
		t.Errorf("a click on the frame goes through it to %#x", got.ID)
	}
	// The client's own window is the client's, blanked and refused, by its process and by its title.
	p := Private{PID: self}
	if !p.Own(by[0x11]) || !p.Own(Window{Title: "Sleutel client: question", PID: 1}) || p.Own(by[0x29]) {
		t.Error("the client's own windows")
	}
	// A blanked app is known by the name of its program, with or without .exe, in any case.
	b := Private{Blanked: []string{"Chrome"}}
	if _, ok := b.App(by[0x29]); !ok {
		t.Error("Chrome is blanked")
	}
	if b := (Private{Blanked: []string{"chrome.exe"}}); !slices.ContainsFunc(b.Dark(ws), func(w Window) bool { return w.ID == 0x29 }) {
		t.Error("chrome.exe is blanked")
	}
}

func TestAWindowOfTheClientThatTakesClicksStaysOnTheScreenAndTheFrameShowsWhereCaptureCannotHideIt(t *testing.T) {
	const self = 900
	// Windows before version 2004 cannot keep a window out of captures: the frame is then on the screen (and black in
	// a shot, as every window of the client's is), and the capture hides it for its moment.
	raw := []WinWindow{
		{Handle: 0x10, Rect: image.Rect(0, 0, 1920, 4), Visible: true, ExStyle: exLayered | exTransparent, Excluded: false, PID: self, Image: "sleutel-client.exe", Class: "SleutelFrame"},
		{Handle: 0x11, Rect: image.Rect(600, 300, 1400, 700), Visible: true, Excluded: true, ExStyle: exLayered, PID: self, Image: "sleutel-client.exe", Class: "SleutelWindow", Title: "Sleutel client: question"},
	}
	ws := WinWindows(raw, self, winsec.Medium)
	if len(ws) != 2 || ws[1].ID != 0x10 || ws[0].ID != 0x11 || ws[0].Input != nil {
		t.Fatalf("%+v", ws)
	}
	if dark := (Private{PID: self}).Dark(ws); len(dark) != 2 {
		t.Errorf("the client's windows are black in a shot: %+v", dark)
	}
}

// Windows that run what is typed into them, besides the terminals: Task Manager's Create new task, ConEmu (and Cmder),
// PowerToys Run and Tabby are terminals; File Explorer runs what is typed into its address bar, so typing there is
// decided as Run commands, but a click there is a click.
func TestTheWindowsThatRunWhatIsTypedIntoThemAreKnown(t *testing.T) {
	raw := []WinWindow{
		{Handle: 0x31, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 2000, Image: "explorer.exe", Class: "CabinetWClass", Title: "Downloads"},
		{Handle: 0x32, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4100, Image: "Taskmgr.exe", Class: "#32770", Title: "Create new task"},
		{Handle: 0x33, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4100, Image: "Taskmgr.exe", Class: "TaskManagerWindow", Title: "Task Manager"},
		{Handle: 0x34, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4200, Image: "ConEmu64.exe", Class: "VirtualConsoleClass", Title: "cmd.exe"},
		{Handle: 0x35, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4300, Image: "ConEmu.exe", Class: "VirtualConsoleClass", Title: "cmd.exe"},
		{Handle: 0x36, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4400, Image: "PowerToys.PowerLauncher.exe", Class: "HwndWrapper[PowerToys.PowerLauncher;;1]", Title: "PowerToys.PowerLauncher"},
		{Handle: 0x37, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4500, Image: "Tabby.exe", Class: "Chrome_WidgetWin_1", Title: "Tabby"},
		{Handle: 0x38, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 2000, Image: "explorer.exe", Class: "#32770", Title: "Run"},
		{Handle: 0x39, Rect: image.Rect(0, 0, 400, 300), Visible: true, PID: 4600, Image: "notepad.exe", Class: "Notepad", Title: "notes.txt"},
	}
	by := map[uint32]Window{}
	for _, w := range WinWindows(raw, 900, winsec.Medium) {
		by[w.ID] = w
	}
	for _, c := range []struct {
		id              uint32
		terminal, typed string
	}{
		{0x31, "", "File Explorer's address bar"},
		{0x32, "Task Manager's Create new task", ""},
		{0x33, "", ""}, // Task Manager's own window runs nothing typed into it
		{0x34, "ConEmu", ""},
		{0x35, "ConEmu", ""},
		{0x36, "PowerToys Run", ""},
		{0x37, "Tabby", ""},
		{0x38, "the Run dialog", ""},
		{0x39, "", ""},
	} {
		w := by[c.id]
		if w.Terminal != c.terminal || w.TypesCommands != c.typed {
			t.Errorf("%#x %s: terminal %q, types commands %q; want %q, %q", c.id, w.App, w.Terminal, w.TypesCommands, c.terminal, c.typed)
		}
	}
}
