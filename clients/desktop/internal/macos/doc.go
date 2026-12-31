// Package macos is the Mac client's way into macOS's frameworks without cgo (DESIGN device-control §6.1, §6.4): it
// opens a framework with purego's dlopen, reads its constants, and makes and reads the CoreFoundation values the
// Security, ServiceManagement and CoreGraphics functions take and give (strings, data, dictionaries, booleans), and
// releases them. Every call is in a *_darwin.go file; on other systems the package is empty. What the client decides
// with these calls is decided in pure functions elsewhere (internal/store, internal/shell, internal/app).
package macos
