//go:build darwin

// The stop key of a Mac (DESIGN device-control §1.8, §6.4): Control+Option+Shift+Esc, registered with Carbon's
// RegisterEventHotKey on the application's event target, so that macOS hands the client its press wherever the person
// is, also when the server cannot be reached. It needs no grant of macOS's; it needs the main thread's event loop (Main).
package mac

import (
	"errors"
	"fmt"
	"sync"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/macos"
)

var (
	hotOnce sync.Once
	hotErr  error

	getApplicationEventTarget func() uintptr
	installEventHandler       func(target, handler uintptr, n uintptr, spec *eventTypeSpec, data uintptr, out *uintptr) int32
	registerEventHotKey       func(code, mods uint32, id hotKeyID, target uintptr, options uint32, out *uintptr) int32

	stopMu    sync.Mutex
	stopFuncs []func()
)

// eventTypeSpec is Carbon's EventTypeSpec: the class and the kind of the events a handler takes.
type eventTypeSpec struct{ Class, Kind uint32 }

// hotKeyID is Carbon's EventHotKeyID: a signature of the client's and a number.
type hotKeyID struct{ Signature, ID uint32 }

const (
	kEventClassKeyboard  = 'k'<<24 | 'e'<<16 | 'y'<<8 | 'b'
	kEventHotKeyPressed  = 5
	stopSignature        = 'S'<<24 | 'L'<<16 | 'T'<<8 | 'C'
	eventHotKeyExistsErr = -9878
)

func loadHot() error {
	hotOnce.Do(func() {
		hi, err := macos.Framework("/System/Library/Frameworks/Carbon.framework/Frameworks/HIToolbox.framework/HIToolbox")
		if err != nil {
			hotErr = err
			return
		}
		for name, f := range map[string]any{
			"GetApplicationEventTarget": &getApplicationEventTarget, "InstallEventHandler": &installEventHandler,
			"RegisterEventHotKey": &registerEventHotKey,
		} {
			if macos.Symbol(hi, name) == 0 {
				hotErr = errors.New(name + " is not in this macOS")
				return
			}
			purego.RegisterLibFunc(f, hi, name)
		}
	})
	return hotErr
}

// pressed is Carbon's handler of the stop key: every stop is called on a goroutine of its own, so that the main
// thread's event loop goes on at once.
var pressed = sync.OnceValue(func() uintptr {
	return purego.NewCallback(func(next, event, data uintptr) uintptr {
		stopMu.Lock()
		fs := append([]func(){}, stopFuncs...)
		stopMu.Unlock()
		for _, f := range fs {
			go f()
		}
		return 0
	})
})

// StopKey makes Control+Option+Shift+Esc the stop key: stop runs when it is pressed. It fails where the main thread
// runs no event loop, and where another program holds the key.
func StopKey(stop func()) error {
	if !Running() {
		return errNoMainThread
	}
	if err := loadHot(); err != nil {
		return err
	}
	var err error
	Sync(func() {
		target := getApplicationEventTarget()
		var handler, hot uintptr
		spec := eventTypeSpec{Class: kEventClassKeyboard, Kind: kEventHotKeyPressed}
		if st := installEventHandler(target, pressed(), 1, &spec, 0, &handler); st != 0 {
			err = fmt.Errorf("macOS did not take the stop key's handler (%d)", st)
			return
		}
		switch st := registerEventHotKey(StopKeyCode, StopKeyModifiers, hotKeyID{stopSignature, 1}, target, 0, &hot); {
		case st == eventHotKeyExistsErr:
			err = fmt.Errorf("another program holds %s", StopKeyName)
		case st != 0:
			err = fmt.Errorf("macOS did not take %s (%d)", StopKeyName, st)
		}
	})
	if err != nil {
		return err
	}
	stopMu.Lock()
	stopFuncs = append(stopFuncs, stop)
	stopMu.Unlock()
	return nil
}
