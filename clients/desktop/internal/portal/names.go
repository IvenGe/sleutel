// Package portal speaks to the desktop's xdg-desktop-portal over D-Bus (DESIGN device-control §2.7, §6.2, step P9):
// the client's app id registered with the host app registry before anything else, so that the desktop keeps the
// person's choices; requests that the desktop answers after its own dialog; and the sessions of RemoteDesktop and
// GlobalShortcuts. The desktop asks the person itself: the client never answers its dialogs and never works around
// them, it only says which one said no. This file holds what needs no bus: the names the portal documentation gives
// requests and sessions, the answers, and the systemd scope an older portal reads the app id from.
package portal

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"path"
	"strconv"
	"strings"
	"time"
)

// DefaultTimeout is how long a request waits for the desktop: the first time, it shows the person a dialog.
const DefaultTimeout = 60 * time.Second

// The portal's names.
const (
	Name            = "org.freedesktop.portal.Desktop"
	Path            = "/org/freedesktop/portal/desktop"
	Registry        = "org.freedesktop.host.portal.Registry"
	Screenshot      = "org.freedesktop.portal.Screenshot"
	RemoteDesktop   = "org.freedesktop.portal.RemoteDesktop"
	ScreenCast      = "org.freedesktop.portal.ScreenCast"
	GlobalShortcuts = "org.freedesktop.portal.GlobalShortcuts"
	requestIface    = "org.freedesktop.portal.Request"
	sessionIface    = "org.freedesktop.portal.Session"
)

// The interfaces whose versions the client reads (the registry has no say in what this desktop offers).
var Interfaces = []string{Screenshot, RemoteDesktop, ScreenCast, GlobalShortcuts}

// The desktop's answers that are not a yes. A no is the person's answer: the client reports it and does not ask again
// in the same batch (§2.7).
var (
	// ErrDenied: the person said no in the desktop's dialog, or the desktop keeps a no of theirs (response 1).
	ErrDenied = errors.New("the person said no in the desktop's dialog")
	// ErrEnded: the desktop's dialog was closed without a yes (response 2).
	ErrEnded = errors.New("the desktop's dialog was closed")
	// ErrSlow: the desktop gave no answer in time; the client closed its request, and with it the dialog.
	ErrSlow = errors.New("the desktop did not answer in time")
	// ErrMissing: the desktop has no such portal.
	ErrMissing = errors.New("the desktop has no such portal")
	// ErrNoDevices: the desktop started a RemoteDesktop session without the keyboard and the pointer (the person left
	// its remote interaction off), so it is closed again.
	ErrNoDevices = errors.New("the desktop did not share the mouse and keyboard")
	// ErrGone: the portal process this connection registered with left the bus (a restart, a crash). Nothing more is
	// asked on this connection: a new one registers first (the host Registry's documentation asks for it).
	ErrGone = errors.New("your desktop's portal was restarted")
)

// Escaped is a unique bus name as the portal puts it in an object path: without its ':' and with '_' for each '.'.
func Escaped(unique string) string {
	return strings.ReplaceAll(strings.TrimPrefix(unique, ":"), ".", "_")
}

// RequestPath is the object a request answers on, named by the caller's unique name and its token, as the portal
// documentation says: the client knows it before it calls, and listens there first.
func RequestPath(unique, token string) string {
	return Path + "/request/" + Escaped(unique) + "/" + token
}

// SessionPath is the object of a session the caller named by its token.
func SessionPath(unique, token string) string {
	return Path + "/session/" + Escaped(unique) + "/" + token
}

// newToken is a token for one request or session: an object path element nobody else can guess, used once.
func newToken() string {
	b := make([]byte, 8)
	rand.Read(b)
	return "sleutel_" + hex.EncodeToString(b)
}

// ScopeUnit is the systemd user scope a client starts itself in where the portal has no host app registry: an older
// portal reads the app id from the scope's name (app-<app id>-<n>.scope), as it does for programs a desktop launched.
func ScopeUnit(appID string, n int) string {
	return "app-" + appID + "-" + strconv.Itoa(n) + ".scope"
}

// AppIDOfCgroup is the app id an older portal reads from a process's cgroup (/proc/<pid>/cgroup), "" for none: the
// last part of the unified hierarchy's path, app-[<launcher>-]<app id>-<n>.scope or app-[<launcher>-]<app id>[@<n>].service.
// GNOME and KDE start the programs of their menus in such scopes; the client then has its app id already.
func AppIDOfCgroup(cgroup string) string {
	for _, line := range strings.Split(cgroup, "\n") {
		rest, ok := strings.CutPrefix(line, "0::")
		if !ok {
			continue
		}
		unit := path.Base(strings.TrimSpace(rest))
		name, ok := strings.CutPrefix(unit, "app-")
		if !ok {
			return ""
		}
		switch {
		case strings.HasSuffix(name, ".scope"):
			name = strings.TrimSuffix(name, ".scope")
			i := strings.LastIndexByte(name, '-')
			if i < 0 {
				return ""
			}
			name = name[:i]
		case strings.HasSuffix(name, ".service"):
			name = strings.TrimSuffix(name, ".service")
			if i := strings.IndexByte(name, '@'); i >= 0 {
				name = name[:i]
			}
		default:
			return ""
		}
		// A launcher's name comes first (app-gnome-…, app-flatpak-…): the app id is what follows its dash.
		if i := strings.IndexByte(name, '-'); i >= 0 {
			name = name[i+1:]
		}
		if strings.Count(name, ".") < 1 {
			return ""
		}
		return name
	}
	return ""
}
