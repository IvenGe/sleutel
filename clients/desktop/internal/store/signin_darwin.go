//go:build darwin

// The Mac client's start at sign-in (§6.4): SMAppService.mainApp of the ServiceManagement framework (macOS 13 and
// later), through purego's Objective-C runtime. What it is told is SignInChange (macstore.go); macOS shows the person
// "Background Items Added", and they can switch it off in System Settings › General › Login Items & Extensions.
package store

import (
	"errors"
	"os"
	"sync"

	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/app"
	"sleutel/client/internal/macos"
)

var (
	smOnce sync.Once
	smErr  error
)

// mainApp gives SMAppService.mainApp, the start at sign-in of the app the client runs as.
func mainApp() (objc.ID, error) {
	smOnce.Do(func() {
		_, smErr = macos.Framework("/System/Library/Frameworks/ServiceManagement.framework/ServiceManagement")
	})
	if smErr != nil {
		return 0, smErr
	}
	exe, _ := os.Executable()
	if _, ok := app.BundleOf(exe); !ok {
		return 0, errors.New(SignInText(SignInNotFound))
	}
	cls := objc.GetClass("SMAppService")
	if cls == 0 {
		return 0, errors.New("this macOS has no SMAppService")
	}
	return objc.ID(cls).Send(objc.RegisterName("mainAppService")), nil
}

// SignInStatus says how the start at sign-in stands now (SignInNotRegistered … SignInNotFound).
func SignInStatus() int {
	svc, err := mainApp()
	if err != nil {
		return SignInNotFound
	}
	return int(objc.Send[int](svc, objc.RegisterName("status")))
}

// SetStartAtSignIn registers or unregisters the client's start at sign-in, as Start the client when I sign in says (the
// same call as on Windows). A start that waits for the person, or a client that is no app bundle, is said by the Terms
// page (SignInText(SignInStatus())).
func SetStartAtSignIn(_ Paths, on bool) error {
	svc, err := mainApp()
	if err != nil {
		return nil // a client that is no app bundle starts at sign-in for nobody; the Terms page says so
	}
	register, unregister := SignInChange(int(objc.Send[int](svc, objc.RegisterName("status"))), on)
	var nsErr objc.ID
	switch {
	case register:
		if !objc.Send[bool](svc, objc.RegisterName("registerAndReturnError:"), &nsErr) {
			return errors.New("macOS did not let Sleutel client start when you sign in: " + description(nsErr))
		}
	case unregister:
		if !objc.Send[bool](svc, objc.RegisterName("unregisterAndReturnError:"), &nsErr) {
			return errors.New("macOS did not stop Sleutel client from starting when you sign in: " + description(nsErr))
		}
	}
	return nil
}

// description is an NSError's localizedDescription.
func description(e objc.ID) string {
	if e == 0 {
		return "no reason was given"
	}
	s := e.Send(objc.RegisterName("localizedDescription"))
	if s == 0 {
		return "no reason was given"
	}
	return objc.Send[string](s, objc.RegisterName("UTF8String"))
}
