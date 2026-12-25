package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func cmd(t *testing.T, args ...string) (string, error) {
	t.Helper()
	var out bytes.Buffer
	err := runArgs(args, &out)
	return out.String(), err
}

func release(t *testing.T) (dir, key, pub string) {
	dir = t.TempDir()
	key = filepath.Join(dir, "release.key")
	out, err := cmd(t, "keygen", key)
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(out, "\n") {
		if p, ok := strings.CutPrefix(line, "Public key: "); ok {
			pub = p
		}
	}
	if pub == "" {
		t.Fatalf("no public key in %q", out)
	}
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), []byte("the program"), 0o644)
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-arm64.tar.gz"), []byte("the other program"), 0o644)
	return dir, key, pub
}

func TestKeygenSignAndVerifyTheManifest(t *testing.T) {
	dir, key, pub := release(t)
	if fi, err := os.Stat(key); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("the private half only for its owner: %v", fi)
	}
	if _, err := cmd(t, "keygen", key); err == nil {
		t.Error("keygen never writes over a key")
	}
	m := filepath.Join(dir, "manifest.json")
	if _, err := cmd(t, "manifest", "0.1.0", "2027-01-10", m, filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), filepath.Join(dir, "sleutel-client-linux-arm64.tar.gz")); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(m)
	sum := sha256.Sum256([]byte("the program"))
	if !strings.Contains(string(b), `"version": "0.1.0"`) || !strings.Contains(string(b), `"sleutel-client-linux-amd64.tar.gz": "`+hex.EncodeToString(sum[:])+`"`) {
		t.Errorf("%s", b)
	}
	if _, err := cmd(t, "sign", key, m); err != nil {
		t.Fatal(err)
	}
	if out, err := cmd(t, "verify", pub, m); err != nil || !strings.Contains(out, "signed by the release key") {
		t.Fatalf("%q %v", out, err)
	}
	if out, err := cmd(t, "verify", pub, m, "--files"); err != nil || !strings.Contains(out, "2 files match") {
		t.Fatalf("%q %v", out, err)
	}
}

func TestAChangedByteFails(t *testing.T) {
	dir, key, pub := release(t)
	m := filepath.Join(dir, "manifest.json")
	cmd(t, "manifest", "0.1.0", "2027-01-10", m, filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"))
	cmd(t, "sign", key, m)
	b, _ := os.ReadFile(m)
	os.WriteFile(m, bytes.Replace(b, []byte("0.1.0"), []byte("0.1.1"), 1), 0o644)
	if _, err := cmd(t, "verify", pub, m); err == nil {
		t.Error("a changed manifest does not verify")
	}
	os.WriteFile(m, b, 0o644)
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), []byte("another program"), 0o644)
	if _, err := cmd(t, "verify", pub, m); err != nil {
		t.Errorf("the manifest itself still verifies: %v", err)
	}
	if _, err := cmd(t, "verify", pub, m, "--files"); err == nil {
		t.Error("a file whose sum differs fails")
	}
	_, _, other := release(t)
	if _, err := cmd(t, "verify", other, m); err == nil {
		t.Error("another key's verify fails")
	}
}

func TestOnlyAManifestIsSigned(t *testing.T) {
	dir, key, _ := release(t)
	for name, body := range map[string]string{
		"no version":    `{"released":"2027-01-10","files":{"a":"` + strings.Repeat("0", 64) + `"}}`,
		"a bad version": `{"version":"1.0","released":"2027-01-10","files":{"a":"` + strings.Repeat("0", 64) + `"}}`,
		"no files":      `{"version":"0.1.0","released":"2027-01-10","files":{}}`,
		"a bad sum":     `{"version":"0.1.0","released":"2027-01-10","files":{"a":"xyz"}}`,
		"a path":        `{"version":"0.1.0","released":"2027-01-10","files":{"../a":"` + strings.Repeat("0", 64) + `"}}`,
	} {
		m := filepath.Join(dir, "m.json")
		os.WriteFile(m, []byte(body), 0o644)
		if _, err := cmd(t, "sign", key, m); err == nil {
			t.Errorf("%s was signed", name)
		}
	}
}
