// Command plist writes the Info.plist of Sleutel client.app (DESIGN device-control §6.4), with an XML plist writer and
// reader of the repository's own, so that the release build needs no tool from elsewhere and its test reads the file
// back. Its bytes depend only on the version, so that two builds of one commit are the same.
//
//	plist -version 0.5.0 -o "Sleutel client.app/Contents/Info.plist"
//
// What the bundle says to macOS:
//   - its identifier, the client's permanent one, on which macOS keys the person's grants, the Keychain items' access
//     list and the start at sign-in (open question 3);
//   - its program, name and version;
//   - LSUIElement: an app of the menu bar only, with no Dock icon;
//   - LSMinimumSystemVersion 14.0;
//   - the texts macOS shows when a command, or later Files (P11), asks for the Desktop, Documents or Downloads folder.
//
// clients/build.sh runs it for the macOS bundle; it is never part of a release.
package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"sleutel/client/internal/app"
)

// folderText is what macOS shows when Sleutel client, or a command it runs, asks for one of the person's folders.
const folderText = "Sleutel client wants to use this folder for Files, as you allowed in its terms."

// Info is the dictionary of the bundle's Info.plist.
func Info(version string) map[string]any {
	return map[string]any{
		"CFBundleDevelopmentRegion":         "en",
		"CFBundleDisplayName":               app.Name,
		"CFBundleExecutable":                app.BundleProgram,
		"CFBundleIdentifier":                app.BundleID,
		"CFBundleInfoDictionaryVersion":     "6.0",
		"CFBundleName":                      app.Name,
		"CFBundlePackageType":               "APPL",
		"CFBundleShortVersionString":        version,
		"CFBundleVersion":                   version,
		"LSMinimumSystemVersion":            app.MacMinimum,
		"LSUIElement":                       true,
		"NSHighResolutionCapable":           true,
		"NSDesktopFolderUsageDescription":   folderText,
		"NSDocumentsFolderUsageDescription": folderText,
		"NSDownloadsFolderUsageDescription": folderText,
	}
}

const header = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
`

// Write writes a dictionary as an XML plist: keys in their order (as plutil writes them), strings, bools, integers,
// arrays and dictionaries; anything else is refused.
func Write(w io.Writer, d map[string]any) error {
	var b bytes.Buffer
	b.WriteString(header)
	if err := value(&b, d, 0); err != nil {
		return err
	}
	b.WriteString("</plist>\n")
	_, err := w.Write(b.Bytes())
	return err
}

func esc(s string) string {
	var b bytes.Buffer
	xml.EscapeText(&b, []byte(s))
	return b.String()
}

func value(b *bytes.Buffer, v any, depth int) error {
	in := strings.Repeat("\t", depth)
	switch x := v.(type) {
	case string:
		b.WriteString(in + "<string>" + esc(x) + "</string>\n")
	case bool:
		b.WriteString(in + "<" + strconv.FormatBool(x) + "/>\n")
	case int:
		b.WriteString(in + "<integer>" + strconv.Itoa(x) + "</integer>\n")
	case []any:
		b.WriteString(in + "<array>\n")
		for _, e := range x {
			if err := value(b, e, depth+1); err != nil {
				return err
			}
		}
		b.WriteString(in + "</array>\n")
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		b.WriteString(in + "<dict>\n")
		for _, k := range keys {
			b.WriteString(in + "\t<key>" + esc(k) + "</key>\n")
			if err := value(b, x[k], depth+1); err != nil {
				return err
			}
		}
		b.WriteString(in + "</dict>\n")
	default:
		return fmt.Errorf("plist: a %T is not written", v)
	}
	return nil
}

// Read reads an XML plist whose top is a dictionary, with the types Write writes.
func Read(r io.Reader) (map[string]any, error) {
	dec := xml.NewDecoder(r)
	for {
		tok, err := dec.Token()
		if err != nil {
			return nil, errors.New("plist: no <plist> element")
		}
		if se, ok := tok.(xml.StartElement); ok {
			if se.Name.Local != "plist" {
				return nil, errors.New("plist: the top element is <" + se.Name.Local + ">")
			}
			break
		}
	}
	v, end, err := readValue(dec)
	if err != nil {
		return nil, err
	}
	d, ok := v.(map[string]any)
	if end || !ok {
		return nil, errors.New("plist: its top is no dictionary")
	}
	return d, nil
}

// next gives the next element's start, or end=true at the end of the one around it.
func next(dec *xml.Decoder) (xml.StartElement, bool, error) {
	for {
		tok, err := dec.Token()
		if err != nil {
			return xml.StartElement{}, false, errors.New("plist: it ends too soon")
		}
		switch t := tok.(type) {
		case xml.StartElement:
			return t, false, nil
		case xml.EndElement:
			return xml.StartElement{}, true, nil
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return xml.StartElement{}, false, errors.New("plist: text outside an element")
			}
		}
	}
}

func text(dec *xml.Decoder) (string, error) {
	var s strings.Builder
	for {
		tok, err := dec.Token()
		if err != nil {
			return "", errors.New("plist: it ends too soon")
		}
		switch t := tok.(type) {
		case xml.CharData:
			s.Write(t)
		case xml.EndElement:
			return s.String(), nil
		default:
			return "", errors.New("plist: an element inside a value")
		}
	}
}

func readValue(dec *xml.Decoder) (any, bool, error) {
	se, end, err := next(dec)
	if err != nil || end {
		return nil, end, err
	}
	switch se.Name.Local {
	case "string":
		s, err := text(dec)
		return s, false, err
	case "true", "false":
		if _, err := text(dec); err != nil {
			return nil, false, err
		}
		return se.Name.Local == "true", false, nil
	case "integer":
		s, err := text(dec)
		if err != nil {
			return nil, false, err
		}
		n, err := strconv.Atoi(strings.TrimSpace(s))
		return n, false, err
	case "array":
		out := []any{}
		for {
			v, end, err := readValue(dec)
			if err != nil {
				return nil, false, err
			}
			if end {
				return out, false, nil
			}
			out = append(out, v)
		}
	case "dict":
		out := map[string]any{}
		for {
			k, end, err := next(dec)
			if err != nil {
				return nil, false, err
			}
			if end {
				return out, false, nil
			}
			if k.Name.Local != "key" {
				return nil, false, errors.New("plist: a <" + k.Name.Local + "> where a key belongs")
			}
			name, err := text(dec)
			if err != nil {
				return nil, false, err
			}
			v, end, err := readValue(dec)
			if err != nil {
				return nil, false, err
			}
			if end {
				return nil, false, errors.New("plist: the key " + name + " has no value")
			}
			out[name] = v
		}
	}
	return nil, false, errors.New("plist: <" + se.Name.Local + "> is not read")
}

var versionOf = regexp.MustCompile(`^[0-9]+(\.[0-9]+){0,3}$`)

func run(args []string) error {
	fs := flag.NewFlagSet("plist", flag.ContinueOnError)
	version := fs.String("version", "", "the client's version")
	out := fs.String("o", "Info.plist", "where to write it")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if !versionOf.MatchString(*version) {
		return errors.New("plist: -version must be numbers and dots, as 0.5.0")
	}
	var b bytes.Buffer
	if err := Write(&b, Info(*version)); err != nil {
		return err
	}
	return os.WriteFile(*out, b.Bytes(), 0o644)
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
