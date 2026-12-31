// Command winres writes the resources of the Sleutel client for Windows into an object file that Go links into the
// program (rsrc_windows_<arch>.syso beside the package's files): the manifest, the version information and the icon
// (DESIGN device-control §6.3, decision 2 of P7). It is the repository's own, so the release build needs no tool from
// elsewhere, and its bytes depend only on the version, so that two builds of one commit are the same.
//
//	winres -arch amd64|arm64 -version 0.5.0 -o rsrc_windows_amd64.syso
//
// Why each:
//   - the manifest asks for no administrator (asInvoker, so that Windows' guess at installers never asks for one) and
//     makes the process per-monitor-v2 DPI aware before its first window, so that every coordinate is a physical pixel;
//   - the version information's FileDescription is the name Windows lists the program by in Settings (Startup apps,
//     Other system tray icons, the text of the first run's tray hint) and in Task Manager;
//   - the icon is the client's own in the colour of a client that is connected, as Explorer and those lists show it.
//
// clients/build.sh runs it on a copy of the client's source for each Windows build; it is never part of a release.
package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"

	"sleutel/client/internal/app"
	"sleutel/client/internal/ui"
	"sleutel/client/internal/ui/win"
)

// Resources are what the program carries: the manifest, the version information and the icon's pictures.
type Resources struct {
	Manifest []byte
	Version  string // a.b.c, each at most 65535
	Name     string // FileDescription and ProductName
	File     string // OriginalFilename
	Icons    []image.Image
}

// manifest is the client's manifest: no administrator, Windows 10 and 11, per-monitor-v2 DPI awareness (with the older
// per-monitor awareness for a Windows 10 before 1703). No assemblyIdentity: an application needs none, and a wrong one
// stops the program from starting at all.
const manifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <description>Sleutel client</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </windowsSettings>
  </application>
</assembly>
`

// Client is the Sleutel client's resources for a version.
func Client(version string) Resources {
	r := Resources{Manifest: []byte(manifest), Version: version, Name: app.Name, File: "sleutel-client.exe"}
	for _, s := range []int{16, 20, 24, 32, 40, 48, 64, 256} {
		r.Icons = append(r.Icons, win.IconPicture(ui.TrayIdle, s))
	}
	return r
}

// The numbers of the resource types (winuser.h) and of the language of every resource (English, United States).
const (
	rtIcon      = 3
	rtGroupIcon = 14
	rtVersion   = 16
	rtManifest  = 24
	langEnUS    = 0x0409
)

func versionParts(v string) ([4]uint16, error) {
	var out [4]uint16
	ps := strings.Split(v, ".")
	if len(ps) != 3 {
		return out, fmt.Errorf("the version %q is not a.b.c", v)
	}
	for i, p := range ps {
		n, err := strconv.ParseUint(p, 10, 16)
		if err != nil {
			return out, fmt.Errorf("the version %q is not a.b.c of numbers up to 65535", v)
		}
		out[i] = uint16(n)
	}
	return out, nil
}

// A block of VS_VERSIONINFO: its key, its value (binary, or text of so many UTF-16 units) and the blocks under it.
type block struct {
	key      string
	text     bool
	value    []byte
	valueLen int
	children []block
}

func u16(s string) []byte {
	var b bytes.Buffer
	for _, c := range utf16.Encode([]rune(s)) {
		binary.Write(&b, binary.LittleEndian, c)
	}
	return append(b.Bytes(), 0, 0)
}

func pad4(b *bytes.Buffer) {
	for b.Len()%4 != 0 {
		b.WriteByte(0)
	}
}

func (k block) bytes() []byte {
	var b bytes.Buffer
	b.Write([]byte{0, 0}) // wLength, set below
	binary.Write(&b, binary.LittleEndian, uint16(k.valueLen))
	typ := uint16(0)
	if k.text {
		typ = 1
	}
	binary.Write(&b, binary.LittleEndian, typ)
	b.Write(u16(k.key))
	pad4(&b)
	b.Write(k.value)
	for _, c := range k.children {
		pad4(&b)
		b.Write(c.bytes())
	}
	out := b.Bytes()
	binary.LittleEndian.PutUint16(out, uint16(len(out)))
	return out
}

func str(key, value string) block {
	return block{key: key, text: true, value: u16(value), valueLen: len(utf16.Encode([]rune(value))) + 1}
}

// versionInfo is the VS_VERSIONINFO of the program: VS_FIXEDFILEINFO with the version, and the strings Windows reads.
func versionInfo(r Resources) ([]byte, error) {
	v, err := versionParts(r.Version)
	if err != nil {
		return nil, err
	}
	var fixed bytes.Buffer
	for _, x := range []uint32{
		0xfeef04bd, 0x00010000, // the signature and the structure's version
		uint32(v[0])<<16 | uint32(v[1]), uint32(v[2]) << 16, // FileVersion
		uint32(v[0])<<16 | uint32(v[1]), uint32(v[2]) << 16, // ProductVersion
		0x3f, 0, // the flags that count, none set
		0x00040004, // VOS_NT_WINDOWS32
		1,          // VFT_APP
		0, 0, 0,    // subtype, date
	} {
		binary.Write(&fixed, binary.LittleEndian, x)
	}
	name := strings.TrimSuffix(r.File, ".exe")
	strs := []block{str("CompanyName", "Sleutel"), str("FileDescription", r.Name), str("FileVersion", r.Version), str("InternalName", name),
		str("OriginalFilename", r.File), str("ProductName", r.Name), str("ProductVersion", r.Version)}
	root := block{key: "VS_VERSION_INFO", value: fixed.Bytes(), valueLen: fixed.Len(), children: []block{
		{key: "StringFileInfo", text: true, children: []block{{key: "040904b0", text: true, children: strs}}},
		{key: "VarFileInfo", text: true, children: []block{{key: "Translation", value: []byte{0x09, 0x04, 0xb0, 0x04}, valueLen: 4}}},
	}}
	return root.bytes(), nil
}

// iconImage is one picture of the icon as an icon resource holds it: a 32-bit DIB with its mask below 256 px, PNG at 256.
func iconImage(img image.Image) ([]byte, error) {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	var out bytes.Buffer
	if w >= 256 {
		err := png.Encode(&out, img)
		return out.Bytes(), err
	}
	maskRow := ((w + 31) / 32) * 4
	for _, x := range []any{uint32(40), int32(w), int32(2 * h), uint16(1), uint16(32), uint32(0), uint32(w*h*4 + maskRow*h), int32(0), int32(0), uint32(0), uint32(0)} {
		binary.Write(&out, binary.LittleEndian, x)
	}
	for y := h - 1; y >= 0; y-- { // bottom-up
		for x := 0; x < w; x++ {
			// An icon's DIB holds straight alpha, not the premultiplied colours of image.RGBA.
			c := color.NRGBAModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.NRGBA)
			out.Write([]byte{c.B, c.G, c.R, c.A})
		}
	}
	mask := make([]byte, maskRow*h) // the alpha decides; an all-clear AND mask
	out.Write(mask)
	return out.Bytes(), nil
}

// A res is one resource of the tree.
type res struct {
	typ, id uint32
	data    []byte
}

func resources(r Resources) ([]res, error) {
	if len(r.Manifest) == 0 {
		return nil, errors.New("no manifest")
	}
	vi, err := versionInfo(r)
	if err != nil {
		return nil, err
	}
	out := []res{{rtManifest, 1, r.Manifest}, {rtVersion, 1, vi}}
	var group bytes.Buffer
	binary.Write(&group, binary.LittleEndian, [3]uint16{0, 1, uint16(len(r.Icons))})
	for i, img := range r.Icons {
		data, err := iconImage(img)
		if err != nil {
			return nil, err
		}
		id := uint32(i + 1)
		out = append(out, res{rtIcon, id, data})
		w := img.Bounds().Dx()
		if w >= 256 {
			w = 0
		}
		group.Write([]byte{byte(w), byte(w), 0, 0})
		binary.Write(&group, binary.LittleEndian, uint16(1))
		binary.Write(&group, binary.LittleEndian, uint16(32))
		binary.Write(&group, binary.LittleEndian, uint32(len(data)))
		binary.Write(&group, binary.LittleEndian, uint16(id))
	}
	out = append(out, res{rtGroupIcon, 1, group.Bytes()})
	return out, nil
}

// section lays out the .rsrc section: the directories (types, then numbers, then languages, each sorted by number),
// the data entries, then the data, each on 8 bytes. It gives the section and where each data entry's address is, for
// the relocations that make those offsets addresses of the program.
func section(rs []res) ([]byte, []uint32) {
	sort.Slice(rs, func(i, j int) bool {
		if rs[i].typ != rs[j].typ {
			return rs[i].typ < rs[j].typ
		}
		return rs[i].id < rs[j].id
	})
	var types []uint32
	byType := map[uint32][]int{}
	for i, r := range rs {
		if len(byType[r.typ]) == 0 {
			types = append(types, r.typ)
		}
		byType[r.typ] = append(byType[r.typ], i)
	}
	dirSize := func(n int) uint32 { return 16 + 8*uint32(n) }
	// Where each part goes.
	size := dirSize(len(types))
	typeDir := map[uint32]uint32{}
	for _, t := range types {
		typeDir[t] = size
		size += dirSize(len(byType[t]))
	}
	langDir := make([]uint32, len(rs))
	for i := range rs {
		langDir[i] = size
		size += dirSize(1)
	}
	entry := make([]uint32, len(rs))
	for i := range rs {
		entry[i] = size
		size += 16
	}
	data := make([]uint32, len(rs))
	for i, r := range rs {
		size = (size + 7) &^ 7
		data[i] = size
		size += uint32(len(r.data))
	}
	out := make([]byte, (size+7)&^7)
	put := func(o, v uint32) { binary.LittleEndian.PutUint32(out[o:], v) }
	dir := func(o uint32, n int) { binary.LittleEndian.PutUint16(out[o+14:], uint16(n)) } // all entries by number
	dir(0, len(types))
	for i, t := range types {
		put(16+8*uint32(i), t)
		put(16+8*uint32(i)+4, 0x80000000|typeDir[t])
		dir(typeDir[t], len(byType[t]))
		for j, ri := range byType[t] {
			put(typeDir[t]+16+8*uint32(j), rs[ri].id)
			put(typeDir[t]+16+8*uint32(j)+4, 0x80000000|langDir[ri])
		}
	}
	for i, r := range rs {
		dir(langDir[i], 1)
		put(langDir[i]+16, langEnUS)
		put(langDir[i]+20, entry[i])
		put(entry[i], data[i]) // the section's offset now; the linker adds the section's address
		put(entry[i]+4, uint32(len(r.data)))
		copy(out[data[i]:], r.data)
	}
	return out, entry
}

// Syso is the COFF object of the resources for a Windows architecture.
func Syso(arch string, r Resources) ([]byte, error) {
	var machine, reloc uint16
	switch arch {
	case "amd64":
		machine, reloc = 0x8664, 3 // IMAGE_REL_AMD64_ADDR32NB
	case "arm64":
		machine, reloc = 0xaa64, 2 // IMAGE_REL_ARM64_ADDR32NB
	default:
		return nil, fmt.Errorf("the Windows client is not built for %q", arch)
	}
	rs, err := resources(r)
	if err != nil {
		return nil, err
	}
	sec, relocAt := section(rs)
	const headers = 20 + 40
	relocs := headers + uint32(len(sec))
	symbols := relocs + 10*uint32(len(relocAt))
	var b bytes.Buffer
	w := func(v any) { binary.Write(&b, binary.LittleEndian, v) }
	// IMAGE_FILE_HEADER: one section, no time (the same bytes every build), one symbol.
	w(machine)
	w(uint16(1))
	w(uint32(0))
	w(symbols)
	w(uint32(1))
	w(uint16(0))
	w(uint16(0))
	// IMAGE_SECTION_HEADER of .rsrc: initialized data, read only.
	b.WriteString(".rsrc\x00\x00\x00")
	w(uint32(0))
	w(uint32(0))
	w(uint32(len(sec)))
	w(uint32(headers))
	w(relocs)
	w(uint32(0))
	w(uint16(len(relocAt)))
	w(uint16(0))
	w(uint32(0x40000040))
	b.Write(sec)
	for _, at := range relocAt {
		w(at)
		w(uint32(0)) // the section's own symbol
		w(reloc)
	}
	// The symbol of the section: .rsrc, static, in section 1.
	b.WriteString(".rsrc\x00\x00\x00")
	w(uint32(0))
	w(int16(1))
	w(uint16(0))
	w(uint8(3))
	w(uint8(0))
	w(uint32(4)) // an empty string table
	return b.Bytes(), nil
}

// Write writes the object file of the resources for arch.
func Write(path, arch string, r Resources) error {
	b, err := Syso(arch, r)
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

func main() {
	arch := flag.String("arch", "", "amd64 or arm64")
	version := flag.String("version", app.Version, "the client's version, a.b.c")
	out := flag.String("o", "", "the object file to write")
	flag.Parse()
	if *out == "" {
		fmt.Fprintln(os.Stderr, "Usage: winres -arch amd64|arm64 -version a.b.c -o rsrc_windows_<arch>.syso")
		os.Exit(2)
	}
	if err := Write(*out, *arch, Client(*version)); err != nil {
		fmt.Fprintln(os.Stderr, "winres:", err)
		os.Exit(1)
	}
}
