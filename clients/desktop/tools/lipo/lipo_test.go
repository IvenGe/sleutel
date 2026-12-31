package main

import (
	"bytes"
	"debug/macho"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
)

// thin builds a small Go program for macOS on one architecture, as build.sh builds the client.
func thin(t *testing.T, dir, arch string) []byte {
	t.Helper()
	src := filepath.Join(dir, "src")
	os.MkdirAll(src, 0o755)
	os.WriteFile(filepath.Join(src, "go.mod"), []byte("module probe\n\ngo 1.21\n"), 0o644)
	os.WriteFile(filepath.Join(src, "main.go"), []byte("package main\n\nfunc main() { println(\"probe\") }\n"), 0o644)
	out := filepath.Join(dir, "probe-"+arch)
	goBin := filepath.Join(runtime.GOROOT(), "bin", "go")
	cmd := exec.Command(goBin, "build", "-trimpath", "-buildvcs=false", "-ldflags", "-w -buildid=", "-o", out, ".")
	cmd.Dir = src
	cmd.Env = append(os.Environ(), "GOOS=darwin", "GOARCH="+arch, "CGO_ENABLED=0", "GOTOOLCHAIN=local", "GOFLAGS=-mod=mod")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go build for darwin/%s: %v\n%s", arch, err, b)
	}
	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The universal program of the bundle (DESIGN device-control §6.4): the arm64 and the amd64 builds joined into one fat
// Mach-O by the repository's own lipo, read back with Go's debug/macho: both slices, each the bytes it was built as, at
// the alignment Apple's lipo gives them (2^14 for arm64, 2^12 for x86_64), x86_64 first; and the same bytes every time.
func TestTheUniversalProgramHoldsBothSlicesAsTheyWereBuilt(t *testing.T) {
	dir := t.TempDir()
	arm, amd := thin(t, dir, "arm64"), thin(t, dir, "amd64")
	var fat bytes.Buffer
	if err := Join(&fat, [][]byte{arm, amd}); err != nil {
		t.Fatal(err)
	}
	ff, err := macho.NewFatFile(bytes.NewReader(fat.Bytes()))
	if err != nil {
		t.Fatalf("debug/macho does not read it: %v", err)
	}
	if ff.Magic != macho.MagicFat || len(ff.Arches) != 2 {
		t.Fatalf("magic %x, %d slices", ff.Magic, len(ff.Arches))
	}
	want := []struct {
		cpu   macho.Cpu
		align uint32
		bytes []byte
	}{{macho.CpuAmd64, 12, amd}, {macho.CpuArm64, 14, arm}}
	for i, w := range want {
		a := ff.Arches[i]
		if a.Cpu != w.cpu || a.Align != w.align || a.Offset%(1<<w.align) != 0 {
			t.Errorf("slice %d: cpu %v align %d offset %d; want cpu %v align %d", i, a.Cpu, a.Align, a.Offset, w.cpu, w.align)
		}
		if got := fat.Bytes()[a.Offset : a.Offset+a.Size]; !bytes.Equal(got, w.bytes) {
			t.Errorf("slice %d is not the program as it was built", i)
		}
		if a.Type != macho.TypeExec || a.Symtab == nil {
			t.Errorf("slice %d: type %v, symbols %v", i, a.Type, a.Symtab != nil)
		}
	}
	var again bytes.Buffer
	if err := Join(&again, [][]byte{amd, arm}); err != nil || !bytes.Equal(again.Bytes(), fat.Bytes()) {
		t.Error("the same slices, given in another order, gave other bytes")
	}
	// Split gives the slices back, by the names the release check reads them by.
	parts, err := Split(fat.Bytes())
	if err != nil || len(parts) != 2 || !bytes.Equal(parts["arm64"], arm) || !bytes.Equal(parts["x86_64"], amd) {
		t.Errorf("Split: %v, %d parts", err, len(parts))
	}
	if _, err := Split(arm); err == nil {
		t.Error("a thin program is no fat one")
	}
	if err := Join(&again, [][]byte{arm, arm}); err == nil {
		t.Error("two slices of one architecture")
	}
	if err := Join(&again, [][]byte{arm, []byte("MZ not a Mach-O at all")}); err == nil {
		t.Error("a file that is no Mach-O")
	}
}

// The tool joins the files build.sh gives it, and splits a fat file into a folder for check-release.sh.
func TestTheToolJoinsAndSplitsFiles(t *testing.T) {
	dir := t.TempDir()
	arm, amd := thin(t, dir, "arm64"), thin(t, dir, "amd64")
	a, b, out := filepath.Join(dir, "a"), filepath.Join(dir, "b"), filepath.Join(dir, "fat")
	os.WriteFile(a, arm, 0o755)
	os.WriteFile(b, amd, 0o755)
	if err := run([]string{"-create", "-o", out, a, b}); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(out); err != nil || fi.Mode().Perm() != 0o755 {
		t.Fatalf("%v %v", fi, err)
	}
	split := filepath.Join(dir, "split")
	if err := run([]string{"-split", split, out}); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string][]byte{"arm64": arm, "x86_64": amd} {
		if got, err := os.ReadFile(filepath.Join(split, name)); err != nil || !bytes.Equal(got, want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := run([]string{"-create", "-o", out, a}); err == nil {
		t.Error("a universal program of one slice")
	}
}
