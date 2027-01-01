//go:build linux || darwin

// What the checks of Files found on a real disk of Linux and macOS, as tests: the client's own files and the home folder
// reached through a link, the mode of a file a write replaces, a file that is read-only, names Files cannot use in a
// listing, what a download may bring, and the rules of a Windows disk written from here.
package files

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"sleutel/client/internal/terms"
)

func writeItem(folder, path, text string) Item {
	it := item("write", folder, path)
	it.Bytes = []byte(text)
	return it
}

// A home folder reached through a link (Fedora Silverblue's /home is var/home; a HOME on a linked disk), and the
// client's own folders reached through one (~/.config or ~/.local kept in a dotfiles folder, as GNU stow folds it): a
// chosen folder is kept by its real path, so the home folder and the client's own folders are compared by theirs too.
// Before, the real home folder was chosen without the warning, named after the account, and the client's terms and log
// were read and written through it.
func TestTheClientsOwnFilesStayOwnWhenTheHomeOrItsSettingsAreReachedThroughALink(t *testing.T) {
	root := realTemp(t)
	realHome := filepath.Join(root, "var", "home", "u")
	os.MkdirAll(filepath.Join(realHome, ".config", "sleutel-client"), 0o700)
	os.WriteFile(filepath.Join(realHome, ".config", "sleutel-client", "terms.json"), []byte(`{}`), 0o600)
	os.MkdirAll(filepath.Join(root, "home"), 0o755)
	linkHome := filepath.Join(root, "home", "u")
	if err := os.Symlink(realHome, linkHome); err != nil {
		t.Fatal(err)
	}
	d := Disk{GOOS: GOOS(), Home: linkHome, Own: []string{filepath.Join(linkHome, ".config", "sleutel-client")}}.Resolved()
	chosen, _ := RealFolder(linkHome)
	if name, warn, _ := Choose(chosen, d.Home, d.Own, nil, GOOS()); name != "Home" || warn != HomeWarning {
		t.Errorf("the real home folder: name %q, warning %q", name, warn)
	}
	if r := d.Do([]terms.Folder{{Name: "Home", Path: chosen}}, item("read", "Home", ".config/sleutel-client/terms.json")); r.Status != "refused" || r.Reason != NotInFolders {
		t.Errorf("the client's terms through the real home folder: %+v", r)
	}

	home := realTemp(t)
	dots := filepath.Join(home, "dotfiles")
	os.MkdirAll(filepath.Join(dots, "local", "state", "sleutel-client"), 0o700)
	os.WriteFile(filepath.Join(dots, "local", "state", "sleutel-client", "log.jsonl"), []byte("{\"what\":\"ran\"}\n"), 0o600)
	os.Symlink(filepath.Join(dots, "local"), filepath.Join(home, ".local"))
	d2 := Disk{GOOS: GOOS(), Home: home, Own: []string{filepath.Join(home, ".local", "state", "sleutel-client")}}.Resolved()
	if _, _, refuse := Choose(dots, d2.Home, d2.Own, nil, GOOS()); refuse != "own" {
		t.Errorf("a dotfiles folder that holds the client's own log is not refused: %q", refuse)
	}
	if r := d2.Do([]terms.Folder{{Name: "dotfiles", Path: dots}}, writeItem("dotfiles", "local/state/sleutel-client/log.jsonl", "{}")); r.Status == "done" {
		t.Errorf("the client's log was written over: %+v", r)
	}
	if b, _ := os.ReadFile(filepath.Join(dots, "local", "state", "sleutel-client", "log.jsonl")); string(b) != "{\"what\":\"ran\"}\n" {
		t.Errorf("the log holds %q", b)
	}
	// An own folder that is not there yet (the client makes its log folder at its first entry) is resolved by the folders
	// above it that are.
	d3 := Disk{GOOS: GOOS(), Home: home, Own: []string{filepath.Join(home, ".local", "state", "not-yet", "sleutel-client")}}.Resolved()
	if _, _, refuse := Choose(filepath.Join(dots, "local", "state", "not-yet"), d3.Home, d3.Own, nil, GOOS()); refuse != "own" {
		t.Errorf("an own folder not made yet, through a link: %q", refuse)
	}
}

// A write that replaces a file keeps who may read it, and never the executable bit: a file only its owner could read
// stays so. Before, every replaced file came back 0644, readable by every user of the computer.
func TestAReplacedFileKeepsItsModeWithoutTheExecutableBit(t *testing.T) {
	docs := filepath.Join(realTemp(t), "Docs")
	os.MkdirAll(docs, 0o755)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(docs, "..", "nobody")}
	folders := []terms.Folder{{Name: "Docs", Path: docs}}
	for name, c := range map[string]struct{ before, after os.FileMode }{"private.txt": {0o600, 0o600}, "run.sh": {0o755, 0o644}, "group.txt": {0o640, 0o640}} {
		p := filepath.Join(docs, name)
		os.WriteFile(p, []byte("old\n"), c.before)
		os.Chmod(p, c.before)
		if r := d.Do(folders, writeItem("Docs", name, "new\n")); r.Status != "done" || !*r.Replaced {
			t.Fatalf("%s: %+v", name, r)
		}
		fi, _ := os.Stat(p)
		if fi.Mode().Perm() != c.after {
			t.Errorf("%s was %o, is %o after the write, want %o", name, c.before, fi.Mode().Perm(), c.after)
		}
	}
}

// A file that is read-only here is not replaced, and the question is not asked about it: the person made it so. Before,
// the rename in its folder replaced it anyway and it came back writable (Windows refused it: the clients disagreed).
func TestAReadOnlyFileIsNeverReplaced(t *testing.T) {
	docs := filepath.Join(realTemp(t), "Docs")
	os.MkdirAll(docs, 0o755)
	p := filepath.Join(docs, "kept.txt")
	os.WriteFile(p, []byte("kept\n"), 0o444)
	os.Chmod(p, 0o444)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(docs, "..", "nobody")}
	folders := []terms.Folder{{Name: "Docs", Path: docs}}
	w := writeItem("Docs", "kept.txt", "replaced\n")
	if _, r, ok := d.Check(folders, w); ok || r.Reason != NotAFile || r.Words != ReadOnlyWords {
		t.Errorf("the check before the question: %v %+v", ok, r)
	}
	if r := d.Do(folders, w); r.Status != "refused" || r.Reason != NotAFile || r.Words != ReadOnlyWords {
		t.Errorf("%+v", r)
	}
	if b, _ := os.ReadFile(p); string(b) != "kept\n" {
		t.Errorf("the read-only file holds %q", b)
	}
	if fi, _ := os.Stat(p); fi.Mode().Perm() != 0o444 {
		t.Errorf("its mode is %o", fi.Mode().Perm())
	}
}

// A name that Files would refuse to read or write (a line break in it, bytes that are not UTF-8) is left out of a
// listing and counted as skipped: a line break would split the AI's listing into lines that name no file. Before, such
// names were listed, and each read of them was bad-path.
func TestANameFilesCannotUseIsCountedNotListed(t *testing.T) {
	docs := filepath.Join(realTemp(t), "Docs")
	os.MkdirAll(docs, 0o755)
	os.WriteFile(filepath.Join(docs, "ok.md"), []byte("ok\n"), 0o644)
	os.WriteFile(filepath.Join(docs, "line\nbreak.md"), []byte("x\n"), 0o644)
	odd := 1
	if runtime.GOOS == "linux" { // APFS keeps only names that are UTF-8
		if os.WriteFile(filepath.Join(docs, "bad\xff.md"), []byte("x\n"), 0o644) == nil {
			odd++
		}
	}
	d := Disk{GOOS: GOOS(), Home: filepath.Join(docs, "..", "nobody")}
	r := d.Do([]terms.Folder{{Name: "Docs", Path: docs}}, item("list", "Docs", ""))
	if r.Status != "done" || len(*r.Entries) != 1 || (*r.Entries)[0].Name != "ok.md" || *r.Skipped != odd {
		t.Errorf("%+v %+v", r, r.Entries)
	}
}

// A read for the person's browser (for: download) brings what is in Sleutel out of a folder, where the AI puts what the
// person should get, and a file that is no text, whose bytes a plain read brings as well; a text file elsewhere never
// comes this way, with nothing of it hidden. The real path counts: a Sleutel out that is a link to another folder of the
// chosen one is that other folder. Before, any file of the folders came unhidden to whoever asked for a download.
func TestADownloadBringsOnlyWhatIsInSleutelOutOrIsNoText(t *testing.T) {
	root := realTemp(t)
	docs := filepath.Join(root, "Docs")
	os.MkdirAll(filepath.Join(docs, "Sleutel out"), 0o755)
	os.MkdirAll(filepath.Join(docs, "keys"), 0o755)
	key := "-----BEGIN " + "OPENSSH PRIVATE KEY-----\nmade-up\n-----END " + "OPENSSH PRIVATE KEY-----\n"
	os.WriteFile(filepath.Join(docs, "id_ed25519"), []byte(key), 0o600)
	os.WriteFile(filepath.Join(docs, "keys", "id"), []byte(key), 0o600)
	os.WriteFile(filepath.Join(docs, "photo.png"), []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"), 0o644)
	os.WriteFile(filepath.Join(docs, "Sleutel out", "report.md"), []byte("# Report\n"), 0o644)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "nobody"), Hide: func(s string) (string, int) { return s, 0 }}
	folders := []terms.Folder{{Name: "Docs", Path: docs}}
	dl := func(p string) Item { it := item("read", "Docs", p); it.For = "download"; return it }
	for _, p := range []string{"id_ed25519", "keys/id"} {
		if _, r, ok := d.Check(folders, dl(p)); ok || r.Reason != NotInFolders || r.Words != DownloadWords {
			t.Errorf("%s, the check before the question: %v %+v", p, ok, r)
		}
		if r := d.Do(folders, dl(p)); r.Status != "refused" || r.Data != nil || r.Words != DownloadWords {
			t.Errorf("%s: %+v", p, r)
		}
	}
	if r := d.Do(folders, dl("photo.png")); r.Status != "done" || r.Data == nil || !r.Binary {
		t.Errorf("a picture: %+v", r)
	}
	if r := d.Do(folders, dl("Sleutel out/report.md")); r.Status != "done" || r.Data == nil {
		t.Errorf("a report in Sleutel out: %+v", r)
	}
	if r := d.Do(folders, dl("sleutel OUT/report.md")); (r.Status == "done") != caseless(GOOS()) {
		t.Errorf("Sleutel out in other letters (the disk ignores case: %v): %+v", caseless(GOOS()), r)
	}
	os.Rename(filepath.Join(docs, "Sleutel out"), filepath.Join(docs, "was-out"))
	os.Symlink(filepath.Join(docs, "keys"), filepath.Join(docs, "Sleutel out"))
	if r := d.Do(folders, dl("Sleutel out/id")); r.Status != "refused" || r.Data != nil {
		t.Errorf("a key through a Sleutel out that leads to another folder: %+v", r)
	}
}

// A disk of Windows written from Linux or macOS (a Windows partition of a dual boot, WSL's /mnt/c, a share of a Windows
// computer) is read by Windows the next time it starts: Windows' rules of names and places hold on every client, and
// its rules of endings where the disk is one of Windows' kind. Before, a Linux client wrote a PowerShell profile, a
// Startup script and desktop.ini there.
func TestAWindowsDiskKeepsWindowsRulesOnEveryClient(t *testing.T) {
	root := realTemp(t)
	winUser := filepath.Join(root, "mnt", "c", "Users", "u")
	docs := filepath.Join(winUser, "Documents")
	mine := filepath.Join(root, "home", "u", "Documents")
	os.MkdirAll(docs, 0o755)
	os.MkdirAll(mine, 0o755)
	d := Disk{GOOS: GOOS(), Home: filepath.Join(root, "home", "u"), OSOf: func(real string) string {
		if Within(real, filepath.Join(root, "mnt", "c"), GOOS()) {
			return "windows"
		}
		return ""
	}}
	folders := []terms.Folder{{Name: "U", Path: winUser}, {Name: "Documents", Path: docs}, {Name: "Mine", Path: mine}}
	for _, c := range []struct{ folder, path string }{
		{"Documents", "WindowsPowerShell/Microsoft.PowerShell_profile.ps1"},
		{"Documents", "PowerShell/profile.ps1"},
		{"U", "AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/run.txt"},
		{"Documents", "desktop.ini"},
		{"Documents", "tool.bat"},
		{"Documents", "open.lnk"},
		{"Documents", "script.JS"},
		{"Mine", "LaunchAgents/x.plist"},
		{"Mine", "desktop.ini"},
	} {
		r := d.Do(folders, writeItem(c.folder, c.path, "Start-Process calc\n"))
		if r.Status != "refused" || r.Reason != NeverWritten {
			t.Errorf("%s/%s: %+v", c.folder, c.path, r)
		}
	}
	// On this computer's own disk a script of Windows is text, as before.
	if r := d.Do(folders, writeItem("Mine", "tool.bat", "echo hi\n")); r.Status != "done" {
		t.Errorf("tool.bat on this computer's disk: %+v", r)
	}
}
