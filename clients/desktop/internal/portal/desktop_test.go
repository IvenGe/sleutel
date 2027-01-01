// Which desktop a given environment, a given list of bus names and given portal versions mean, and what the Terms page
// says on each (pure): GNOME and KDE see the screen through their portal, Sway and Hyprland too, and every other
// Wayland desktop keeps what the client did before this step, commands only.
package portal

import (
	"slices"
	"strings"
	"testing"
)

var portalNames = []string{"org.freedesktop.DBus", ":1.7", Name, "org.freedesktop.Notifications"}

func current() map[string]uint32 {
	return map[string]uint32{Screenshot: 2, RemoteDesktop: 2, ScreenCast: 5, GlobalShortcuts: 1}
}

func TestWhichDesktopAnEnvironmentIs(t *testing.T) {
	cases := []struct {
		env  Env
		kind Kind
		name string
	}{
		{Env{Display: ":0"}, X11, "X11"},
		{Env{}, NoDesktop, ""},
		{Env{Wayland: "wayland-0", Display: ":0", CurrentDesktop: "GNOME"}, GNOME, "GNOME"},
		{Env{Wayland: "wayland-0", CurrentDesktop: "ubuntu:GNOME"}, GNOME, "GNOME"},
		{Env{Wayland: "wayland-0", CurrentDesktop: "GNOME-Classic:GNOME"}, GNOME, "GNOME"},
		{Env{Wayland: "wayland-0", CurrentDesktop: "KDE"}, KDE, "KDE Plasma"},
		{Env{Wayland: "wayland-0", CurrentDesktop: "sway"}, WLRoots, "Sway"},
		{Env{Wayland: "wayland-1", Sway: "/run/user/1000/sway-ipc.1000.1234.sock"}, WLRoots, "Sway"},
		{Env{Wayland: "wayland-1", CurrentDesktop: "Hyprland"}, WLRoots, "Hyprland"},
		{Env{Wayland: "wayland-1", Hyprland: "abc_123"}, WLRoots, "Hyprland"},
		// A wlroots compositor's own mark wins over what XDG_CURRENT_DESKTOP says: people set it to GNOME or KDE in a
		// session script so that apps or portals.conf behave, and no portal there asks for the mouse and keyboard.
		{Env{Wayland: "wayland-1", CurrentDesktop: "GNOME", Sway: "/run/user/1000/sway-ipc.1000.1.sock"}, WLRoots, "Sway"},
		{Env{Wayland: "wayland-1", CurrentDesktop: "KDE", Hyprland: "abc_123"}, WLRoots, "Hyprland"},
		{Env{Wayland: "wayland-1", CurrentDesktop: "ubuntu:GNOME", Sway: "/run/user/1000/sway-ipc.1000.1.sock", Hyprland: "abc_123"}, WLRoots, "Sway"},
		{Env{Wayland: "wayland-1", CurrentDesktop: "COSMIC"}, OtherWayland, "COSMIC"},
		{Env{Wayland: "wayland-1"}, OtherWayland, ""},
		// An X11 session of GNOME is X11: the X11 client sees it as before.
		{Env{Display: ":0", CurrentDesktop: "GNOME", SessionType: "x11"}, X11, "X11"},
	}
	for _, c := range cases {
		if k, n := KindOf(c.env); k != c.kind || n != c.name {
			t.Errorf("KindOf(%+v) = %s %q, want %s %q", c.env, k, n, c.kind, c.name)
		}
	}
}

// A Sway or Hyprland session whose XDG_CURRENT_DESKTOP says GNOME or KDE is offered no mouse and keyboard (§2.7).
func TestASwayOrHyprlandSessionThatSaysGNOMEOrKDEGetsNoMouseAndKeyboard(t *testing.T) {
	for _, e := range []Env{
		{CurrentDesktop: "GNOME", Wayland: "wayland-1", Sway: "/run/user/1000/sway-ipc.1000.1.sock"},
		{CurrentDesktop: "KDE", Wayland: "wayland-1", Hyprland: "abc_123"},
	} {
		if d := Decide(e, portalNames, current()); d.Kind != WLRoots || d.Input || !d.Screen {
			t.Errorf("%+v: %+v", e, d)
		}
	}
}

func TestWhatEachDesktopOffersFromItsPortal(t *testing.T) {
	gnome := Env{Wayland: "wayland-0", Display: ":0", CurrentDesktop: "GNOME"}
	kde := Env{Wayland: "wayland-0", Display: ":1", CurrentDesktop: "KDE"}
	sway := Env{Wayland: "wayland-1", CurrentDesktop: "sway"}
	cosmic := Env{Wayland: "wayland-1", CurrentDesktop: "COSMIC"}
	old := map[string]uint32{Screenshot: 1, RemoteDesktop: 1, ScreenCast: 3}
	noRD := map[string]uint32{Screenshot: 2}
	cases := []struct {
		what                       string
		env                        Env
		names                      []string
		versions                   map[string]uint32
		portal, screen, input, key bool
	}{
		{"GNOME with a current portal", gnome, portalNames, current(), true, true, true, true},
		{"KDE with a current portal", kde, portalNames, current(), true, true, true, true},
		{"GNOME whose portal has no RemoteDesktop 2", gnome, portalNames, old, true, true, false, false},
		{"KDE whose portal has only Screenshot", kde, portalNames, noRD, true, true, false, false},
		{"GNOME without a portal on the bus", gnome, []string{"org.freedesktop.DBus"}, nil, false, false, false, false},
		{"GNOME whose portal has no Screenshot", gnome, portalNames, map[string]uint32{RemoteDesktop: 2, ScreenCast: 5}, true, false, false, false},
		{"Sway with xdg-desktop-portal-wlr", sway, portalNames, map[string]uint32{Screenshot: 2, ScreenCast: 4}, true, true, false, false},
		{"Sway with a portal that offers RemoteDesktop", sway, portalNames, current(), true, true, false, true},
		{"Sway without a portal", sway, nil, nil, false, false, false, false},
		{"another Wayland desktop", cosmic, portalNames, current(), true, false, false, false},
		{"X11", Env{Display: ":0"}, portalNames, current(), true, false, false, false},
	}
	for _, c := range cases {
		d := Decide(c.env, c.names, c.versions)
		if d.Portal != c.portal || d.Screen != c.screen || d.Input != c.input || d.StopKey != c.key {
			t.Errorf("%s: portal %v screen %v input %v stop key %v, want %v %v %v %v", c.what, d.Portal, d.Screen, d.Input, d.StopKey, c.portal, c.screen, c.input, c.key)
		}
	}
	// The portal is started on demand: a name it can be started by counts as one that is there.
	if d := Decide(gnome, []string{"org.freedesktop.DBus"}, nil); d.Portal {
		t.Error("no portal")
	}
}

func TestTheTermsPageSaysWhatEachDesktopDoes(t *testing.T) {
	const (
		asks     = "On this desktop, your system asks you itself the first time (a dialog of GNOME or KDE). Sleutel keeps that choice until you take it back there."
		commands = "When a command wants the screen or the keyboard, your desktop asks you."
		noBlank  = "Your desktop does not tell apps where other windows are, so Sleutel cannot blank chosen apps here. Use “Ask every time” for the screen instead."
		wlroots  = "This desktop has no way for an app to use the mouse and keyboard with your consent, so this is not available here yet."
		stopKey  = "On this desktop Ctrl+Alt+Shift+Esc reaches Sleutel only while one of its own windows has the keyboard, so stop it in the tray menu."
	)
	gnome := Decide(Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, portalNames, current()).Lines()
	kde := Decide(Env{Wayland: "wayland-0", CurrentDesktop: "KDE"}, portalNames, current()).Lines()
	for name, lines := range map[string][]string{"GNOME": gnome, "KDE": kde} {
		for _, want := range []string{asks, commands, noBlank, stopKey} {
			if !slices.Contains(lines, want) {
				t.Errorf("%s: no line %q in %q", name, want, lines)
			}
		}
		if slices.Contains(lines, wlroots) {
			t.Errorf("%s: %q", name, lines)
		}
	}
	for _, env := range []Env{{Wayland: "wayland-1", CurrentDesktop: "sway"}, {Wayland: "wayland-1", CurrentDesktop: "Hyprland"}} {
		lines := Decide(env, portalNames, map[string]uint32{Screenshot: 2}).Lines()
		for _, want := range []string{wlroots, noBlank, stopKey} {
			if !slices.Contains(lines, want) {
				t.Errorf("%s: no line %q in %q", env.CurrentDesktop, want, lines)
			}
		}
		if slices.Contains(lines, asks) || slices.Contains(lines, commands) {
			t.Errorf("%s says the desktop asks: %q", env.CurrentDesktop, lines)
		}
	}
	none := Decide(Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, nil, nil).Lines()
	if len(none) != 1 || none[0] != "This desktop has no portal through which Sleutel may see the screen (xdg-desktop-portal), so it only runs commands here." {
		t.Errorf("no portal: %q", none)
	}
	wlr := Decide(Env{Wayland: "wayland-1", CurrentDesktop: "sway"}, nil, nil).Lines()
	if !slices.Contains(wlr, "This desktop has no portal through which Sleutel may see the screen (xdg-desktop-portal-wlr), so it only runs commands here.") || !slices.Contains(wlr, wlroots) {
		t.Errorf("Sway without a portal: %q", wlr)
	}
	other := Decide(Env{Wayland: "wayland-1", CurrentDesktop: "COSMIC"}, portalNames, current()).Lines()
	if len(other) != 1 || other[0] != "Sleutel sees the screen only on GNOME, KDE and wlroots desktops such as Sway, Hyprland, river, Wayfire and labwc, so on this desktop it only runs commands." {
		t.Errorf("another desktop: %q", other)
	}
	if l := Decide(Env{Display: ":0"}, portalNames, current()).Lines(); len(l) != 0 {
		t.Errorf("X11 has its own line: %q", l)
	}
	for _, l := range append(append(gnome, wlr...), other...) {
		if strings.Contains(l, "!") {
			t.Errorf("no exclamation marks: %q", l)
		}
	}
}

// What the Terms page says of the mouse and keyboard on each Wayland desktop (§1.8, §1.9, §2.7, §2.8): on GNOME and KDE
// that every click and key is decided as a command too, that moving the mouse does not stop Sleutel there and what does,
// and the stop key's line only while the desktop has not bound it; on Sway and Hyprland only that there is no input.
func TestTheTermsPageSaysHowTheMouseAndKeyboardWorkOnEachDesktop(t *testing.T) {
	portalNames := []string{Name}
	all := map[string]uint32{Screenshot: 2, RemoteDesktop: 2, ScreenCast: 5, GlobalShortcuts: 1}
	for _, desk := range []string{"GNOME", "KDE"} {
		d := Decide(Env{Wayland: "wayland-0", CurrentDesktop: desk}, portalNames, all)
		if !d.Input || !d.StopKey {
			t.Fatalf("%s: %+v", desk, d)
		}
		unbound := d.Lines()
		for _, want := range []string{AsksText, CommandsText, NoBlankText, BlindText, TakeoverText(""), StopKeyText} {
			if !slices.Contains(unbound, want) {
				t.Errorf("%s, no stop key bound: no line %q in %q", desk, want, unbound)
			}
		}
		// The key the desktop bound, as it names it: its dialog may have bound another than the one asked for.
		d.Trigger = "Meta+F12"
		bound := d.Lines()
		if slices.Contains(bound, StopKeyText) || !slices.Contains(bound, TakeoverText("Meta+F12")) || slices.Contains(bound, TakeoverText("")) {
			t.Errorf("%s, stop key bound: %q", desk, bound)
		}
		if !strings.Contains(TakeoverText("Meta+F12"), "press the stop key your desktop set (Meta+F12)") || strings.Contains(TakeoverText("Meta+F12"), "Ctrl+Alt+Shift+Esc") ||
			!strings.Contains(TakeoverText(""), "stop it in the tray menu") {
			t.Errorf("%q / %q", TakeoverText("Meta+F12"), TakeoverText(""))
		}
		for _, l := range append(unbound, bound...) {
			if strings.Contains(l, "!") {
				t.Errorf("no exclamation marks: %q", l)
			}
		}
	}
	old := Decide(Env{Wayland: "wayland-0", CurrentDesktop: "GNOME"}, portalNames, map[string]uint32{Screenshot: 2, RemoteDesktop: 1, ScreenCast: 4})
	if l := old.Lines(); old.Input || !slices.Contains(l, NoRemoteText) || slices.Contains(l, BlindText) || slices.Contains(l, TakeoverText("")) {
		t.Errorf("an older portal: %+v %q", old, l)
	}
	for _, env := range []Env{{Wayland: "wayland-1", CurrentDesktop: "sway"}, {Wayland: "wayland-1", CurrentDesktop: "Hyprland"}} {
		l := Decide(env, portalNames, all).Lines()
		if !slices.Contains(l, WLRootsText) || slices.Contains(l, BlindText) || slices.Contains(l, TakeoverText("")) || slices.Contains(l, NoRemoteText) {
			t.Errorf("%s: %q", env.CurrentDesktop, l)
		}
	}
}

// A wlroots desktop without its portal is told the portal of its own: Hyprland's is xdg-desktop-portal-hyprland, the
// others' xdg-desktop-portal-wlr. A desktop the client does not know is told which ones see the screen.
func TestEachWlrootsDesktopIsToldItsOwnPortal(t *testing.T) {
	for env, want := range map[Env]string{
		{Wayland: "wayland-1", CurrentDesktop: "Hyprland"}:                   "xdg-desktop-portal-hyprland",
		{Wayland: "wayland-1", Hyprland: "abc_123"}:                          "xdg-desktop-portal-hyprland",
		{Wayland: "wayland-1", CurrentDesktop: "sway"}:                       "xdg-desktop-portal-wlr",
		{Wayland: "wayland-1", CurrentDesktop: "river"}:                      "xdg-desktop-portal-wlr",
		{Wayland: "wayland-1", CurrentDesktop: "labwc:wlroots"}:              "xdg-desktop-portal-wlr",
		{Wayland: "wayland-1", CurrentDesktop: "GNOME", Hyprland: "abc_123"}: "xdg-desktop-portal-hyprland",
	} {
		l := Decide(env, nil, nil).Lines()
		if !slices.Contains(l, NoPortalText(want)) {
			t.Errorf("%+v: %q, want %q", env, l, NoPortalText(want))
		}
	}
	for _, name := range []string{"GNOME", "KDE", "Sway", "Hyprland", "river", "Wayfire", "labwc"} {
		if !strings.Contains(OtherText, name) {
			t.Errorf("the line of another desktop leaves out %s: %q", name, OtherText)
		}
	}
}
