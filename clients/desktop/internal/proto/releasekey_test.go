package proto

import (
	"crypto/ed25519"
	"encoding/base64"
	"testing"
)

func TestTheReleaseKeyIsAPublicKeyOrNone(t *testing.T) {
	if ReleaseKey == "" {
		return
	}
	b, err := base64.StdEncoding.DecodeString(ReleaseKey)
	if err != nil || len(b) != ed25519.PublicKeySize {
		t.Fatal("ReleaseKey is the base64 of a 32-byte Ed25519 public key, as sleutel-sign keygen prints it")
	}
}
