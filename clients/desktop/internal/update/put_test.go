// How Update replaces the client on each system, tested here on Linux's own disk: on Windows the running exe is
// renamed to sleutel-client.old.exe and the new one takes its name, and the next start deletes the old file; on macOS
// the new bundle replaces the old one as a whole; where the OS signs programs, a client signed by a publisher takes
// only an update signed by the same one.
package update

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"
)

func windowsClient(t *testing.T) (*Installer, string) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "sleutel-client.exe")
	os.WriteFile(exe, []byte("the program as it runs now"), 0o755)
	tg, _ := TargetOf("windows", exe)
	return &Installer{Current: "0.4.0", OS: "windows", Arch: "amd64", Target: tg}, exe
}

func namesIn(dir string) []string {
	es, _ := os.ReadDir(dir)
	var out []string
	for _, e := range es {
		out = append(out, e.Name())
	}
	sort.Strings(out)
	return out
}

func TestOnWindowsTheRunningExeIsRenamedReplacedAndTheOldFileDeletedAtTheNextStart(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-windows-amd64.zip": zipOf(t, map[string][]byte{"sleutel-client.exe": []byte("MZ the new program")})}, nil)
	in, exe := windowsClient(t)
	next, err := install(in, "0.5.0")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(exe)
	if next != exe {
		t.Errorf("the program started after the update: %q", next)
	}
	if b, _ := os.ReadFile(exe); string(b) != "MZ the new program" {
		t.Errorf("the new exe has the name: %q", b)
	}
	old := filepath.Join(dir, "sleutel-client.old.exe")
	if b, _ := os.ReadFile(old); string(b) != "the program as it runs now" {
		t.Errorf("the running exe was renamed, not deleted: %q", b)
	}
	if got := namesIn(dir); strings.Join(got, " ") != "sleutel-client.exe sleutel-client.old.exe" {
		t.Errorf("the folder holds %v", got)
	}
	// The next start deletes the old file, also after the old program took a moment to end (Windows keeps a running
	// exe from being deleted).
	tries := 0
	wasRemove := remove
	remove = func(p string) error {
		if tries++; tries < 3 && filepath.Base(p) == "sleutel-client.old.exe" {
			return errors.New("the process cannot access the file because it is being used by another process")
		}
		return os.Remove(p)
	}
	t.Cleanup(func() { remove = wasRemove })
	RemoveLeftover(in.Target, 0)
	if got := namesIn(dir); strings.Join(got, " ") != "sleutel-client.exe" {
		t.Errorf("after the next start the folder holds %v", got)
	}
}

func TestOnWindowsAFailedRenamePutsTheRunningExeBack(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-windows-amd64.zip": zipOf(t, map[string][]byte{"sleutel-client.exe": []byte("MZ the new program")})}, nil)
	in, exe := windowsClient(t)
	r, err := in.Fetch(t.Context(), "0.5.0")
	if err != nil {
		t.Fatal(err)
	}
	wasRename := rename
	n := 0
	rename = func(a, b string) error {
		if n++; n == 2 {
			return errors.New("access is denied")
		}
		return os.Rename(a, b)
	}
	t.Cleanup(func() { rename = wasRename })
	if _, err := r.Put(); err == nil {
		t.Fatal("the failed rename is said")
	}
	nothingInstalled(t, exe)
}

// Something named sleutel-client.old.exe that is no old program (a folder with something in it, left by anyone who can
// write the client's folder) blocks no update: it is moved aside under Update's own prefix, which the next start
// removes. Where even that cannot be done, the update says so in a sentence of its own and changes nothing.
func TestOnWindowsSomethingNamedTheOldExeIsMovedAsideAndRemovedAtTheNextStart(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-windows-amd64.zip": zipOf(t, map[string][]byte{"sleutel-client.exe": []byte("MZ the new program")})}, nil)
	in, exe := windowsClient(t)
	dir := filepath.Dir(exe)
	os.MkdirAll(filepath.Join(dir, OldExe, "inside"), 0o755)
	RemoveLeftover(in.Target, 0)
	if _, err := install(in, "0.5.0"); err != nil {
		t.Fatalf("a folder named %s in the way: %v", OldExe, err)
	}
	if b, _ := os.ReadFile(exe); string(b) != "MZ the new program" {
		t.Errorf("the new exe has the name: %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, OldExe)); string(b) != "the program as it runs now" {
		t.Errorf("the running exe is %s now: %q", OldExe, b)
	}
	RemoveLeftover(in.Target, 0)
	if got := namesIn(dir); strings.Join(got, " ") != "sleutel-client.exe" {
		t.Errorf("after the next start the folder holds %v", got)
	}

	// It cannot be moved aside either: a sentence, and nothing changed.
	in, exe = windowsClient(t)
	dir = filepath.Dir(exe)
	os.MkdirAll(filepath.Join(dir, OldExe, "inside"), 0o755)
	r, err := in.Fetch(t.Context(), "0.5.0")
	if err != nil {
		t.Fatal(err)
	}
	wasRename := rename
	rename = func(a, b string) error {
		if filepath.Base(a) == OldExe {
			return errors.New("access is denied")
		}
		return os.Rename(a, b)
	}
	t.Cleanup(func() { rename = wasRename })
	_, err = r.Put()
	if err == nil || err.Error() != OldInTheWayText {
		t.Errorf("the update that cannot move %s aside: %v, want %q", OldExe, err, OldInTheWayText)
	}
	if b, _ := os.ReadFile(exe); string(b) != "the program as it runs now" {
		t.Errorf("the running exe is as it was: %q", b)
	}
	if got := namesIn(dir); strings.Join(got, " ") != "sleutel-client.exe "+OldExe {
		t.Errorf("nothing of the update is left beside it: %v", got)
	}
}

func macBundle(files map[string]string) map[string][]byte {
	out := map[string][]byte{"Sleutel client.app/": nil, "Sleutel client.app/Contents/": nil, "Sleutel client.app/Contents/MacOS/": nil}
	for n, b := range files {
		out["Sleutel client.app/"+n] = []byte(b)
	}
	return out
}

func TestOnMacOSTheNewBundleReplacesTheOldOneAsAWhole(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-macos.zip": zipOf(t, macBundle(map[string]string{
		"Contents/Info.plist": "the new plist", "Contents/MacOS/sleutel-client": "the new program", "Contents/Resources/": "",
	}))}, nil)
	apps := t.TempDir()
	app := filepath.Join(apps, "Sleutel client.app")
	os.MkdirAll(filepath.Join(app, "Contents", "MacOS"), 0o755)
	os.WriteFile(filepath.Join(app, "Contents", "Info.plist"), []byte("the old plist"), 0o644)
	os.WriteFile(filepath.Join(app, "Contents", "MacOS", "sleutel-client"), []byte("the program as it runs now"), 0o755)
	os.WriteFile(filepath.Join(app, "Contents", "_CodeSignature"), []byte("the old seal"), 0o644)
	exe := filepath.Join(app, "Contents", "MacOS", "sleutel-client")
	tg, ok := TargetOf("darwin", exe)
	if !ok || tg.Replace != app {
		t.Fatalf("the bundle is what is replaced: %+v", tg)
	}
	in := &Installer{Current: "0.4.0", OS: "darwin", Arch: "arm64", Target: tg}
	next, err := install(in, "0.5.0")
	if err != nil {
		t.Fatal(err)
	}
	if next != exe {
		t.Errorf("the program started after the update: %q", next)
	}
	for f, want := range map[string]string{"Contents/Info.plist": "the new plist", "Contents/MacOS/sleutel-client": "the new program"} {
		if b, _ := os.ReadFile(filepath.Join(app, f)); string(b) != want {
			t.Errorf("%s: %q", f, b)
		}
	}
	if fi, _ := os.Stat(exe); fi == nil || runtime.GOOS != "windows" && fi.Mode().Perm() != 0o755 {
		t.Errorf("the program is executable: %v", fi)
	}
	if _, err := os.Stat(filepath.Join(app, "Contents", "_CodeSignature")); err == nil {
		t.Error("nothing of the old bundle stays in the new one")
	}
	if got := namesIn(apps); strings.Join(got, " ") != "Sleutel client.app" {
		t.Errorf("nothing is left beside the bundle: %v", got)
	}
	if _, ok := TargetOf("darwin", filepath.Join(apps, "sleutel-client")); ok {
		t.Error("a Mac program outside its bundle is not updated")
	}
}

func TestABundleWhoseNamesLeaveItIsRefused(t *testing.T) {
	g := newFakeGitHub(t)
	for v, entries := range map[string]map[string][]byte{
		"0.5.0": {"Sleutel client.app/Contents/MacOS/sleutel-client": []byte("p"), "Sleutel client.app/../evil": []byte("x"), "Sleutel client.app/Contents/Info.plist": []byte("i")},
		"0.5.1": {"Sleutel client.app/Contents/MacOS/sleutel-client": []byte("p"), "Other.app/x": []byte("x"), "Sleutel client.app/Contents/Info.plist": []byte("i")},
		"0.5.2": {"Sleutel client.app/Contents/Info.plist": []byte("i")},
	} {
		g.release(v, v, map[string][]byte{"sleutel-client-macos.zip": zipOf(t, entries)}, nil)
		apps := t.TempDir()
		app := filepath.Join(apps, "Sleutel client.app")
		os.MkdirAll(filepath.Join(app, "Contents", "MacOS"), 0o755)
		exe := filepath.Join(app, "Contents", "MacOS", "sleutel-client")
		os.WriteFile(exe, []byte("the program as it runs now"), 0o755)
		tg, _ := TargetOf("darwin", exe)
		in := &Installer{Current: "0.4.0", OS: "darwin", Arch: "arm64", Target: tg}
		if _, err := install(in, v); err == nil || err.Error() != NotListedText {
			t.Errorf("%s: %v", v, err)
		}
		if b, _ := os.ReadFile(exe); string(b) != "the program as it runs now" {
			t.Errorf("%s: the bundle changed", v)
		}
		if got := namesIn(apps); strings.Join(got, " ") != "Sleutel client.app" {
			t.Errorf("%s: left beside the bundle: %v", v, got)
		}
	}
}

// A client signed by a publisher takes only an update signed by the same one; an unsigned client checks nothing more
// than the release key and the sums.
func TestASignedClientTakesOnlyAnUpdateOfTheSamePublisher(t *testing.T) {
	g := newFakeGitHub(t)
	g.release("0.5.0", "0.5.0", map[string][]byte{"sleutel-client-windows-amd64.zip": zipOf(t, map[string][]byte{"sleutel-client.exe": []byte("MZ the new program")})}, nil)
	for _, c := range []struct {
		name          string
		running, next Signature
		nextErr       error
		want          string
	}{
		{"same publisher", Signature{Signed: true, Signer: "CN=Sleutel owner"}, Signature{Signed: true, Signer: "CN=Sleutel owner"}, nil, ""},
		{"another publisher", Signature{Signed: true, Signer: "CN=Sleutel owner"}, Signature{Signed: true, Signer: "CN=Someone else"}, nil, OtherSignerText},
		{"not signed", Signature{Signed: true, Signer: "CN=Sleutel owner"}, Signature{}, nil, OtherSignerText},
		{"a signature that does not verify", Signature{Signed: true, Signer: "CN=Sleutel owner"}, Signature{Signed: true}, errors.New("TRUST_E_BAD_DIGEST"), OtherSignerText},
		{"an unsigned client", Signature{}, Signature{}, nil, ""},
	} {
		in, exe := windowsClient(t)
		var checked []string
		in.Signature = func(p string) (Signature, error) {
			checked = append(checked, p)
			if p == exe {
				return c.running, nil
			}
			if filepath.Dir(p) == filepath.Dir(exe) {
				t.Errorf("%s: the new program was written next to the client before its signature was checked", c.name)
			}
			return c.next, c.nextErr
		}
		_, err := install(in, "0.5.0")
		switch {
		case c.want == "" && err != nil:
			t.Errorf("%s: %v", c.name, err)
		case c.want != "" && (err == nil || err.Error() != c.want):
			t.Errorf("%s: %v, want %q", c.name, err, c.want)
		case c.want != "":
			nothingInstalled(t, exe)
		}
		if len(checked) == 0 || checked[0] != exe {
			t.Errorf("%s: the running client's own signature is read first: %v", c.name, checked)
		}
		if !c.running.Signed && len(checked) != 1 {
			t.Errorf("%s: an unsigned client checks no signature of the update: %v", c.name, checked)
		}
	}
	if teamOf("Executable=/Applications/Sleutel client.app/Contents/MacOS/sleutel-client\nAuthority=Developer ID Application: Example (AB12CD34EF)\nTeamIdentifier=AB12CD34EF\n") != "AB12CD34EF" ||
		teamOf("Signature=adhoc\nTeamIdentifier=not set\n") != "" {
		t.Error("the Team ID is read from codesign's lines, and an ad hoc signature has none")
	}
}

// Where a system has no swap of its own (Windows, a disk without RENAME_EXCHANGE), three renames swap the bundles, and
// the old one is put back when the new one cannot take its name.
func TestTheBundlesAreSwappedByRenamesAndTheOldOneIsPutBackOnAFailure(t *testing.T) {
	dir := t.TempDir()
	a, b := filepath.Join(dir, "new.app"), filepath.Join(dir, "Sleutel client.app")
	os.Mkdir(a, 0o755)
	os.WriteFile(filepath.Join(a, "x"), []byte("new"), 0o644)
	os.Mkdir(b, 0o755)
	os.WriteFile(filepath.Join(b, "x"), []byte("old"), 0o644)
	if err := swapByRenames(a, b); err != nil {
		t.Fatal(err)
	}
	if x, _ := os.ReadFile(filepath.Join(b, "x")); string(x) != "new" {
		t.Errorf("the new bundle has the name: %q", x)
	}
	if x, _ := os.ReadFile(filepath.Join(a, "x")); string(x) != "old" {
		t.Errorf("the old one has the new one's: %q", x)
	}
	wasRename := rename
	n := 0
	rename = func(x, y string) error {
		if n++; n == 2 {
			return errors.New("access is denied")
		}
		return os.Rename(x, y)
	}
	t.Cleanup(func() { rename = wasRename })
	if err := swapByRenames(a, b); err == nil {
		t.Fatal("the failure is said")
	}
	if x, _ := os.ReadFile(filepath.Join(b, "x")); string(x) != "new" {
		t.Errorf("the bundle in place stays: %q", x)
	}
	if got := namesIn(dir); strings.Join(got, " ") != "Sleutel client.app new.app" {
		t.Errorf("nothing else is left: %v", got)
	}
}
