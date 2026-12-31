// The Windows client's places, its start at sign-in, its install and its protected keys, as pure parts that are tested
// on every system (DESIGN device-control §1.2, §6.3, §7.10): the terms and the keys in %APPDATA%\Sleutel client, the
// log and the marks in %LOCALAPPDATA%\Sleutel client (a log that never leaves this computer, also with a profile that
// roams), the program in %LOCALAPPDATA%\Programs\Sleutel client, and the start at sign-in in the person's own Run key.
// No service and no administrator anywhere. The Windows calls are in *_windows.go.
package store

import (
	"encoding/binary"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
)

// The start at sign-in: a value of the person's own Run key (HKEY_CURRENT_USER), which Windows lists among the
// startup apps the person can switch off.
const (
	RunKey       = `Software\Microsoft\Windows\CurrentVersion\Run`
	RunValueName = "Sleutel client"
	winFolder    = "Sleutel client"
	winProgram   = "sleutel-client.exe"
)

// winWhole says whether a Windows path is whole (a drive and a backslash, or a share): a folder from a variable that
// is not, is never used, so that nothing is written, installed or removed relative to wherever the client runs.
func winWhole(p string) bool {
	if strings.HasPrefix(p, `\\`) {
		return len(p) > 2
	}
	return len(p) >= 3 && p[1] == ':' && p[2] == '\\' && (p[0]|0x20 >= 'a' && p[0]|0x20 <= 'z')
}

func winJoin(parts ...string) string {
	for i := range parts {
		parts[i] = strings.TrimRight(parts[i], `\`)
	}
	return strings.Join(parts, `\`)
}

// WindowsPathsFor gives the Windows places from APPDATA, LOCALAPPDATA and USERPROFILE; a folder that is not a whole
// path is left empty.
func WindowsPathsFor(env map[string]string) Paths {
	home := env["USERPROFILE"]
	if !winWhole(home) {
		home = ""
	}
	pick := func(v string, alt ...string) string {
		if winWhole(v) {
			return v
		}
		if home == "" {
			return ""
		}
		return winJoin(append([]string{home}, alt...)...)
	}
	roaming := pick(env["APPDATA"], "AppData", "Roaming")
	local := pick(env["LOCALAPPDATA"], "AppData", "Local")
	var p Paths
	p.Home = home
	if roaming != "" {
		p.Config = winJoin(roaming, winFolder)
	}
	if local != "" {
		p.State = winJoin(local, winFolder)
		p.Socket = winJoin(p.State, "control.sock")
		p.Install = winJoin(local, "Programs", winFolder)
		p.Program = winJoin(p.Install, winProgram)
	}
	return p
}

// RunValue is the Run key's value that starts a program: its whole path in quotes (it holds spaces).
func RunValue(exe string) string { return `"` + exe + `"` }

// SameProgram says whether two Windows paths name one file, as Windows reads them: in any case, with either slash.
func SameProgram(a, b string) bool {
	norm := func(s string) string { return strings.ToLower(filepath.Clean(strings.ReplaceAll(s, `\`, "/"))) }
	return norm(a) == norm(b)
}

// InstallProgram copies the program the person started into the client's own folder, whole: to a file beside it, then
// in its place, so that a copy cut off leaves the installed program as it was. Installing the installed program itself
// changes nothing.
func InstallProgram(p Paths, exe string) error {
	if p.Install == "" || p.Program == "" {
		return errors.New("Sleutel client cannot find the folder for programs of your own (LOCALAPPDATA), so it was not installed.")
	}
	if SameProgram(exe, p.Program) {
		return nil
	}
	in, err := os.Open(exe)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(p.Program), 0o755); err != nil {
		return err
	}
	tmp := p.Program + ".new"
	out, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if err == nil {
		err = out.Sync()
	}
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, p.Program)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// RemoveLaterCommandLine is the command line that removes the client's program folder once the client has ended (a
// program that runs cannot be removed on Windows): cmd waits two seconds, then removes that one folder. It refuses any
// folder but a client's own program folder, written plainly: a whole path ending in \Programs\Sleutel client, without
// quotes, ampersands or other characters cmd reads as its own, and without "..".
func RemoveLaterCommandLine(cmdPath, dir string) (string, error) {
	bad := errors.New("not the Sleutel client's own program folder: " + dir)
	if !winWhole(dir) || !strings.HasSuffix(strings.ToLower(dir), `\programs\sleutel client`) || strings.Contains(dir, "..") || strings.ContainsAny(dir, "\"&|<>^%!()\r\n\t/") {
		return "", bad
	}
	return `"` + cmdPath + `" /d /s /c "ping -n 3 127.0.0.1 >nul & rmdir /s /q "` + dir + `""`, nil
}

// A protectedKeyring keeps each secret in a file of its own, protected for this user alone (DPAPI on Windows,
// keyring_windows.go): the device key in device-key.dpapi. Each secret is bound to its name by the entropy of its
// protection, so that a file put in another's place does not read as that one.
type protectedKeyring struct {
	dir                string
	protect, unprotect func(data, entropy []byte) ([]byte, error)
}

// ProtectedKeyring keeps the secrets in dir with the protection given.
func ProtectedKeyring(dir string, protect, unprotect func(data, entropy []byte) ([]byte, error)) Keyring {
	return protectedKeyring{dir, protect, unprotect}
}

func (k protectedKeyring) Kind() string { return "Windows data protection" }

func (k protectedKeyring) file(name string) string {
	return filepath.Join(k.dir, strings.NewReplacer("/", "_", `\`, "_").Replace(name)+".dpapi")
}

func entropyOf(name string) []byte { return []byte("Sleutel client: " + name) }

func (k protectedKeyring) Get(name string) ([]byte, error) {
	b, err := os.ReadFile(k.file(name))
	if os.IsNotExist(err) {
		return nil, ErrNoSecret
	}
	if err != nil {
		return nil, err
	}
	v, err := k.unprotect(b, entropyOf(name))
	if err != nil {
		return nil, errors.New(k.file(name) + " cannot be read: " + err.Error())
	}
	return v, nil
}

func (k protectedKeyring) Set(name string, value []byte) error {
	b, err := k.protect(value, entropyOf(name))
	if err != nil {
		return err
	}
	if err := os.MkdirAll(k.dir, 0o700); err != nil {
		return err
	}
	return writeFile(k.file(name), b)
}

func (k protectedKeyring) Delete(name string) error {
	err := os.Remove(k.file(name))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// changedNames reads the names of a buffer of FILE_NOTIFY_INFORMATION records, as ReadDirectoryChangesW fills it: each
// a NextEntryOffset (0 for the last), an action and a name of FileNameLength bytes in UTF-16. A record that does not
// fit the buffer ends the reading.
func changedNames(buf []byte) []string {
	var out []string
	for off := 0; off+12 <= len(buf); {
		next := int(binary.LittleEndian.Uint32(buf[off:]))
		n := int(binary.LittleEndian.Uint32(buf[off+8:]))
		if n%2 != 0 || off+12+n > len(buf) {
			break
		}
		u := make([]uint16, n/2)
		for i := range u {
			u[i] = binary.LittleEndian.Uint16(buf[off+12+2*i:])
		}
		out = append(out, string(utf16.Decode(u)))
		if next <= 0 {
			break
		}
		off += next
	}
	return out
}

// touchesTerms says whether a change names the terms file (in any case: Windows names do not differ by it).
func touchesTerms(names []string) bool {
	for _, n := range names {
		if strings.EqualFold(n, "terms.json") {
			return true
		}
	}
	return false
}

// IsInstalled says whether exe is the client installed in the person's own folder for programs: only that one starts at
// sign-in, and only a start of another one asks whether to install (§1.2).
func IsInstalled(p Paths, exe string) bool {
	return p.Program != "" && exe != "" && SameProgram(exe, p.Program)
}
