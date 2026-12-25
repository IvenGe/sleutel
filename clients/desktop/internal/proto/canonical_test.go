package proto

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTheCanonicalTextsOfTheVectorsAndTheSignaturesNodeMade(t *testing.T) {
	var v struct {
		Request []struct {
			Name, Origin, Device, Method, Path, Nonce, Run, Body, BodySha256, Text, Key, Sig string
			Time                                                                             int64
		}
		Pair   []struct{ Name, Origin, Code, Key, Text, Sig string }
		Rotate []struct{ Name, Origin, Device, Key, Text, Sig string }
		Check  []struct{ Key, Check string }
		Code   []struct{ Typed, Code, Shown string }
	}
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "canonical.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	for _, c := range v.Request {
		if got := BodySha([]byte(c.Body)); got != c.BodySha256 {
			t.Errorf("%s: sha %s", c.Name, got)
		}
		got := RequestText(c.Origin, c.Device, c.Method, c.Path, c.Time, c.Nonce, c.Run, c.BodySha256)
		if got != c.Text {
			t.Errorf("%s: text %q", c.Name, got)
		}
		if !Verify(c.Key, c.Text, c.Sig) {
			t.Errorf("%s: Node's signature does not verify", c.Name)
		}
		if Verify(c.Key, c.Text+"x", c.Sig) {
			t.Errorf("%s: another text verifies", c.Name)
		}
	}
	for _, c := range v.Pair {
		if got := PairText(c.Origin, c.Code, c.Key); got != c.Text || !Verify(c.Key, c.Text, c.Sig) {
			t.Errorf("%s: %q", c.Name, got)
		}
	}
	for _, c := range v.Rotate {
		if got := RotateText(c.Origin, c.Device, c.Key); got != c.Text || !Verify(c.Key, c.Text, c.Sig) {
			t.Errorf("%s: %q", c.Name, got)
		}
	}
	for _, c := range v.Check {
		if got, err := CheckCode(c.Key); err != nil || got != c.Check {
			t.Errorf("check of %s: %s %v", c.Key[:20], got, err)
		}
	}
	for _, c := range v.Code {
		if got := NormalCode(c.Typed); got != c.Code {
			t.Errorf("%q: %q, want %q", c.Typed, got, c.Code)
		}
		if c.Code != "" && ShownCode(c.Code) != c.Shown {
			t.Errorf("%q shown %q", c.Code, ShownCode(c.Code))
		}
	}
	if ShowCheck("482913") != "482 913" {
		t.Error("a check code is shown in two groups of three")
	}
}

func TestAKeyOfThisClientSignsAsTheServerReads(t *testing.T) {
	k, err := NewKey()
	if err != nil {
		t.Fatal(err)
	}
	pub := k.Public()
	der, err := base64.StdEncoding.DecodeString(pub)
	if err != nil || base64.StdEncoding.EncodeToString(der) != pub || !strings.HasPrefix(pub, "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE") {
		t.Fatalf("an SPKI of a P-256 key, in standard base64 with padding: %s", pub)
	}
	sig, err := k.Sign("SLEUTEL-CLIENT-2\nabc")
	if err != nil || strings.ContainsAny(sig, "+/=") {
		t.Fatalf("base64url without padding: %q %v", sig, err)
	}
	if !Verify(pub, "SLEUTEL-CLIENT-2\nabc", sig) || Verify(pub, "SLEUTEL-CLIENT-2\nabd", sig) {
		t.Error("the signature holds for its text only")
	}
	back, err := ParseKey(k.Marshal())
	if err != nil || back.Public() != pub {
		t.Errorf("a key read back is the same key: %v", err)
	}
}

func TestOriginsAndPairingLinks(t *testing.T) {
	for in, want := range map[string]string{
		"https://Sleutel.Example.org/":      "https://sleutel.example.org",
		"https://sleutel.example.org:443":   "https://sleutel.example.org",
		"http://127.0.0.1:8787":             "http://127.0.0.1:8787",
		"http://127.0.0.1:80/":              "http://127.0.0.1",
		"sleutel.example.org":               "https://sleutel.example.org",
		" https://sleutel.example.org/x?y ": "https://sleutel.example.org",
	} {
		if got, err := OriginOf(in); err != nil || got != want {
			t.Errorf("%q: %q %v", in, got, err)
		}
	}
	for _, bad := range []string{"", "ftp://x", "https://", "https://user:pw@host", "javascript:alert(1)"} {
		if _, err := OriginOf(bad); err == nil {
			t.Errorf("%q is no address of Sleutel", bad)
		}
	}
	origin, code, err := ParseLink("https://sleutel.example.org/#pair=k7q4-m2xd")
	if err != nil || origin != "https://sleutel.example.org" || code != "K7Q4M2XD" {
		t.Errorf("%q %q %v", origin, code, err)
	}
	if _, _, err := ParseLink("https://sleutel.example.org/"); err == nil {
		t.Error("a link without a code")
	}
}
