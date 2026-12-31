// The resources of the Windows client read back from the object file winres writes, and from a Windows program Go
// links with it (DESIGN device-control §6.3, decision 2 of P7): the manifest (no administrator, per-monitor-v2 DPI
// awareness), the version information by which Windows names the program in its lists (Startup apps, Other system tray
// icons, Task Manager) and the icon.
package main

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

// A resource as the tree names it: its type, its number and its language.
type key struct{ typ, id, lang uint32 }

// readTree reads a resource section: data is the section, base the address its offsets count from (0 in the object
// file, whose offsets the linker makes addresses of; the section's address in a program).
func readTree(data []byte, base uint32) (map[key][]byte, error) {
	out := map[key][]byte{}
	u32 := func(o uint32) (uint32, error) {
		if int(o)+4 > len(data) {
			return 0, fmt.Errorf("offset %d is past the section (%d bytes)", o, len(data))
		}
		return binary.LittleEndian.Uint32(data[o:]), nil
	}
	var walk func(off uint32, depth int, path []uint32) error
	walk = func(off uint32, depth int, path []uint32) error {
		if depth > 2 || int(off)+16 > len(data) {
			return errors.New("the tree is deeper than type, number and language, or cut short")
		}
		n := int(binary.LittleEndian.Uint16(data[off+12:])) + int(binary.LittleEndian.Uint16(data[off+14:]))
		for i := 0; i < n; i++ {
			e := off + 16 + uint32(i)*8
			name, err := u32(e)
			if err != nil {
				return err
			}
			if name&0x80000000 != 0 {
				return errors.New("a resource named by a string: winres names every one by a number")
			}
			to, err := u32(e + 4)
			if err != nil {
				return err
			}
			p := append(append([]uint32{}, path...), name)
			if to&0x80000000 != 0 {
				if err := walk(to&0x7fffffff, depth+1, p); err != nil {
					return err
				}
				continue
			}
			if depth != 2 {
				return errors.New("data above the level of languages")
			}
			rva, err := u32(to)
			if err != nil {
				return err
			}
			size, err := u32(to + 4)
			if err != nil {
				return err
			}
			start := rva - base
			if rva < base || int(start)+int(size) > len(data) {
				return fmt.Errorf("the data of %v at %#x, %d bytes, is not in the section", p, rva, size)
			}
			out[key{p[0], p[1], p[2]}] = data[start : start+size]
		}
		return nil
	}
	return out, walk(0, 0, nil)
}

func syso(t *testing.T, arch string) *pe.File {
	t.Helper()
	b, err := Syso(arch, Client("0.5.0"))
	if err != nil {
		t.Fatal(err)
	}
	f, err := pe.NewFile(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("%s: not a COFF object Go can read: %v", arch, err)
	}
	return f
}

func TestTheObjectFileHoldsOneResourceSectionThatTheLinkerPlaces(t *testing.T) {
	for arch, c := range map[string]struct {
		machine uint16
		reloc   uint16
	}{"amd64": {0x8664, 3}, "arm64": {0xaa64, 2}} {
		f := syso(t, arch)
		if f.Machine != c.machine || len(f.Sections) != 1 || f.Sections[0].Name != ".rsrc" {
			t.Fatalf("%s: machine %#x, sections %d", arch, f.Machine, len(f.Sections))
		}
		s := f.Sections[0]
		if s.Characteristics != 0x40000040 { // initialized data, read
			t.Errorf("%s: section characteristics %#x", arch, s.Characteristics)
		}
		if len(f.COFFSymbols) != 1 || f.COFFSymbols[0].StorageClass != 3 || f.COFFSymbols[0].SectionNumber != 1 {
			t.Fatalf("%s: the one symbol is the section's own: %+v", arch, f.COFFSymbols)
		}
		data, _ := s.Data()
		tree, err := readTree(data, 0)
		if err != nil {
			t.Fatalf("%s: %v", arch, err)
		}
		// Every data entry's address is made by the linker: a relocation of the image's own kind (ADDR32NB) on it.
		if len(s.Relocs) != len(tree) {
			t.Errorf("%s: %d relocations for %d resources", arch, len(s.Relocs), len(tree))
		}
		for _, r := range s.Relocs {
			if r.Type != c.reloc || r.SymbolTableIndex != 0 || int(r.VirtualAddress)+4 > len(data) {
				t.Errorf("%s: relocation %+v", arch, r)
			}
		}
	}
}

func TestTheResourcesReadBackAsWritten(t *testing.T) {
	r := Client("0.5.0")
	data, _ := syso(t, "amd64").Sections[0].Data()
	tree, err := readTree(data, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(tree[key{24, 1, 0x409}], r.Manifest) {
		t.Errorf("the manifest (RT_MANIFEST 1) does not read back as written")
	}
	strs := versionStrings(t, tree[key{16, 1, 0x409}])
	for k, v := range map[string]string{"FileDescription": "Sleutel client", "ProductName": "Sleutel client", "FileVersion": "0.5.0", "ProductVersion": "0.5.0", "OriginalFilename": "sleutel-client.exe", "InternalName": "sleutel-client"} {
		if strs[k] != v {
			t.Errorf("version information %s = %q, want %q", k, strs[k], v)
		}
	}
	fixed := tree[key{16, 1, 0x409}][40:92]
	if binary.LittleEndian.Uint32(fixed) != 0xfeef04bd || binary.LittleEndian.Uint32(fixed[8:]) != 0x00000005 || binary.LittleEndian.Uint32(fixed[12:]) != 0x00000000 {
		t.Errorf("VS_FIXEDFILEINFO: % x", fixed[:16])
	}
	group := tree[key{14, 1, 0x409}]
	if len(group) < 6 || binary.LittleEndian.Uint16(group[2:]) != 1 {
		t.Fatalf("RT_GROUP_ICON 1: % x", group)
	}
	n := int(binary.LittleEndian.Uint16(group[4:]))
	sizes := map[int]bool{}
	for i := 0; i < n; i++ {
		e := group[6+14*i:]
		w := int(e[0])
		if w == 0 {
			w = 256
		}
		id := uint32(binary.LittleEndian.Uint16(e[12:]))
		img := tree[key{3, id, 0x409}]
		if len(img) == 0 || binary.LittleEndian.Uint32(e[8:]) != uint32(len(img)) {
			t.Errorf("icon %d (%d px): %d bytes, the group says %d", id, w, len(img), binary.LittleEndian.Uint32(e[8:]))
		}
		sizes[w] = true
	}
	for _, s := range []int{16, 20, 24, 32, 48, 256} {
		if !sizes[s] {
			t.Errorf("no icon of %d px: %v", s, sizes)
		}
	}
}

// versionStrings reads the strings of a VS_VERSIONINFO.
func versionStrings(t *testing.T, b []byte) map[string]string {
	t.Helper()
	out := map[string]string{}
	var walk func(b []byte)
	walk = func(b []byte) {
		for len(b) >= 6 {
			l := int(binary.LittleEndian.Uint16(b))
			if l < 6 || l > len(b) {
				t.Fatalf("a block of %d bytes in %d", l, len(b))
			}
			blk := b[:l]
			vl, typ := int(binary.LittleEndian.Uint16(blk[2:])), binary.LittleEndian.Uint16(blk[4:])
			i := 6
			var k []uint16
			for i+1 < len(blk) {
				c := binary.LittleEndian.Uint16(blk[i:])
				i += 2
				if c == 0 {
					break
				}
				k = append(k, c)
			}
			name := string(utf16.Decode(k))
			i = (i + 3) &^ 3
			if typ == 1 && vl > 0 && name != "StringFileInfo" && len(name) != 8 {
				var v []uint16
				for j := 0; j < vl && i+1 < len(blk); j++ {
					c := binary.LittleEndian.Uint16(blk[i:])
					i += 2
					if c == 0 {
						break
					}
					v = append(v, c)
				}
				out[name] = string(utf16.Decode(v))
			} else {
				if typ == 0 {
					i += vl
				}
				i = (i + 3) &^ 3
				if i < len(blk) {
					walk(blk[i:])
				}
			}
			next := (l + 3) &^ 3
			if next >= len(b) {
				return
			}
			b = b[next:]
		}
	}
	walk(b)
	return out
}

func TestTheManifestAsksForNoAdministratorAndForPerMonitorV2Awareness(t *testing.T) {
	m := Client("0.5.0").Manifest
	if err := xml.Unmarshal(m, new(struct{})); err != nil {
		t.Fatalf("the manifest is not XML: %v", err)
	}
	for _, s := range []string{
		`<requestedExecutionLevel level="asInvoker" uiAccess="false"/>`,
		`<dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>`,
		`<dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>`,
		`<supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>`, // Windows 10 and 11
	} {
		if !bytes.Contains(m, []byte(s)) {
			t.Errorf("the manifest lacks %s", s)
		}
	}
	for _, s := range []string{"requireAdministrator", "highestAvailable", `uiAccess="true"`, "assemblyIdentity"} {
		if bytes.Contains(m, []byte(s)) {
			t.Errorf("the manifest holds %s", s)
		}
	}
}

func TestTheSameVersionMakesTheSameBytes(t *testing.T) {
	a, _ := Syso("amd64", Client("0.5.0"))
	b, _ := Syso("amd64", Client("0.5.0"))
	if !bytes.Equal(a, b) {
		t.Error("two runs wrote different bytes")
	}
	for _, v := range []string{"", "none", "1.2", "1.2.3.4.5", "1.x.3", "70000.0.0"} {
		if _, err := Syso("amd64", Client(v)); err == nil {
			t.Errorf("version %q was taken", v)
		}
	}
	if _, err := Syso("386", Client("0.5.0")); err == nil {
		t.Error("a system the client is not built for was taken")
	}
}

func TestGoLinksTheResourcesIntoAWindowsProgram(t *testing.T) {
	gobin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("no go here")
	}
	for _, arch := range []string{"amd64", "arm64"} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "go.mod"), []byte("module probe\n\ngo 1.24\n"), 0o644)
		os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\n\nfunc main() {}\n"), 0o644)
		if err := Write(filepath.Join(dir, "rsrc_windows_"+arch+".syso"), arch, Client("0.5.0")); err != nil {
			t.Fatal(err)
		}
		exe := filepath.Join(dir, "probe.exe")
		cmd := exec.Command(gobin, "build", "-trimpath", "-ldflags", "-H windowsgui", "-o", exe, ".")
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GOOS=windows", "GOARCH="+arch, "CGO_ENABLED=0", "GOTOOLCHAIN=local", "GOFLAGS=")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", arch, err, out)
		}
		f, err := pe.Open(exe)
		if err != nil {
			t.Fatal(err)
		}
		s := f.Section(".rsrc")
		if s == nil {
			t.Fatalf("%s: the program has no resources", arch)
		}
		data, _ := s.Data()
		tree, err := readTree(data[:s.VirtualSize], s.VirtualAddress)
		if err != nil {
			t.Fatalf("%s: %v", arch, err)
		}
		if !bytes.Equal(tree[key{24, 1, 0x409}], Client("0.5.0").Manifest) {
			t.Errorf("%s: the program's manifest is not the one written", arch)
		}
		if versionStrings(t, tree[key{16, 1, 0x409}])["FileDescription"] != "Sleutel client" {
			t.Errorf("%s: Windows would not list the program as Sleutel client", arch)
		}
		if oh, ok := f.OptionalHeader.(*pe.OptionalHeader64); !ok || oh.Subsystem != 2 {
			t.Errorf("%s: not a program of the Windows desktop (subsystem %v)", arch, f.OptionalHeader)
		}
		f.Close()
		if strings.Contains(string(data), dir) {
			t.Errorf("%s: the resources hold the folder they were built in", arch)
		}
	}
}
