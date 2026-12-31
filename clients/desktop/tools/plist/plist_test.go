package main

import (
	"bytes"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"sleutel/client/internal/app"
)

// The Info.plist the bundle holds (DESIGN device-control §6.4), read back by the repository's own plist reader: the
// bundle's identifier (the client's permanent one, open question 3), its program, its name and version, a menu-bar
// app (LSUIElement), macOS 14 and later, and the texts macOS shows when a command asks for the Desktop, Documents or
// Downloads folder.
func TestTheInfoPlistOfTheBundleReadsBackAsTheDesignSays(t *testing.T) {
	var b bytes.Buffer
	if err := Write(&b, Info("0.5.0")); err != nil {
		t.Fatal(err)
	}
	got, err := Read(bytes.NewReader(b.Bytes()))
	if err != nil {
		t.Fatalf("%v\n%s", err, b.String())
	}
	folders := "Sleutel client wants to use this folder for Files, as you allowed in its terms."
	want := map[string]any{
		"CFBundleDevelopmentRegion":         "en",
		"CFBundleDisplayName":               "Sleutel client",
		"CFBundleExecutable":                "sleutel-client",
		"CFBundleIdentifier":                app.AppID,
		"CFBundleInfoDictionaryVersion":     "6.0",
		"CFBundleName":                      "Sleutel client",
		"CFBundlePackageType":               "APPL",
		"CFBundleShortVersionString":        "0.5.0",
		"CFBundleVersion":                   "0.5.0",
		"LSMinimumSystemVersion":            "14.0",
		"LSUIElement":                       true,
		"NSHighResolutionCapable":           true,
		"NSDesktopFolderUsageDescription":   folders,
		"NSDocumentsFolderUsageDescription": folders,
		"NSDownloadsFolderUsageDescription": folders,
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("read back:\n%v\nwant\n%v", got, want)
	}
	s := b.String()
	if !strings.HasPrefix(s, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n") {
		t.Errorf("not an Apple XML plist:\n%s", s)
	}
	if strings.Index(s, "CFBundleDevelopmentRegion") > strings.Index(s, "CFBundleExecutable") {
		t.Error("the keys are written in their order, as plutil writes them")
	}
}

// The writer escapes what XML must, and the reader reads every type the writer writes and refuses what is not a
// plist; the same version gives the same bytes, so that two builds of one commit are the same.
func TestThePlistWriterAndReaderAgree(t *testing.T) {
	in := map[string]any{"a&b": "<x> & \"y\" 'z' é 😀", "on": true, "off": false, "n": 42, "list": []any{"one", true, 7}, "sub": map[string]any{"k": "v"}}
	var b bytes.Buffer
	if err := Write(&b, in); err != nil {
		t.Fatal(err)
	}
	got, err := Read(&b)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, in) {
		t.Errorf("read back %v, want %v", got, in)
	}
	for _, bad := range []string{"", "<plist><array/></plist>", "<plist><dict><key>a</key></dict></plist>", "<plist><dict><string>x</string></dict></plist>", "<plist><dict><key>a</key><date>x</date></dict></plist>"} {
		if _, err := Read(strings.NewReader(bad)); err == nil {
			t.Errorf("%q read as a plist", bad)
		}
	}
	if err := Write(&b, map[string]any{"f": 1.5}); err == nil {
		t.Error("a type the writer does not know is refused")
	}
	var one, two bytes.Buffer
	Write(&one, Info("1.2.3"))
	Write(&two, Info("1.2.3"))
	if !bytes.Equal(one.Bytes(), two.Bytes()) {
		t.Error("the same version gave other bytes")
	}
}

// The tool writes the file build.sh puts in the bundle.
func TestTheToolWritesTheBundlesInfoPlist(t *testing.T) {
	out := filepath.Join(t.TempDir(), "Info.plist")
	if err := run([]string{"-version", "0.7.1", "-o", out}); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(out)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	got, err := Read(f)
	if err != nil || got["CFBundleVersion"] != "0.7.1" || got["CFBundleIdentifier"] != app.AppID {
		t.Errorf("%v %v", got, err)
	}
	if err := run([]string{"-o", out}); err == nil {
		t.Error("a bundle without its version")
	}
	if err := run([]string{"-version", "0.7.1;rm", "-o", out}); err == nil {
		t.Error("a version that is not numbers and dots")
	}
}
