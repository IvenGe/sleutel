//go:build unix

// The marks of this run's commands in the tests that follow programs by their marks (follow_linux_test.go,
// run_darwin_test.go): an owner and job ids of this test process's own, made at run time, so that two runs of these
// tests at once (other people's runs of this package on a shared machine) never follow, count or end each other's
// programs, as two clients' commands never share an owner.
package shell

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"strings"
)

// testOwner is this run's owner mark: the process id and chance, sixteen hexadecimal digits as a client's own.
var testOwner = func() string {
	var b [4]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return fmt.Sprintf("%08x%s", uint32(os.Getpid()), hex.EncodeToString(b[:]))
}()

// testJob is a job id of this run's, its name first so that a failure still says which command it was.
func testJob(name string) string {
	return "j-" + name + "-" + testOwner
}

// otherOwner is an owner mark that is not this run's: every digit of it changed.
func otherOwner() string {
	return strings.Map(func(r rune) rune {
		const digits = "0123456789abcdef"
		return rune(digits[15-strings.IndexRune(digits, r)])
	}, testOwner)
}
