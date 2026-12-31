//go:build darwin

// The main thread of the Mac client (DESIGN device-control §6.4): AppKit's windows, the frame and Carbon's stop key
// live on the process's first thread, and macOS hands them their events only while that thread runs the application's
// event loop. Main runs NSApplication there (an accessory app: no Dock icon, as LSUIElement says) and the client on
// another goroutine; OnMain and Sync hand a piece of work to the main thread through libdispatch's main queue.
package mac

import (
	"errors"
	"os"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"

	"sleutel/client/internal/macos"
)

var (
	appOnce sync.Once
	appErr  error
	running atomic.Bool // the main thread runs NSApplication's event loop

	dispatchAsyncF func(queue, ctx, work uintptr)
	pthreadMainNP  func() int32
	mainQueue      uintptr
	trampoline     uintptr

	workMu sync.Mutex
	work   []func()
)

// The selectors the main thread sends.
var (
	selSharedApplication   = objc.RegisterName("sharedApplication")
	selSetActivationPolicy = objc.RegisterName("setActivationPolicy:")
	selRun                 = objc.RegisterName("run")
	selFinishLaunching     = objc.RegisterName("finishLaunching")
	nsApplicationAccessory = 1 // NSApplicationActivationPolicyAccessory
	errNoMainThread        = errors.New("the client's main thread does not run its windows")
	appKitPath             = "/System/Library/Frameworks/AppKit.framework/AppKit"
	libSystemPath          = "/usr/lib/libSystem.B.dylib"
	mainQueueSymbol        = "_dispatch_main_q"
)

// loadApp opens AppKit and libdispatch's main queue once.
func loadApp() error {
	appOnce.Do(func() {
		if _, appErr = macos.Framework(appKitPath); appErr != nil {
			return
		}
		sys, err := macos.Framework(libSystemPath)
		if err != nil {
			appErr = err
			return
		}
		if mainQueue = macos.Symbol(sys, mainQueueSymbol); mainQueue == 0 || macos.Symbol(sys, "dispatch_async_f") == 0 {
			appErr = errors.New("libdispatch has no main queue")
			return
		}
		purego.RegisterLibFunc(&dispatchAsyncF, sys, "dispatch_async_f")
		purego.RegisterLibFunc(&pthreadMainNP, sys, "pthread_main_np")
		trampoline = purego.NewCallback(func(uintptr) {
			workMu.Lock()
			todo := work
			work = nil
			workMu.Unlock()
			for _, fn := range todo {
				fn()
			}
		})
	})
	return appErr
}

// Main runs the client: AppKit's event loop on this, the process's first thread (main_darwin.go keeps the main
// goroutine on it), and run on a goroutine of its own; the process ends when run returns. Where AppKit cannot be
// opened, run runs here and nothing of the client's own windows, frame or stop key is there.
func Main(run func()) {
	runtime.LockOSThread()
	if loadApp() != nil {
		run()
		return
	}
	app := objc.ID(objc.GetClass("NSApplication")).Send(selSharedApplication)
	if app == 0 {
		run()
		return
	}
	app.Send(selSetActivationPolicy, nsApplicationAccessory)
	app.Send(selFinishLaunching)
	running.Store(true)
	go func() {
		run()
		os.Exit(0)
	}()
	app.Send(selRun)
}

// Running says whether the main thread runs the application's event loop: the client's own windows, its frame and its
// stop key need it.
func Running() bool { return running.Load() }

// onMainThread says whether the calling goroutine is on the main thread now (work queued from there would wait for
// itself).
func onMainThread() bool { return pthreadMainNP != nil && pthreadMainNP() == 1 }

// OnMain runs fn on the main thread, after what is queued there; where no event loop runs, or on the main thread
// itself, on the calling goroutine.
func OnMain(fn func()) {
	if !running.Load() || onMainThread() {
		fn()
		return
	}
	workMu.Lock()
	work = append(work, fn)
	workMu.Unlock()
	dispatchAsyncF(mainQueue, 0, trampoline)
}

// Sync runs fn on the main thread and waits for it.
func Sync(fn func()) {
	done := make(chan struct{})
	OnMain(func() {
		defer close(done)
		fn()
	})
	<-done
}
