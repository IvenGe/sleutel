//go:build darwin

// The Mac client's notifications (DESIGN device-control §1.8): through UNUserNotificationCenter, which macOS offers to
// an app in its bundle, once the person allowed them when macOS asked (the first start asks). Where macOS gives no
// such centre (a program run outside its app) or the person did not allow them, a notification goes where the client
// sent it before, and the Terms page says that macOS shows none.
package mac

import (
	"fmt"
	"strings"
	"sync/atomic"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/macos"
	"sleutel/client/internal/ui"
)

var (
	selMainBundle         = objc.RegisterName("mainBundle")
	selBundleIdentifier   = objc.RegisterName("bundleIdentifier")
	selBundlePath         = objc.RegisterName("bundlePath")
	selCurrentCenter      = objc.RegisterName("currentNotificationCenter")
	selRequestAuth        = objc.RegisterName("requestAuthorizationWithOptions:completionHandler:")
	selSetBody            = objc.RegisterName("setBody:")
	selInit               = objc.RegisterName("init")
	selRequestWithID      = objc.RegisterName("requestWithIdentifier:content:trigger:")
	selAddRequest         = objc.RegisterName("addNotificationRequest:withCompletionHandler:")
	userNotificationsPath = "/System/Library/Frameworks/UserNotifications.framework/UserNotifications"
)

// unAlert and unSound are UNAuthorizationOptionAlert and UNAuthorizationOptionSound.
const unAlert, unSound = 1 << 2, 1 << 1

// Notes shows the client's notifications as macOS's; Else gets them where macOS shows none.
type Notes struct {
	Else     ui.Notifier
	center   objc.ID
	allowed  atomic.Bool
	answered atomic.Bool
	seq      atomic.Int64
}

// NewNotes asks macOS for its notifications, once: macOS asks the person itself the first time.
func NewNotes(other ui.Notifier) *Notes {
	n := &Notes{Else: other}
	if loadApp() != nil {
		return n
	}
	if _, err := macos.Framework(userNotificationsPath); err != nil {
		return n
	}
	// UNUserNotificationCenter stops a program that is not in an app's bundle: ask only from Sleutel client.app.
	b := objc.ID(objc.GetClass("NSBundle")).Send(selMainBundle)
	if b == 0 || b.Send(selBundleIdentifier) == 0 || !strings.HasSuffix(macos.GoString(macos.Ref(b.Send(selBundlePath))), ".app") {
		return n
	}
	n.center = objc.ID(objc.GetClass("UNUserNotificationCenter")).Send(selCurrentCenter)
	if n.center == 0 {
		return n
	}
	done := objc.NewBlock(func(_ objc.Block, granted bool, _ objc.ID) {
		n.allowed.Store(granted)
		n.answered.Store(true)
	})
	n.center.Send(selRequestAuth, uint(unAlert|unSound), done)
	return n
}

// Shown says whether macOS shows the client's notifications.
func (n *Notes) Shown() bool { return n.center != 0 && n.allowed.Load() }

// Off says whether macOS shows none of them: it gave no centre, or the person did not allow them when it asked.
func (n *Notes) Off() bool { return n.center == 0 || (n.answered.Load() && !n.allowed.Load()) }

// Notify shows a notification, and gives it to Else as well (the terminal the client may run in).
func (n *Notes) Notify(text string) {
	if n.Else != nil {
		n.Else.Notify(text)
	}
	if !n.Shown() {
		return
	}
	title, body := NoteOf(text)
	content := objc.ID(objc.GetClass("UNMutableNotificationContent")).Send(selAlloc).Send(selInit)
	if content == 0 {
		return
	}
	content.Send(selSetTitle, nsString(title))
	content.Send(selSetBody, nsString(body))
	id := fmt.Sprintf("sleutel-client-%d", n.seq.Add(1))
	req := objc.ID(objc.GetClass("UNNotificationRequest")).Send(selRequestWithID, nsString(id), content, objc.ID(0))
	content.Send(selRelease)
	if req != 0 {
		n.center.Send(selAddRequest, req, objc.ID(0))
	}
}

// Status is the menu-bar item's: nothing here.
func (n *Notes) Status(string) {}
