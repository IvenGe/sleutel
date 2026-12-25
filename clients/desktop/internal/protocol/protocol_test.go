package protocol

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// The lists the client is built with are copies of clients/protocol, which the server, the page and the Kotlin client
// read too. A copy that differs from its original would make this client decide by other rules than the others.
func TestTheCopiesAreTheSharedFiles(t *testing.T) {
	for _, name := range Names {
		want, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", name))
		if err != nil {
			t.Fatal(err)
		}
		got, err := Files.ReadFile(name)
		if err != nil {
			t.Fatalf("%s is not built in: %v", name, err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s differs from clients/protocol/%s: run go generate ./internal/protocol", name, name)
		}
	}
}

func TestEveryListReads(t *testing.T) {
	if len(Risk().Reasons) != 8 || len(Redact().Patterns) == 0 || len(RunsAnything().Refuse["posix"]) == 0 || len(Terminals()["linux"]) == 0 {
		t.Fatal("a list is empty")
	}
}
