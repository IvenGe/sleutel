//go:build darwin

// CoreFoundation's values read into Go's (DESIGN device-control §6.4): the window list, the session's dictionary and
// a bundle's identifier come from CoreGraphics and CoreFoundation as CFArray, CFDictionary, CFString, CFNumber and
// CFBoolean, and the Mac client decides on Go's values in pure functions (internal/screen). Also the run loop and the
// bundles a few calls need.
package macos

import (
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
)

var (
	readOnce sync.Once
	readErr  error

	cfArrayGetTypeID, cfDictionaryGetTypeID, cfStringGetTypeID, cfNumberGetTypeID, cfBooleanGetTypeID func() uintptr

	cfArrayGetCount                   func(a Ref) int
	cfArrayGetValueAtIndex            func(a Ref, i int) Ref
	cfDictionaryGetCount              func(d Ref) int
	cfDictionaryGetKeysAndValues      func(d Ref, keys, values unsafe.Pointer)
	cfStringGetLength                 func(s Ref) int
	cfStringGetMaximumSizeForEncoding func(n int, encoding uint32) int
	cfStringGetCString                func(s Ref, buf unsafe.Pointer, size int, encoding uint32) uint8
	cfNumberGetValue                  func(n Ref, typ int, out unsafe.Pointer) uint8
	cfNumberIsFloatType               func(n Ref) uint8
	cfBooleanGetValue                 func(b Ref) uint8
	cfRetain                          func(r Ref) Ref

	cfURLCreateFromFileSystemRepresentation func(alloc uintptr, path *byte, n int, dir uint8) Ref
	cfBundleCreate                          func(alloc uintptr, url Ref) Ref
	cfBundleGetIdentifier                   func(b Ref) Ref

	cfRunLoopGetCurrent func() uintptr
	cfRunLoopRun        func()
	cfRunLoopStop       func(rl uintptr)
	cfRunLoopAddSource  func(rl uintptr, src Ref, mode Ref)
	cfRunLoopWakeUp     func(rl uintptr)
	cfRunLoopRunInMode  func(mode Ref, seconds float64, returnAfterSource bool) int32

	kCFRunLoopCommonModes, kCFRunLoopDefaultMode Ref
)

const (
	kCFNumberSInt64Type  = 4
	kCFNumberFloat64Type = 6
)

// loadRead opens what reading values needs, once.
func loadRead() error {
	if err := Load(); err != nil {
		return err
	}
	readOnce.Do(func() {
		for name, f := range map[string]any{
			"CFArrayGetTypeID": &cfArrayGetTypeID, "CFDictionaryGetTypeID": &cfDictionaryGetTypeID, "CFStringGetTypeID": &cfStringGetTypeID,
			"CFNumberGetTypeID": &cfNumberGetTypeID, "CFBooleanGetTypeID": &cfBooleanGetTypeID,
			"CFArrayGetCount": &cfArrayGetCount, "CFArrayGetValueAtIndex": &cfArrayGetValueAtIndex,
			"CFDictionaryGetCount": &cfDictionaryGetCount, "CFDictionaryGetKeysAndValues": &cfDictionaryGetKeysAndValues,
			"CFStringGetLength": &cfStringGetLength, "CFStringGetMaximumSizeForEncoding": &cfStringGetMaximumSizeForEncoding,
			"CFStringGetCString": &cfStringGetCString, "CFNumberGetValue": &cfNumberGetValue, "CFNumberIsFloatType": &cfNumberIsFloatType,
			"CFBooleanGetValue": &cfBooleanGetValue, "CFRetain": &cfRetain,
			"CFURLCreateFromFileSystemRepresentation": &cfURLCreateFromFileSystemRepresentation,
			"CFBundleCreate": &cfBundleCreate, "CFBundleGetIdentifier": &cfBundleGetIdentifier,
			"CFRunLoopGetCurrent": &cfRunLoopGetCurrent, "CFRunLoopRun": &cfRunLoopRun, "CFRunLoopStop": &cfRunLoopStop,
			"CFRunLoopAddSource": &cfRunLoopAddSource, "CFRunLoopWakeUp": &cfRunLoopWakeUp, "CFRunLoopRunInMode": &cfRunLoopRunInMode,
		} {
			if Symbol(cf, name) == 0 {
				readErr = &missing{name}
				return
			}
			purego.RegisterLibFunc(f, cf, name)
		}
		if kCFRunLoopCommonModes, readErr = Constant(cf, "kCFRunLoopCommonModes"); readErr != nil {
			return
		}
		kCFRunLoopDefaultMode, readErr = Constant(cf, "kCFRunLoopDefaultMode")
	})
	return readErr
}

type missing struct{ name string }

func (m *missing) Error() string { return m.name + " is not in this macOS" }

// Value reads a CoreFoundation value into Go's: a CFString as a string, a CFNumber as an int64 (or a float64 when it
// holds a fraction), a CFBoolean as a bool, a CFArray as a []any and a CFDictionary with string keys as a
// map[string]any, each part read the same way; nil for 0 and for a value of another type. The value is not released.
func Value(r Ref) any {
	if r == 0 || loadRead() != nil {
		return nil
	}
	switch cfGetTypeID(r) {
	case cfStringGetTypeID():
		return GoString(r)
	case cfNumberGetTypeID():
		if cfNumberIsFloatType(r) != 0 {
			var f float64
			cfNumberGetValue(r, kCFNumberFloat64Type, unsafe.Pointer(&f))
			return f
		}
		var n int64
		cfNumberGetValue(r, kCFNumberSInt64Type, unsafe.Pointer(&n))
		return n
	case cfBooleanGetTypeID():
		return cfBooleanGetValue(r) != 0
	case cfArrayGetTypeID():
		n := cfArrayGetCount(r)
		out := make([]any, 0, n)
		for i := 0; i < n; i++ {
			out = append(out, Value(cfArrayGetValueAtIndex(r, i)))
		}
		return out
	case cfDictionaryGetTypeID():
		n := cfDictionaryGetCount(r)
		out := make(map[string]any, n)
		if n == 0 {
			return out
		}
		keys, values := make([]Ref, n), make([]Ref, n)
		cfDictionaryGetKeysAndValues(r, unsafe.Pointer(&keys[0]), unsafe.Pointer(&values[0]))
		for i := range keys {
			if k, ok := Value(keys[i]).(string); ok {
				out[k] = Value(values[i])
			}
		}
		return out
	}
	return nil
}

// Dicts reads a CFArray of dictionaries (the window list) into Go's; a part that is no dictionary is left out.
func Dicts(r Ref) []map[string]any {
	list, _ := Value(r).([]any)
	out := make([]map[string]any, 0, len(list))
	for _, v := range list {
		if m, ok := v.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

// GoString reads a CFString; empty for a value that is none.
func GoString(r Ref) string {
	if r == 0 || loadRead() != nil || cfGetTypeID(r) != cfStringGetTypeID() {
		return ""
	}
	size := cfStringGetMaximumSizeForEncoding(cfStringGetLength(r), kCFStringEncodingUTF8) + 1
	buf := make([]byte, size)
	if cfStringGetCString(r, unsafe.Pointer(&buf[0]), size, kCFStringEncodingUTF8) == 0 {
		return ""
	}
	for i, b := range buf {
		if b == 0 {
			return string(buf[:i])
		}
	}
	return string(buf)
}

// BundleID is the identifier of the app bundle at a path (/Applications/iTerm.app), empty where it has none.
func BundleID(app string) string {
	if loadRead() != nil || app == "" {
		return ""
	}
	p := []byte(app)
	url := cfURLCreateFromFileSystemRepresentation(0, &p[0], len(p), 1)
	if url == 0 {
		return ""
	}
	defer Release(url)
	b := cfBundleCreate(0, url)
	if b == 0 {
		return ""
	}
	defer Release(b)
	return GoString(cfBundleGetIdentifier(b))
}

// A RunLoop is a thread's CFRunLoop, for the sources that deliver on one (an event tap's).
type RunLoop uintptr

// CurrentRunLoop is the run loop of the calling thread; its goroutine must stay on that thread.
func CurrentRunLoop() (RunLoop, error) {
	if err := loadRead(); err != nil {
		return 0, err
	}
	return RunLoop(cfRunLoopGetCurrent()), nil
}

// Add puts a source on the run loop in its common modes.
func (rl RunLoop) Add(src Ref) { cfRunLoopAddSource(uintptr(rl), src, kCFRunLoopCommonModes) }

// Run runs the run loop on the calling thread until Stop.
func (rl RunLoop) Run() { cfRunLoopRun() }

// RunFor runs the run loop on the calling thread for at most seconds, or until Stop.
func (rl RunLoop) RunFor(seconds float64) { cfRunLoopRunInMode(kCFRunLoopDefaultMode, seconds, false) }

// Stop ends Run, from any thread.
func (rl RunLoop) Stop() {
	cfRunLoopStop(uintptr(rl))
	cfRunLoopWakeUp(uintptr(rl))
}
