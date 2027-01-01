// Which desktop the client runs on and what its portal offers (DESIGN device-control §1.9, §2.7, §5.4, §6.2), decided
// from given values only, so that every case is tested without a desktop: the environment, the names on the session
// bus and the versions of the portal's interfaces. GNOME and KDE on Wayland see the screen through the Screenshot portal
// and the mouse and keyboard through RemoteDesktop, each after the desktop's own dialog; Sway and Hyprland see the
// screen only; every other Wayland desktop runs commands only, as the client did before Wayland was covered.
package portal

import (
	"slices"
	"strings"
)

// An Env is what the client's environment says of its desktop.
type Env struct {
	CurrentDesktop string // XDG_CURRENT_DESKTOP
	SessionType    string // XDG_SESSION_TYPE
	Wayland        string // WAYLAND_DISPLAY
	Display        string // DISPLAY
	Sway           string // SWAYSOCK
	Hyprland       string // HYPRLAND_INSTANCE_SIGNATURE
}

// EnvOf reads the environment.
func EnvOf(getenv func(string) string) Env {
	return Env{CurrentDesktop: getenv("XDG_CURRENT_DESKTOP"), SessionType: getenv("XDG_SESSION_TYPE"), Wayland: getenv("WAYLAND_DISPLAY"),
		Display: getenv("DISPLAY"), Sway: getenv("SWAYSOCK"), Hyprland: getenv("HYPRLAND_INSTANCE_SIGNATURE")}
}

// A Kind is a family of desktops.
type Kind string

const (
	X11          Kind = "x11"     // DISPLAY and no WAYLAND_DISPLAY: the X11 client (§6.2)
	GNOME        Kind = "gnome"   // GNOME on Wayland
	KDE          Kind = "kde"     // KDE Plasma on Wayland
	WLRoots      Kind = "wlroots" // Sway, Hyprland and other wlroots desktops
	OtherWayland Kind = "wayland" // a Wayland desktop this client does not know
	NoDesktop    Kind = "none"    // no display at all (a terminal, a server)
)

// wlroots are the wlroots desktops by the names XDG_CURRENT_DESKTOP gives them.
var wlroots = map[string]string{"sway": "Sway", "hyprland": "Hyprland", "wlroots": "wlroots", "river": "river", "wayfire": "Wayfire", "labwc": "labwc"}

// KindOf is the desktop an environment is, and its name. The compositor's own mark comes first: Sway and Hyprland set
// SWAYSOCK and HYPRLAND_INSTANCE_SIGNATURE themselves, while XDG_CURRENT_DESKTOP is often set to GNOME or KDE in a
// session script, so that apps or portals.conf behave; such a session is still wlroots, where no portal asks for the
// mouse and keyboard (§2.7).
func KindOf(e Env) (Kind, string) {
	if e.Wayland == "" {
		if e.Display != "" {
			return X11, "X11"
		}
		return NoDesktop, ""
	}
	switch {
	case e.Sway != "":
		return WLRoots, "Sway"
	case e.Hyprland != "":
		return WLRoots, "Hyprland"
	}
	for _, part := range strings.Split(e.CurrentDesktop, ":") {
		p := strings.ToLower(strings.TrimSpace(part))
		switch {
		case p == "gnome":
			return GNOME, "GNOME"
		case p == "kde":
			return KDE, "KDE Plasma"
		case wlroots[p] != "":
			return WLRoots, wlroots[p]
		}
	}
	return OtherWayland, strings.TrimSpace(e.CurrentDesktop)
}

// A Desktop is what the client finds on this desktop: its kind and name, whether the portal is on the bus, and what
// it offers through it. Input and StopKey say what the desktop offers; the client uses them where it can.
type Desktop struct {
	Kind    Kind
	Name    string
	Portal  bool // xdg-desktop-portal is on the session bus (or the bus starts it on demand)
	Screen  bool // screenshots through the Screenshot portal, after the desktop's own dialog
	Input   bool // the mouse and keyboard through RemoteDesktop 2 with a ScreenCast source, after the desktop's dialog
	StopKey bool // a stop key through the GlobalShortcuts portal
	// Trigger is the stop key the desktop bound for the client, as the desktop names it (after its own dialog, where
	// the person may choose another key than asked); "" while it has bound none. The client sets it.
	Trigger string
}

// Decide says what a desktop offers, from its environment, the names on the session bus (with the ones the bus starts
// on demand) and the versions of the portal's interfaces (Portal.Versions; nil where none could be read).
func Decide(e Env, names []string, versions map[string]uint32) Desktop {
	kind, name := KindOf(e)
	d := Desktop{Kind: kind, Name: name, Portal: slices.Contains(names, Name)}
	if !d.Portal {
		return d
	}
	wayland := kind == GNOME || kind == KDE || kind == WLRoots
	d.Screen = wayland && versions[Screenshot] >= 1
	// Restore tokens came with RemoteDesktop 2; absolute positions need the session's ScreenCast stream, and a click
	// needs the screen it is aimed by. wlroots desktops have no RemoteDesktop that asks the person (§2.7).
	d.Input = d.Screen && (kind == GNOME || kind == KDE) && versions[RemoteDesktop] >= 2 && versions[ScreenCast] >= 1
	d.StopKey = wayland && versions[GlobalShortcuts] >= 1
	return d
}

// The Terms page's lines of a Wayland desktop (§1.9, §5.4), word for word as the design gives them where it does.
const (
	AsksText     = "On this desktop, your system asks you itself the first time (a dialog of GNOME or KDE). Sleutel keeps that choice until you take it back there."
	CommandsText = "When a command wants the screen or the keyboard, your desktop asks you."
	NoBlankText  = "Your desktop does not tell apps where other windows are, so Sleutel cannot blank chosen apps here. Use “Ask every time” for the screen instead."
	WLRootsText  = "This desktop has no way for an app to use the mouse and keyboard with your consent, so this is not available here yet."
	// The stop key is an X key grab, which XWayland gets only while an X window (one of the client's own) has the
	// keyboard; a key for the whole desktop needs the GlobalShortcuts portal.
	StopKeyText = "On this desktop Ctrl+Alt+Shift+Esc reaches Sleutel only while one of its own windows has the keyboard, so stop it in the tray menu."
	OtherText   = "Sleutel sees the screen only on GNOME, KDE and wlroots desktops such as Sway, Hyprland, river, Wayfire and labwc, so on this desktop it only runs commands."
	// The desktop names no app at the point or with the keyboard: every step is decided as a command too (§2.2).
	BlindText = "Your desktop does not tell Sleutel which app is under the pointer or has the keyboard, so here every click and every key counts as typed into a terminal: Sleutel uses the mouse and keyboard only where Run commands allows it too."
	// RemoteDesktop older than 2 keeps no choice of the person's (no restore token), or there is no ScreenCast.
	NoRemoteText = "Your desktop's portal has no RemoteDesktop that keeps your choice, so Sleutel does not use the mouse and keyboard here."
)

// TakeoverText says that the desktop tells Sleutel nothing of the person's own mouse and keyboard, so moving them does
// not stop it there (§1.8), and what does: the stop key the desktop bound (trigger, as the desktop names it), else the
// tray menu, and the end of the sharing that the desktop shows while Sleutel acts.
func TakeoverText(trigger string) string {
	stop := "stop it in the tray menu"
	if trigger != "" {
		stop = "press the stop key your desktop set (" + trigger + ")"
	}
	return "Your desktop does not tell Sleutel when you use the mouse or keyboard yourself, so moving them does not stop it here: " + stop + ", or end the sharing that your desktop shows while Sleutel acts."
}

// NoPortalText says why a desktop the client knows shows it no screen: its portal (named) is not there.
func NoPortalText(portal string) string {
	return "This desktop has no portal through which Sleutel may see the screen (" + portal + "), so it only runs commands here."
}

// wlrPortalOf is the portal a wlroots desktop shows the screen through: Hyprland has one of its own.
func wlrPortalOf(name string) string {
	if name == "Hyprland" {
		return "xdg-desktop-portal-hyprland"
	}
	return "xdg-desktop-portal-wlr"
}

// stopKeyLine adds the stop key's line while the desktop has not bound the key for the client.
func (d Desktop) stopKeyLine(lines []string) []string {
	if d.Trigger != "" {
		return lines
	}
	return append(lines, StopKeyText)
}

// Lines are the Terms page's lines of this desktop; none on X11 and without a display, which have lines of their own.
func (d Desktop) Lines() []string {
	switch d.Kind {
	case GNOME, KDE:
		if !d.Screen {
			return []string{NoPortalText("xdg-desktop-portal")}
		}
		lines := []string{AsksText, CommandsText, NoBlankText}
		if d.Input {
			lines = append(lines, BlindText, TakeoverText(d.Trigger))
		} else {
			lines = append(lines, NoRemoteText)
		}
		return d.stopKeyLine(lines)
	case WLRoots:
		if !d.Screen {
			return []string{NoPortalText(wlrPortalOf(d.Name)), WLRootsText}
		}
		return d.stopKeyLine([]string{WLRootsText, NoBlankText})
	case OtherWayland:
		return []string{OtherText}
	}
	return nil
}
