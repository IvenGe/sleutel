//go:build !linux && !darwin

// Only the Mac's bundle is swapped as a folder; on Windows, where the tests of that run too, by three renames.
package update

func swapDirs(a, b string) error { return swapByRenames(a, b) }
