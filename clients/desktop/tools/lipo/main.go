// Command lipo joins the arm64 and the amd64 builds of the Sleutel client for macOS into one universal (fat) Mach-O,
// the program of Sleutel client.app (DESIGN device-control §6.4), and splits one again for clients/check-release.sh. It
// is the repository's own, so that the release is made here with no Apple tool, and its bytes depend only on the
// slices given: each slice is copied as it was built, at the alignment Apple's lipo gives it (2^14 for arm64, 2^12 for
// x86_64), in the order of their CPU types (x86_64 first, as Apple's lipo writes them).
//
//	lipo -create -o sleutel-client sleutel-client-arm64 sleutel-client-amd64
//	lipo -split <folder> sleutel-client          writes <folder>/arm64 and <folder>/x86_64
package main

import (
	"bytes"
	"debug/macho"
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
)

const (
	fatMagic   = 0xcafebabe // FAT_MAGIC, big-endian, with 32-bit offsets
	fatHeader  = 8
	fatArchLen = 20
)

// arch is one slice: its CPU from its own header, its alignment and its bytes.
type arch struct {
	cpu, sub uint32
	align    uint32
	data     []byte
}

var alignOf = map[macho.Cpu]uint32{macho.CpuArm64: 14, macho.CpuAmd64: 12}

var nameOf = map[macho.Cpu]string{macho.CpuArm64: "arm64", macho.CpuAmd64: "x86_64"}

func slice(b []byte) (arch, error) {
	f, err := macho.NewFile(bytes.NewReader(b))
	if err != nil {
		return arch{}, fmt.Errorf("not a Mach-O program: %v", err)
	}
	if f.Magic != macho.Magic64 {
		return arch{}, errors.New("not a 64-bit Mach-O program")
	}
	a, ok := alignOf[f.Cpu]
	if !ok {
		return arch{}, fmt.Errorf("a slice for %v is not one the client is built for", f.Cpu)
	}
	return arch{cpu: uint32(f.Cpu), sub: f.SubCpu, align: a, data: b}, nil
}

// Join writes the universal program of the slices given: one of each CPU, at least two.
func Join(w io.Writer, slices [][]byte) error {
	if len(slices) < 2 {
		return errors.New("a universal program holds at least two slices")
	}
	var as []arch
	seen := map[uint32]bool{}
	for _, b := range slices {
		a, err := slice(b)
		if err != nil {
			return err
		}
		if seen[a.cpu] {
			return fmt.Errorf("two slices for %v", macho.Cpu(a.cpu))
		}
		seen[a.cpu] = true
		as = append(as, a)
	}
	sort.Slice(as, func(i, j int) bool { return as[i].cpu < as[j].cpu })
	var head bytes.Buffer
	binary.Write(&head, binary.BigEndian, []uint32{fatMagic, uint32(len(as))})
	offset := uint64(fatHeader + fatArchLen*len(as))
	offsets := make([]uint64, len(as))
	for i, a := range as {
		step := uint64(1) << a.align
		offset = (offset + step - 1) / step * step
		offsets[i] = offset
		offset += uint64(len(a.data))
	}
	if offset > 1<<32-1 {
		return errors.New("a universal program over 4 GB")
	}
	for i, a := range as {
		binary.Write(&head, binary.BigEndian, []uint32{a.cpu, a.sub, uint32(offsets[i]), uint32(len(a.data)), a.align})
	}
	out := head.Bytes()
	for i, a := range as {
		out = append(out, make([]byte, int(offsets[i])-len(out))...)
		out = append(out, a.data...)
	}
	_, err := w.Write(out)
	return err
}

// Split gives the slices of a universal program by the names Apple gives their CPUs (arm64, x86_64).
func Split(b []byte) (map[string][]byte, error) {
	ff, err := macho.NewFatFile(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("not a universal program: %v", err)
	}
	out := map[string][]byte{}
	for _, a := range ff.Arches {
		name, ok := nameOf[a.Cpu]
		if !ok {
			name = fmt.Sprintf("cpu-%d", a.Cpu)
		}
		if uint64(a.Offset)+uint64(a.Size) > uint64(len(b)) {
			return nil, errors.New("a slice past the end of the file")
		}
		out[name] = append([]byte{}, b[a.Offset:a.Offset+a.Size]...)
	}
	return out, nil
}

func run(args []string) error {
	fs := flag.NewFlagSet("lipo", flag.ContinueOnError)
	create := fs.Bool("create", false, "join the slices given into one universal program")
	out := fs.String("o", "", "the universal program to write (with -create)")
	split := fs.String("split", "", "the folder to split a universal program into")
	if err := fs.Parse(args); err != nil {
		return err
	}
	switch {
	case *create && *out != "":
		var slices [][]byte
		for _, p := range fs.Args() {
			b, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			slices = append(slices, b)
		}
		var b bytes.Buffer
		if err := Join(&b, slices); err != nil {
			return err
		}
		if err := os.WriteFile(*out, b.Bytes(), 0o755); err != nil {
			return err
		}
		return os.Chmod(*out, 0o755) // whatever the umask: the program runs
	case *split != "" && fs.NArg() == 1:
		b, err := os.ReadFile(fs.Arg(0))
		if err != nil {
			return err
		}
		parts, err := Split(b)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(*split, 0o700); err != nil {
			return err
		}
		for name, p := range parts {
			if err := os.WriteFile(filepath.Join(*split, name), p, 0o700); err != nil {
				return err
			}
		}
		return nil
	}
	return errors.New("usage: lipo -create -o <out> <slice> <slice>... | lipo -split <folder> <universal program>")
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "lipo:", err)
		os.Exit(1)
	}
}
