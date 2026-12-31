//go:build darwin

// CoreFoundation through purego: the values the Mac client hands the Security and ServiceManagement frameworks.
package macos

import (
	"errors"
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
)

// A Ref is a CoreFoundation object (CFTypeRef); 0 is none.
type Ref uintptr

const (
	kCFStringEncodingUTF8 = 0x08000100
	rtld                  = purego.RTLD_NOW | purego.RTLD_GLOBAL
)

var (
	loadOnce sync.Once
	loadErr  error
	cf       uintptr

	cfStringCreateWithBytes   func(alloc uintptr, bytes *byte, n int, encoding uint32, external bool) Ref
	cfDataCreate              func(alloc uintptr, bytes *byte, n int) Ref
	cfDataGetLength           func(d Ref) int
	cfDataGetBytePtr          func(d Ref) *byte
	cfDictionaryCreateMutable func(alloc uintptr, capacity int, keys, values uintptr) Ref
	cfDictionarySetValue      func(d Ref, key, value Ref)
	cfRelease                 func(r Ref)
	cfGetTypeID               func(r Ref) uintptr
	cfDataGetTypeID           func() uintptr

	kCFBooleanTrue, kCFBooleanFalse Ref
	keyCallBacks, valueCallBacks    uintptr
)

// Framework opens a framework of the system by its path.
func Framework(path string) (uintptr, error) { return purego.Dlopen(path, rtld) }

// Constant reads a constant a framework exports (a CFStringRef or CFBooleanRef global): the value at its symbol.
func Constant(lib uintptr, name string) (Ref, error) {
	addr, err := purego.Dlsym(lib, name)
	if err != nil || addr == 0 {
		return 0, errors.New(name + " is not in this macOS")
	}
	p := *(*unsafe.Pointer)(unsafe.Pointer(&addr)) // the symbol's address, as a pointer to the global it names
	return *(*Ref)(p), nil
}

// Symbol gives the address of a symbol a framework exports, 0 when it has none (a function newer than this macOS).
func Symbol(lib uintptr, name string) uintptr {
	addr, err := purego.Dlsym(lib, name)
	if err != nil {
		return 0
	}
	return addr
}

// Load opens CoreFoundation once; every function here needs it.
func Load() error {
	loadOnce.Do(func() {
		cf, loadErr = Framework("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
		if loadErr != nil {
			return
		}
		purego.RegisterLibFunc(&cfStringCreateWithBytes, cf, "CFStringCreateWithBytes")
		purego.RegisterLibFunc(&cfDataCreate, cf, "CFDataCreate")
		purego.RegisterLibFunc(&cfDataGetLength, cf, "CFDataGetLength")
		purego.RegisterLibFunc(&cfDataGetBytePtr, cf, "CFDataGetBytePtr")
		purego.RegisterLibFunc(&cfDictionaryCreateMutable, cf, "CFDictionaryCreateMutable")
		purego.RegisterLibFunc(&cfDictionarySetValue, cf, "CFDictionarySetValue")
		purego.RegisterLibFunc(&cfRelease, cf, "CFRelease")
		purego.RegisterLibFunc(&cfGetTypeID, cf, "CFGetTypeID")
		purego.RegisterLibFunc(&cfDataGetTypeID, cf, "CFDataGetTypeID")
		if kCFBooleanTrue, loadErr = Constant(cf, "kCFBooleanTrue"); loadErr != nil {
			return
		}
		if kCFBooleanFalse, loadErr = Constant(cf, "kCFBooleanFalse"); loadErr != nil {
			return
		}
		// The callbacks are structs the dictionary is given by their address.
		keyCallBacks = Symbol(cf, "kCFTypeDictionaryKeyCallBacks")
		valueCallBacks = Symbol(cf, "kCFTypeDictionaryValueCallBacks")
		if keyCallBacks == 0 || valueCallBacks == 0 {
			loadErr = errors.New("CoreFoundation has no dictionary callbacks")
		}
	})
	return loadErr
}

// String makes a CFString; the caller releases it.
func String(s string) Ref {
	b := []byte(s)
	if len(b) == 0 {
		b = []byte{0}
		return cfStringCreateWithBytes(0, &b[0], 0, kCFStringEncodingUTF8, false)
	}
	return cfStringCreateWithBytes(0, &b[0], len(b), kCFStringEncodingUTF8, false)
}

// Data makes a CFData of a copy of b; the caller releases it.
func Data(b []byte) Ref {
	if len(b) == 0 {
		z := []byte{0}
		return cfDataCreate(0, &z[0], 0)
	}
	return cfDataCreate(0, &b[0], len(b))
}

// Bool is kCFBooleanTrue or kCFBooleanFalse (never released).
func Bool(v bool) Ref {
	if v {
		return kCFBooleanTrue
	}
	return kCFBooleanFalse
}

// Bytes copies the bytes of a CFData; nil for a value that is no CFData.
func Bytes(d Ref) []byte {
	if d == 0 || cfGetTypeID(d) != cfDataGetTypeID() {
		return nil
	}
	n := cfDataGetLength(d)
	if n == 0 {
		return []byte{}
	}
	return append([]byte{}, unsafe.Slice(cfDataGetBytePtr(d), n)...)
}

// Dict makes a CFMutableDictionary of keys and values the caller made; the dictionary keeps its own references, so
// the caller may release them after. The caller releases the dictionary.
func Dict(kv map[Ref]Ref) Ref {
	d := cfDictionaryCreateMutable(0, len(kv), keyCallBacks, valueCallBacks)
	for k, v := range kv {
		cfDictionarySetValue(d, k, v)
	}
	return d
}

// Release releases a value made here (not a constant).
func Release(r Ref) {
	if r != 0 {
		cfRelease(r)
	}
}
