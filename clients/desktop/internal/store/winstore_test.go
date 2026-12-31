// The Windows client's places, its start at sign-in, its install and its protected keys, as pure parts tested here
// (DESIGN device-control §1.2, §6.3, §7.10): the Windows calls themselves are tested on windows-latest (wintest).
package store

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"

	"sleutel/client/internal/terms"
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
	// It waits for the client to end (it cannot remove a program that runs), then removes that folder and nothing else;
	// a folder still there (the client, or a removal started from the folder, had not ended yet) is tried once more
	// after another wait.
	want := `"` + cmd + `" /d /s /c "ping -n 3 127.0.0.1 >nul & rmdir /s /q "` + dir + `" & if exist "` + dir + `" (ping -n 6 127.0.0.1 >nul & rmdir /s /q "` + dir + `")"`
	if line != want {
		t.Errorf("RemoveLaterCommandLine =\n%s\nwant\n%s", line, want)
	}
	// It runs with a console that never shows (CREATE_NO_WINDOW, which Windows ignores together with DETACHED_PROCESS:
	// then ping, a console program, opens a window of its own while the client removes itself).
	const createNoWindow, detachedProcess = 0x08000000, 0x00000008
	if RemoveLaterFlags != createNoWindow || RemoveLaterFlags&detachedProcess != 0 {
		t.Errorf("RemoveLaterFlags = %#x", RemoveLaterFlags)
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

// The watch of the terms on Windows (watch_windows.go reads ReadDirectoryChangesW for it): a change of the terms the
// client did not make is told, and so is a watch that ends while the client runs (Windows could not read the folder's
// changes any more, or the folder was taken away), so that a watch that hears nothing more never lets another program
// change the terms unseen. One that ends because the client ends tells nothing.
func TestTheWatchOnWindowsTellsAChangeAndAWatchThatStoppedHearing(t *testing.T) {
	dir := t.TempDir()
	st := Open(Paths{Config: dir, State: dir}, FileKeyring(dir))
	if err := st.Save(State{Terms: terms.Defaults()}); err != nil {
		t.Fatal(err)
	}
	type read struct {
		names []string
		all   bool
		err   error
	}
	run := func(ctx context.Context, reads ...read) []string {
		var told []string
		i := 0
		st.watchLoop(ctx, func() ([]string, bool, error) {
			if i == len(reads) {
				return nil, false, errors.New("the test's reads ran out")
			}
			r := reads[i]
			i++
			return r.names, r.all, r.err
		}, func(why string) { told = append(told, why) })
		return told
	}
	ctx := context.Background()
	// The client's own write, and a log beside the terms: nothing to tell; then Windows stops reading the folder.
	if got := run(ctx, read{names: []string{"terms.json"}}, read{names: []string{"other.txt"}}, read{err: errors.New("ReadDirectoryChangesW: the folder is gone")}); !slices.Equal(got, []string{ChangedText}) {
		t.Errorf("a watch that stopped hearing told %q", got)
	}
	os.WriteFile(filepath.Join(dir, "terms.json"), []byte(`{"state":{},"mac":"00"}`), 0o600)
	if got := run(ctx, read{names: []string{"TERMS.JSON"}}, read{err: errors.New("ended")}); len(got) != 2 || got[0] != ChangedText {
		t.Errorf("another program's write told %q", got)
	}
	// Too many changes for the buffer: the terms are looked at.
	if got := run(ctx, read{all: true}, read{err: errors.New("ended")}); len(got) != 2 {
		t.Errorf("an overflow told %q", got)
	}
	// The client ends: its watch ends with an error of the cancelled read, and tells nothing.
	done, cancel := context.WithCancel(ctx)
	cancel()
	if got := run(done, read{err: errors.New("the read was cancelled")}); len(got) != 0 {
		t.Errorf("the client's own end told %q", got)
	}
}

// The watched folder is held so that no other program can rename it or remove it while the client runs: the watch
// would follow it to its new name and hear nothing of a new folder put in its place.
func TestTheWatchedFolderIsHeldAgainstARenameOrARemoval(t *testing.T) {
	const fileShareDelete = 0x4
	if WatchShare&fileShareDelete != 0 || WatchShare != 0x1|0x2 {
		t.Errorf("the state folder is opened to watch with share mode %#x: another program may rename it", WatchShare)
	}
}
