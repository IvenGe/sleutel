package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"os"
	"path/filepath"
	"regexp"
	"sort"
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
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), tarGz(t, map[string]string{"sleutel-client-linux-amd64/": "", "sleutel-client-linux-amd64/sleutel-client": "the program"}), 0o644)
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-arm64.tar.gz"), tarGz(t, map[string]string{"sleutel-client-linux-arm64/": "", "sleutel-client-linux-arm64/sleutel-client": "the other program"}), 0o644)
	return dir, key, pub
}

// tarGz and zipOf make archives as clients/build.sh does: a name ending in / is a folder.
func tarGz(t *testing.T, entries map[string]string) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, n := range sortedKeys(entries) {
		if strings.HasSuffix(n, "/") {
			tw.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeDir, Mode: 0o755})
			continue
		}
		tw.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeReg, Mode: 0o755, Size: int64(len(entries[n]))})
		tw.Write([]byte(entries[n]))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

func zipOf(t *testing.T, entries map[string]string) []byte {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, n := range sortedKeys(entries) {
		h := &zip.FileHeader{Name: n, Method: zip.Deflate}
		if strings.HasSuffix(n, "/") {
			h.SetMode(0o755 | os.ModeDir)
		} else {
			h.SetMode(0o755)
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(entries[n]))
	}
	zw.Close()
	return buf.Bytes()
}

func sortedKeys(m map[string]string) []string {
	var ks []string
	for k := range m {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	return ks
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
	amd, _ := os.ReadFile(filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"))
	sum := sha256.Sum256(amd)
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
	os.WriteFile(filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), tarGz(t, map[string]string{"sleutel-client-linux-amd64/sleutel-client": "another program"}), 0o644)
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

// What is signed and verified is a manifest in the very form sleutel-sign manifest writes: a key twice (hidden on a
// line behind a carriage return), a key of another case, another field or other white space would let the list a person
// reads differ from the list a client reads (Go's JSON reader takes the last of two keys of one name, and any case).
func TestOnlyAManifestInTheFormSleutelSignWritesIsSignedOrVerified(t *testing.T) {
	dir, key, pub := release(t)
	m := filepath.Join(dir, "manifest.json")
	if _, err := cmd(t, "manifest", "0.1.0", "2027-01-10", m, filepath.Join(dir, "sleutel-client-linux-amd64.tar.gz"), filepath.Join(dir, "sleutel-client-linux-arm64.tar.gz")); err != nil {
		t.Fatal(err)
	}
	owners, _ := os.ReadFile(m)
	other := strings.Repeat("e", 64)
	armLine := regexp.MustCompile(`    "sleutel-client-linux-arm64\.tar\.gz": "[0-9a-f]{64}"`).Find(owners)
	if armLine == nil {
		t.Fatalf("no arm64 line in %s", owners)
	}
	for name, body := range map[string][]byte{
		"a second entry behind a carriage return": bytes.Replace(owners, armLine, append([]byte(`    "sleutel-client-linux-amd64.tar.gz": "`+other+`",`+"\r"), armLine...), 1),
		"a files key of another case":             bytes.Replace(owners, []byte("\n  }\n}\n"), []byte("\n  },\n  \"FILES\": {\"sleutel-client-linux-amd64.tar.gz\": \""+other+"\"}\n}\n"), 1),
		"a field of its own":                      bytes.Replace(owners, []byte(`  "released"`), []byte("  \"note\": \"x\",\n  \"released\""), 1),
		"other white space":                       bytes.Replace(owners, []byte(`"version": "0.1.0"`), []byte(`"version":"0.1.0"`), 1),
		"CR LF line ends":                         bytes.ReplaceAll(owners, []byte("\n"), []byte("\r\n")),
		"no newline at the end":                   bytes.TrimSuffix(owners, []byte("\n")),
	} {
		os.WriteFile(m, body, 0o644)
		os.Remove(m + ".sig")
		if _, err := cmd(t, "sign", key, m); err == nil || !strings.Contains(err.Error(), "not as sleutel-sign manifest writes it") {
			t.Errorf("%s was signed: %v", name, err)
		}
		// Signed all the same, outside sleutel-sign: verify refuses it too.
		priv, _ := readKey(key)
		os.WriteFile(m+".sig", []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(priv, body))+"\n"), 0o644)
		if _, err := cmd(t, "verify", pub, m); err == nil {
			t.Errorf("%s verifies", name)
		}
	}
	os.WriteFile(m, owners, 0o644)
	if _, err := cmd(t, "sign", key, m); err != nil {
		t.Fatal(err)
	}
	if _, err := cmd(t, "verify", pub, m); err != nil {
		t.Error(err)
	}
}

// verify --files also opens each archive of the release and checks that it holds what a client's Update takes out of
// it: the program in its folder of the Linux .tar.gz, sleutel-client.exe in the Windows .zip, the whole Sleutel
// client.app in the Mac's .zip. A file re-made by hand that no client could install fails before it is signed.
func TestVerifyFilesOpensEachArchiveAsUpdateTakesIt(t *testing.T) {
	good := map[string][]byte{
		"sleutel-client-linux-amd64.tar.gz": tarGz(t, map[string]string{"sleutel-client-linux-amd64/": "", "sleutel-client-linux-amd64/sleutel-client": "the program"}),
		"sleutel-client-windows-amd64.zip":  zipOf(t, map[string]string{"sleutel-client.exe": "MZ the program"}),
		"sleutel-client-macos.zip": zipOf(t, map[string]string{"Sleutel client.app/": "", "Sleutel client.app/Contents/": "", "Sleutel client.app/Contents/Info.plist": "plist",
			"Sleutel client.app/Contents/MacOS/": "", "Sleutel client.app/Contents/MacOS/sleutel-client": "the program"}),
		"sleutel-client-android.apk": []byte("an APK, which Android checks"),
	}
	verify := func(files map[string][]byte) error {
		t.Helper()
		dir, key, pub := release(t)
		var paths []string
		for n, b := range files {
			os.WriteFile(filepath.Join(dir, n), b, 0o644)
			paths = append(paths, filepath.Join(dir, n))
		}
		sort.Strings(paths)
		m := filepath.Join(dir, "manifest.json")
		if _, err := cmd(t, append([]string{"manifest", "0.5.0", "2027-01-10", m}, paths...)...); err != nil {
			t.Fatal(err)
		}
		if _, err := cmd(t, "sign", key, m); err != nil {
			t.Fatal(err)
		}
		_, err := cmd(t, "verify", pub, m, "--files")
		return err
	}
	if err := verify(good); err != nil {
		t.Fatalf("the archives clients/build.sh makes: %v", err)
	}
	with := func(name string, b []byte) map[string][]byte {
		m := map[string][]byte{}
		for k, v := range good {
			m[k] = v
		}
		m[name] = b
		return m
	}
	for _, c := range []struct {
		name, file string
		b          []byte
		says       string
	}{
		{"the Windows program signed as signed.exe and zipped again", "sleutel-client-windows-amd64.zip", zipOf(t, map[string]string{"signed.exe": "MZ signed"}), "sleutel-client.exe"},
		{"a Windows zip with the program in a folder", "sleutel-client-windows-amd64.zip", zipOf(t, map[string]string{"x/sleutel-client.exe": "MZ"}), "sleutel-client.exe"},
		{"a Windows zip with the program twice", "sleutel-client-windows-amd64.zip", append([]byte(nil), twice(t)...), "sleutel-client.exe"},
		{"a Windows file that is no zip", "sleutel-client-windows-amd64.zip", []byte("MZ not zipped"), "sleutel-client.exe"},
		{"a Linux archive without the program's folder", "sleutel-client-linux-amd64.tar.gz", tarGz(t, map[string]string{"sleutel-client": "the program"}), "sleutel-client-linux-amd64/sleutel-client"},
		{"a Linux archive of the other architecture", "sleutel-client-linux-amd64.tar.gz", tarGz(t, map[string]string{"sleutel-client-linux-arm64/sleutel-client": "the program"}), "sleutel-client-linux-amd64/sleutel-client"},
		{"a Linux archive with a name out of its folder", "sleutel-client-linux-amd64.tar.gz", tarGz(t, map[string]string{"sleutel-client-linux-amd64/sleutel-client": "p", "../evil": "x"}), "sleutel-client-linux-amd64/sleutel-client"},
		{"a Mac zip without Info.plist", "sleutel-client-macos.zip", zipOf(t, map[string]string{"Sleutel client.app/Contents/MacOS/sleutel-client": "p"}), "Sleutel client.app"},
		{"a Mac zip with a file beside the bundle", "sleutel-client-macos.zip", zipOf(t, map[string]string{"Sleutel client.app/Contents/Info.plist": "p", "Sleutel client.app/Contents/MacOS/sleutel-client": "p", "README": "x"}), "Sleutel client.app"},
	} {
		err := verify(with(c.file, c.b))
		if err == nil || !strings.Contains(err.Error(), c.file) || !strings.Contains(err.Error(), c.says) {
			t.Errorf("%s: %v, want it named with %q", c.name, err, c.says)
		}
	}
}

// twice is a Windows zip with two entries named sleutel-client.exe.
func twice(t *testing.T) []byte {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, s := range []string{"MZ one", "MZ two"} {
		w, _ := zw.Create("sleutel-client.exe")
		w.Write([]byte(s))
	}
	zw.Close()
	return buf.Bytes()
}
