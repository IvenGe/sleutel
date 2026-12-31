// The Windows client's places, its start at sign-in, its install and its protected keys, as pure parts tested here
// (DESIGN device-control §1.2, §6.3, §7.10): the Windows calls themselves are tested on windows-latest (wintest).
package store

import (
	"bytes"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
)

var winVars = map[string]string{"APPDATA": `C:\Users\you\AppData\Roaming`, "LOCALAPPDATA": `C:\Users\you\AppData\Local`, "USERPROFILE": `C:\Users\you`}

func TestTheWindowsClientKeepsItsTermsInAppDataAndItsProgramInLocalAppData(t *testing.T) {
	p := WindowsPathsFor(winVars)
	want := Paths{
		Home:    `C:\Users\you`,
		Config:  `C:\Users\you\AppData\Roaming\Sleutel client`,
		State:   `C:\Users\you\AppData\Local\Sleutel client`,
		Socket:  `C:\Users\you\AppData\Local\Sleutel client\control.sock`,
		Install: `C:\Users\you\AppData\Local\Programs\Sleutel client`,
		Program: `C:\Users\you\AppData\Local\Programs\Sleutel client\sleutel-client.exe`,
	}
	if p != want {
		t.Errorf("WindowsPathsFor =\n%+v\nwant\n%+v", p, want)
	}
	// Without LOCALAPPDATA and APPDATA the profile's own folders are used; without any, nothing is installed or removed.
	q := WindowsPathsFor(map[string]string{"USERPROFILE": `D:\p`})
	if q.Config != `D:\p\AppData\Roaming\Sleutel client` || q.Install != `D:\p\AppData\Local\Programs\Sleutel client` {
		t.Errorf("from USERPROFILE alone: %+v", q)
	}
	for _, env := range []map[string]string{{}, {"USERPROFILE": `relative\folder`, "LOCALAPPDATA": `x`}} {
		if r := WindowsPathsFor(env); r.Install != "" || r.Program != "" || r.Config != "" {
			t.Errorf("WindowsPathsFor(%v) = %+v: a folder that is not a whole path is never used", env, r)
		}
	}
}

func TestTheClientStartsAtSignInFromTheRunKeyOfThePersonAlone(t *testing.T) {
	if RunKey != `Software\Microsoft\Windows\CurrentVersion\Run` || RunValueName != "Sleutel client" {
		t.Errorf("RunKey %q, RunValueName %q", RunKey, RunValueName)
	}
	exe := `C:\Users\you\AppData\Local\Programs\Sleutel client\sleutel-client.exe`
	if got := RunValue(exe); got != `"`+exe+`"` {
		t.Errorf("RunValue = %s: the path has a space, so it is quoted whole", got)
	}
	if !SameProgram(exe, strings.ToUpper(exe)) || !SameProgram(exe, strings.ReplaceAll(exe, `\`, `/`)) || SameProgram(exe, exe+"x") {
		t.Errorf("SameProgram reads Windows paths in any case and with either slash")
	}
}

func TestInstallCopiesTheProgramWholeIntoItsFolder(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "Downloads", "sleutel-client.exe")
	os.MkdirAll(filepath.Dir(src), 0o755)
	os.WriteFile(src, []byte("program bytes"), 0o755)
	p := Paths{Install: filepath.Join(dir, "Programs", "Sleutel client")}
	p.Program = filepath.Join(p.Install, "sleutel-client.exe")
	if err := InstallProgram(p, src); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p.Program); string(b) != "program bytes" {
		t.Errorf("installed %q", b)
	}
	if ents, _ := os.ReadDir(p.Install); len(ents) != 1 {
		t.Errorf("the program folder holds %d files: nothing half written is left", len(ents))
	}
	// Installing from the installed program itself changes nothing.
	if err := InstallProgram(p, p.Program); err != nil {
		t.Errorf("install over itself: %v", err)
	}
	if err := InstallProgram(Paths{}, src); err == nil {
		t.Errorf("an install without a place of its own must fail")
	}
}

func TestTheProgramFolderIsRemovedOnlyWhereTheClientInstalledItself(t *testing.T) {
	cmd := `C:\Windows\System32\cmd.exe`
	dir := `C:\Users\you\AppData\Local\Programs\Sleutel client`
	line, err := RemoveLaterCommandLine(cmd, dir)
	if err != nil {
		t.Fatal(err)
	}
	// It waits for the client to end (it cannot remove a program that runs), then removes that folder and nothing else.
	if !strings.HasPrefix(line, `"`+cmd+`" /d /s /c "`) || !strings.Contains(line, `rmdir /s /q "`+dir+`"`) || strings.Count(line, "rmdir") != 1 {
		t.Errorf("RemoveLaterCommandLine = %s", line)
	}
	for _, bad := range []string{``, `Programs\Sleutel client`, `C:\Users\you`, `C:\`, `C:\Programs\Sleutel client\..`, `C:\x"\Programs\Sleutel client`, `C:\x&del\Programs\Sleutel client`} {
		if _, err := RemoveLaterCommandLine(cmd, bad); err == nil {
			t.Errorf("RemoveLaterCommandLine(%q) is refused: only a client's own program folder is removed", bad)
		}
	}
}

// A keyring whose protection is a stand-in: the bytes are turned around and the entropy put in front.
func fakeProtect(data, entropy []byte) ([]byte, error) {
	out := append([]byte("P:"), entropy...)
	out = append(out, ':')
	for i := len(data) - 1; i >= 0; i-- {
		out = append(out, data[i])
	}
	return out, nil
}

func fakeUnprotect(blob, entropy []byte) ([]byte, error) {
	head := append(append([]byte("P:"), entropy...), ':')
	if !bytes.HasPrefix(blob, head) {
		return nil, errors.New("the data is invalid")
	}
	b := blob[len(head):]
	out := make([]byte, len(b))
	for i := range b {
		out[i] = b[len(b)-1-i]
	}
	return out, nil
}

func TestTheKeysOnWindowsAreKeptProtectedForThisUserAlone(t *testing.T) {
	dir := t.TempDir()
	k := ProtectedKeyring(dir, fakeProtect, fakeUnprotect)
	if k.Kind() != "Windows data protection" || KeyringText(k) != "" {
		t.Errorf("Kind %q, KeyringText %q", k.Kind(), KeyringText(k))
	}
	if _, err := k.Get(DeviceKey); !errors.Is(err, ErrNoSecret) {
		t.Errorf("Get before Set: %v", err)
	}
	for _, n := range Secrets {
		if err := k.Set(n, []byte("secret of "+n)); err != nil {
			t.Fatal(err)
		}
	}
	for _, n := range Secrets {
		got, err := k.Get(n)
		if err != nil || string(got) != "secret of "+n {
			t.Errorf("Get(%s) = %q, %v", n, got, err)
		}
	}
	// What lies on the disk is the protected form only, and each secret is bound to its own name.
	b, _ := os.ReadFile(filepath.Join(dir, "device-key.dpapi"))
	if bytes.Contains(b, []byte("secret of")) || !bytes.Contains(b, []byte("Sleutel client: device-key")) {
		t.Errorf("device-key.dpapi holds %q", b)
	}
	os.WriteFile(filepath.Join(dir, "terms-mac.dpapi"), b, 0o600) // another program put the device key's file in its place
	if _, err := k.Get(TermsMAC); err == nil || errors.Is(err, ErrNoSecret) {
		t.Errorf("a file moved in from another secret: %v, want an error that is not 'no such secret'", err)
	}
	if err := k.Delete(DeviceKey); err != nil {
		t.Fatal(err)
	}
	if _, err := k.Get(DeviceKey); !errors.Is(err, ErrNoSecret) {
		t.Errorf("Get after Delete: %v", err)
	}
	if err := k.Delete(DeviceKey); err != nil {
		t.Errorf("a second Delete: %v", err)
	}
}

// notifyRecord writes one FILE_NOTIFY_INFORMATION record as ReadDirectoryChangesW does.
func notifyRecord(action uint32, name string, last bool) []byte {
	u := utf16.Encode([]rune(name))
	size := 12 + 2*len(u)
	size = (size + 3) &^ 3
	b := make([]byte, size)
	if !last {
		binary.LittleEndian.PutUint32(b[0:], uint32(size))
	}
	binary.LittleEndian.PutUint32(b[4:], action)
	binary.LittleEndian.PutUint32(b[8:], uint32(2*len(u)))
	for i, c := range u {
		binary.LittleEndian.PutUint16(b[12+2*i:], c)
	}
	return b
}

func TestTheWatchReadsTheNamesWindowsSaysChanged(t *testing.T) {
	buf := append(append(notifyRecord(3, "terms.json.new", false), notifyRecord(5, "Terms.JSON", false)...), notifyRecord(2, "é.txt", true)...)
	if got := changedNames(buf); !slices.Equal(got, []string{"terms.json.new", "Terms.JSON", "é.txt"}) {
		t.Errorf("changedNames = %q", got)
	}
	if !touchesTerms(changedNames(buf)) || touchesTerms([]string{"log.jsonl", "terms.json.new"}) {
		t.Errorf("touchesTerms reads terms.json in any case, and only it")
	}
	if got := changedNames([]byte{1, 2, 3}); len(got) != 0 {
		t.Errorf("a record cut short gives %q", got)
	}
	bad := notifyRecord(3, "x", false)
	binary.LittleEndian.PutUint32(bad[8:], 4000) // a name longer than the buffer
	if got := changedNames(bad); len(got) != 0 {
		t.Errorf("a name past the end gives %q", got)
	}
}

func TestRemovingTheDesktopFilesOfASystemWithoutThemRemovesNothing(t *testing.T) {
	if left := RemoveDesktopFiles(Paths{}); len(left) != 0 {
		t.Errorf("RemoveDesktopFiles(no files) = %q", left)
	}
}

func TestOnlyTheInstalledProgramCountsAsInstalled(t *testing.T) {
	p := WindowsPathsFor(map[string]string{"LOCALAPPDATA": `C:\Users\you\AppData\Local`, "APPDATA": `C:\Users\you\AppData\Roaming`, "USERPROFILE": `C:\Users\you`})
	for exe, want := range map[string]bool{
		`C:\Users\you\AppData\Local\Programs\Sleutel client\sleutel-client.exe`: true,
		`c:\users\YOU\appdata\local\programs\sleutel client\SLEUTEL-CLIENT.EXE`: true,
		`C:\Users\you\Downloads\sleutel-client.exe`:                             false,
		`C:\Users\you\AppData\Local\Programs\Sleutel client\other.exe`:          false,
		``: false,
	} {
		if got := IsInstalled(p, exe); got != want {
			t.Errorf("%q: %v", exe, got)
		}
	}
	if IsInstalled(Paths{}, `C:\x\sleutel-client.exe`) {
		t.Error("a computer whose folder for programs is unknown has nothing installed")
	}
}
