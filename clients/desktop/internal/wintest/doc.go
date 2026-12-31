// Package wintest makes the test windows of the tests that need Windows (the build tag wintest, run on windows-latest
// by clients/ci/windows-tests.yml): a window of one colour at a place of the screen that writes down the clicks, the
// characters and the keys it gets. Without the tag it holds nothing, and no release can hold it.
package wintest
