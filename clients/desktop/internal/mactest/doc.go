// Package mactest makes what the tests that need a Mac use (the build tag mactest, run on macos-latest by
// clients/ci/macos-tests.yml): AppKit's event loop on the test binary's main thread, as the client runs it, and a test
// window of one colour at a place of the screen with a text view that keeps what is typed into it. Without the tag it
// holds nothing, and no release can hold it.
package mactest
