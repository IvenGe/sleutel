//go:build darwin

// The take-over watch of a Mac (DESIGN device-control §1.8, §6.4): an active CGEventTap, under the Accessibility grant
// that input needs anyway (a listen-only tap would need Input Monitoring), made only while Sleutel acts and removed
// after: forum reports say that taking the Accessibility grant away while a tap is active can hang input, so it exists
// only for the seconds of a batch. It runs on a thread of its own with its own run loop, passes every event on as it
// came, and says when one is the person's (TapOf). Where macOS gives no tap, Watch gives no channel: the client cannot
// hear the person take over, and the agent then does not use the mouse and keyboard.
package mac

import (
	"os"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/macos"
)

var (
	tapOnce sync.Once
	tapErr  error

	cgEventTapCreate              func(tap, place, options uint32, mask uint64, callback, user uintptr) macos.Ref
	cgEventTapEnable              func(tap macos.Ref, on bool)
	cgEventGetIntegerValueField   func(ev uintptr, field uint32) int64
	cfMachPortCreateRunLoopSource func(alloc uintptr, port macos.Ref, order int) macos.Ref
	cfMachPortInvalidate          func(port macos.Ref)

	tapsMu sync.Mutex
	taps   = map[uintptr]*watch{}
	tapSeq uintptr
)

const (
	cgSessionEventTap        = 1
	cgHeadInsertEventTap     = 0
	cgEventTapOptionDefault  = 0 // an active tap: it may change events, and it passes these on unchanged
	cgEventSourceUnixProcess = 41
)

func loadTap() error {
	tapOnce.Do(func() {
		if tapErr = macos.Load(); tapErr != nil {
			return
		}
		cg, err := macos.Framework("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
		if err != nil {
			tapErr = err
			return
		}
		cf, err := macos.Framework("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
		if err != nil {
			tapErr = err
			return
		}
		for _, f := range []struct {
			lib  uintptr
			name string
			fn   any
		}{
			{cg, "CGEventTapCreate", &cgEventTapCreate}, {cg, "CGEventTapEnable", &cgEventTapEnable},
			{cg, "CGEventGetIntegerValueField", &cgEventGetIntegerValueField},
			{cf, "CFMachPortCreateRunLoopSource", &cfMachPortCreateRunLoopSource}, {cf, "CFMachPortInvalidate", &cfMachPortInvalidate},
		} {
			if macos.Symbol(f.lib, f.name) == 0 {
				tapErr = &missingFunc{f.name}
				return
			}
			purego.RegisterLibFunc(f.fn, f.lib, f.name)
		}
	})
	return tapErr
}

type missingFunc struct{ name string }

func (m *missingFunc) Error() string { return m.name + " is not in this macOS" }

// A watch is one tap while it lives.
type watch struct {
	tap    macos.Ref
	person chan struct{}
}

// heardTap is the tap's callback, one for every tap: it finds its watch by the number the tap was made with, passes
// the event on, and says when it is the person's.
var heardTap = sync.OnceValue(func() uintptr {
	self := os.Getpid()
	return purego.NewCallback(func(proxy uintptr, typ uint32, event uintptr, user uintptr) uintptr {
		tapsMu.Lock()
		w := taps[user]
		tapsMu.Unlock()
		if w == nil {
			return event
		}
		var pid int64
		if event != 0 && typ != evTapDisabledByTimeout && typ != evTapDisabledByUserInput {
			pid = cgEventGetIntegerValueField(event, cgEventSourceUnixProcess)
		}
		switch TapOf(typ, pid, self) {
		case TapEnable:
			cgEventTapEnable(w.tap, true)
		case TapPerson:
			select {
			case w.person <- struct{}{}:
			default:
			}
		}
		return event
	})
})

// Watcher hears the person take over the Mac's mouse and keyboard while Sleutel acts.
type Watcher struct{}

// Watch starts hearing the person take over: person gets a value at the first event of theirs from now on; stop ends
// the watch and removes the tap. Where macOS gives no tap (Accessibility not allowed), person is nil.
func (Watcher) Watch() (person <-chan struct{}, stop func()) {
	if loadTap() != nil {
		return nil, func() {}
	}
	out := make(chan struct{}, 1)
	ready := make(chan macos.RunLoop, 1)
	var ended atomic.Bool
	go func() {
		runtime.LockOSThread() // the tap's run loop is this thread's
		defer runtime.UnlockOSThread()
		rl, err := macos.CurrentRunLoop()
		if err != nil {
			ready <- 0
			return
		}
		tapsMu.Lock()
		tapSeq++
		id := tapSeq
		w := &watch{person: out}
		taps[id] = w
		tapsMu.Unlock()
		defer func() {
			tapsMu.Lock()
			delete(taps, id)
			tapsMu.Unlock()
		}()
		tap := cgEventTapCreate(cgSessionEventTap, cgHeadInsertEventTap, cgEventTapOptionDefault, TapMask(), heardTap(), id)
		if tap == 0 {
			ready <- 0
			return
		}
		w.tap = tap
		src := cfMachPortCreateRunLoopSource(0, tap, 0)
		if src == 0 {
			cfMachPortInvalidate(tap)
			macos.Release(tap)
			ready <- 0
			return
		}
		rl.Add(src)
		cgEventTapEnable(tap, true)
		ready <- rl
		for !ended.Load() { // in short runs: a Stop that comes before the loop runs is not lost
			rl.RunFor(0.25)
		}
		cgEventTapEnable(tap, false)
		cfMachPortInvalidate(tap)
		macos.Release(src)
		macos.Release(tap)
	}()
	rl := <-ready
	if rl == 0 {
		return nil, func() {}
	}
	var once sync.Once
	return out, func() {
		once.Do(func() {
			ended.Store(true)
			rl.Stop()
		})
	}
}
