// Package files is Files on a desktop (DESIGN device-control §2.2, P11; clients/protocol/PROTOCOL.md, Files): it reads,
// lists and writes files only in the folders the person chose on this computer. Here the pure rules every client shares
// with vectors/files.json: how a job's path is read, where a write never goes (files-deny.json), how a chosen folder is
// named and when the Terms page warns or refuses it, what of a file comes as text, how a size is written, how a listing
// is ordered, what a job may hold, and the words of the question. The disk is in disk*.go, per OS.
package files

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"sleutel/client/internal/protocol"
)

// The limits of PROTOCOL.md, the same on every client.
const (
	ListEntries = 500     // entries of one listing; the rest are counted
	ReadBytes   = 2 << 20 // of one file that is read (2 MB)
	WriteBytes  = 2 << 20 // of text or an attached file that is written
	MaxItems    = 20      // files in one job
	PartBytes   = 255     // of one part of a path
	PathBytes   = 4096    // of a whole path
	// AnswerBytes is what the files of one answer bring at most, text and base64 together: so much fits in what the relay
	// takes from a device (40 MB) with room to spare, and a job of reads never fails whole for its size.
	AnswerBytes = 16 << 20
)

// AnswerFullWords say why a read was left out of an answer that holds AnswerBytes already.
const AnswerFullWords = "Together the files of this job come to more than 16 MB. Read this one in a job of its own."

// The reasons of a files job or item (PROTOCOL.md, A result).
const (
	NotInFolders = "not-in-folders"
	BadPath      = "bad-path"
	NeverWritten = "never-written"
	NotAFile     = "not-a-file"
	NotAFolder   = "not-a-folder"
	NotFound     = "not-found"
	TooLarge     = "too-large"
	TooMany      = "too-many-files"
	BadJob       = "bad-job"
)

// HomeWarning is what the Terms page says before it takes a folder that is the home folder or holds it (§1.9).
const HomeWarning = "This is your whole home folder. Sleutel could then read everything in it. Choose a folder inside it instead, or confirm."

// OwnWords say why a folder that holds the client's own files is refused.
const OwnWords = "This folder holds the Sleutel client's own files (its terms, its keys and its log), so Sleutel may not use it. Choose another folder."

// Out is the folder inside a chosen one where the AI puts the files the person should get (the page lists them under
// the reply and downloads them through the relay).
const Out = "Sleutel out"

// DownloadWords say why a read for the person's browser is refused: only what the AI put in Sleutel out, and a file that
// is no text (whose bytes a plain read brings too), go there this way; a text file elsewhere is for the AI to read,
// with what looks like a key or a token hidden.
const DownloadWords = "Sleutel sends to your browser only the files in “Sleutel out” and files that are not text."

// ReadOnlyWords say why a file that is read-only on this computer is not replaced: the person made it so.
const ReadOnlyWords = "This file is read-only on this computer, so Sleutel does not replace it."

var (
	rules    = protocol.FilesDeny().Rules
	foldMore = protocol.FilesDeny().Fold.More
	drive    = regexp.MustCompile(`^[A-Za-z]:`)
	winBad   = regexp.MustCompile(`[:*?"<>|]`)
	winDev   = regexp.MustCompile(`^(?i:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$`)
	base64re = regexp.MustCompile(`^[A-Za-z0-9+/]*={0,2}$`)
)

// Parts reads the path of a job relative to its folder on an OS (linux, macos, windows, android): its parts, or why it
// is refused (not-in-folders, bad-path). No parts is the folder itself.
func Parts(p, goos string) ([]string, string) {
	raw := strings.FieldsFunc(p, func(r rune) bool { return r == '/' || r == '\\' })
	first := ""
	if i := strings.IndexAny(p, `/\`); i >= 0 {
		first = p[:i]
	} else {
		first = p
	}
	if strings.HasPrefix(p, "/") || strings.HasPrefix(p, `\`) || drive.MatchString(first) || strings.HasPrefix(first, "~") || slices.Contains(raw, "..") {
		return nil, NotInFolders
	}
	if len(p) > PathBytes {
		return nil, BadPath
	}
	parts := []string{}
	for _, x := range raw {
		if x == "." {
			continue
		}
		if len(x) > PartBytes || strings.ContainsFunc(x, func(r rune) bool { return r < 0x20 || (r >= 0x7f && r <= 0x9f) }) || !utf8.ValidString(x) {
			return nil, BadPath
		}
		if goos == "windows" && (winBad.MatchString(x) || strings.HasSuffix(x, ".") || strings.HasSuffix(x, " ") || winDev.MatchString(strings.SplitN(x, ".", 2)[0])) {
			return nil, BadPath
		}
		parts = append(parts, x)
	}
	return parts, ""
}

// Fold is a name as the deny list compares it (files-deny.json, fold): A to Z as a to z, the four letters a disk folds to
// a plain one as that letter, and on Windows without the dots and spaces at its end that Windows would cut.
func Fold(name, goos string) string {
	s := foldWord(name)
	if goos == "windows" {
		s = strings.TrimRight(s, ". ")
	}
	return s
}

func foldWord(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= 'A' && r <= 'Z' {
			r += 'a' - 'A'
		} else if to, ok := foldMore[string(r)]; ok {
			b.WriteString(to)
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// SplitOS parts a real path as its OS writes it: at \ on Windows (the drive its first part), at / elsewhere.
func SplitOS(p, goos string) []string {
	sep := "/"
	if goos == "windows" {
		sep = `\`
		p = strings.ReplaceAll(p, "/", `\`)
	}
	return strings.FieldsFunc(p, func(r rune) bool { return string(r) == sep })
}

// Deny gives the rule of files-deny.json that a write of a file at this real path meets on an OS, or nil. home is the
// person's home folder, for the rules of a place under it.
func Deny(real, home, goos string) *protocol.DenyRule {
	return DenyParts(SplitOS(real, goos), SplitOS(home, goos), goos)
}

// DenyParts is Deny of a real path and a home folder in parts.
func DenyParts(real, home []string, goos string) *protocol.DenyRule {
	return DenyOn(real, home, goos, "")
}

// DenyOn is DenyParts of a file on a disk of another OS's kind, as the client can tell it (disk: windows for NTFS, FAT,
// exFAT or a share seen from Linux or macOS, macos for HFS+ seen from Linux; "" for this computer's own kind): that OS
// runs what is on it when it starts or opens it, so the rules of its endings hold there too (files-deny.json, os), and
// on a disk of Windows a name is read as Windows reads it. A rule of another kind holds where its os says.
func DenyOn(real, home []string, goos, disk string) *protocol.DenyRule {
	if len(real) == 0 {
		return nil
	}
	as := goos
	if disk == "windows" {
		as = "windows"
	}
	parts, homes := make([]string, len(real)), make([]string, len(home))
	for i, x := range real {
		parts[i] = Fold(x, as)
	}
	for i, x := range home {
		homes[i] = Fold(x, as)
	}
	last := parts[len(parts)-1]
	starts := func(list, pre []string) bool { return len(pre) <= len(list) && slices.Equal(list[:len(pre)], pre) }
	split := func(s string) []string {
		out := strings.Split(s, "/")
		for i := range out {
			out[i] = foldWord(out[i])
		}
		return out
	}
	for i := range rules {
		r := &rules[i]
		if !slices.Contains(r.OS, goos) && (r.Kind != "ext" || disk == "" || !slices.Contains(r.OS, disk)) {
			continue
		}
		of := parts
		if r.Parts == "last" {
			of = []string{last}
		}
		meets := false
		switch r.Kind {
		case "start":
			meets = slices.ContainsFunc(of, func(x string) bool {
				return slices.ContainsFunc(r.Starts, func(s string) bool { return strings.HasPrefix(x, foldWord(s)) })
			})
		case "name":
			meets = slices.ContainsFunc(of, func(x string) bool {
				return slices.ContainsFunc(r.Names, func(n string) bool { return x == foldWord(n) })
			})
		case "ext":
			meets = slices.ContainsFunc(of, func(x string) bool {
				return slices.ContainsFunc(r.Exts, func(e string) bool { return strings.HasSuffix(x, foldWord(e)) })
			})
		case "place":
			if starts(parts, homes) {
				rel := parts[len(homes):]
				meets = slices.ContainsFunc(r.Places, func(p string) bool { return starts(rel, split(p)) }) &&
					!slices.ContainsFunc(r.Except, func(e string) bool { return starts(rel, split(e)) })
			}
		}
		if meets {
			return r
		}
	}
	return nil
}

// within says whether path a is b or lies in it, in parts, in any case where the OS's disk ignores case.
func within(a, b []string, goos string) bool {
	if len(b) > len(a) {
		return false
	}
	for i, x := range b {
		if a[i] != x && !(caseless(goos) && strings.EqualFold(a[i], x)) {
			return false
		}
	}
	return true
}

func caseless(goos string) bool { return goos == "windows" || goos == "macos" || goos == "darwin" }

// Within says whether real path a is b or lies in it, on an OS.
func Within(a, b, goos string) bool { return within(SplitOS(a, goos), SplitOS(b, goos), goos) }

// Choose names a folder the person chose (its real path), says the warning of the Terms page when it is the home folder
// or holds it, or why it is refused (own: it holds the client's own files, or lies in them). own are the client's own
// folders; taken are the names of the folders the terms have already.
func Choose(path, home string, own, taken []string, goos string) (name, warn, refuse string) {
	parts, homes := SplitOS(path, goos), SplitOS(home, goos)
	for _, o := range own {
		if within(parts, SplitOS(o, goos), goos) {
			return "", "", "own"
		}
	}
	holdsHome := within(homes, parts, goos)
	if !holdsHome {
		for _, o := range own {
			if within(SplitOS(o, goos), parts, goos) {
				return "", "", "own"
			}
		}
	}
	switch {
	case holdsHome && len(parts) == len(homes):
		name = "Home" // never the person's account name, which the server would get
	case len(parts) > 0:
		name = parts[len(parts)-1]
	default:
		name = path
	}
	if slices.Contains(taken, name) {
		n := 2
		for slices.Contains(taken, fmt.Sprintf("%s (%d)", name, n)) {
			n++
		}
		name = fmt.Sprintf("%s (%d)", name, n)
	}
	if holdsHome {
		warn = HomeWarning
	}
	return name, warn, ""
}

// Text says what of a file comes as text: read is its first bytes (at most ReadBytes), size its whole size. It is text
// when read is UTF-8 without a null byte, a letter that the cut at 2 MB splits left for the next read, or UTF-16 that
// starts with its byte-order mark (what Windows PowerShell 5.1 and Notepad's Unicode write) without a null letter or a
// half of a pair, a unit or a pair that the cut splits left likewise; n is how many bytes of read are the text (with a
// byte-order mark: TextString gives the text itself). left counts the bytes not brought: of a text what follows it, of
// a file that is no text all of it when it is larger than ReadBytes (its bytes are then not brought at all), else
// nothing.
func Text(read []byte, size int64) (isText bool, n int, left int64) {
	cut := size > int64(len(read))
	if len(read) >= 2 && (read[0] == 0xff && read[1] == 0xfe || read[0] == 0xfe && read[1] == 0xff) {
		if n, ok := utf16Text(read, read[0] == 0xfe, cut); ok {
			return true, n, size - int64(n)
		}
		return false, 0, noText(size)
	}
	if slices.Contains(read, 0) {
		return false, 0, noText(size)
	}
	n = len(read)
	if !utf8.Valid(read) {
		if !cut {
			return false, 0, noText(size)
		}
		// Only a letter that the cut splits may be left: an incomplete but valid start of one at the very end.
		for k := 1; k <= 3 && k <= len(read); k++ {
			if utf8.Valid(read[:len(read)-k]) && partial(read[len(read)-k:]) {
				n = len(read) - k
				return true, n, size - int64(n)
			}
		}
		return false, 0, noText(size)
	}
	return true, n, size - int64(n)
}

// utf16Text says how many bytes of read, from its byte-order mark on, are whole UTF-16 (be: big-endian): none when a
// letter is null or half of a pair has no other half, but for a unit or a pair that the cut of the file splits.
func utf16Text(read []byte, be, cut bool) (int, bool) {
	n := len(read)
	if n%2 == 1 {
		if !cut {
			return 0, false
		}
		n--
	}
	unit := func(i int) uint16 {
		if be {
			return uint16(read[i])<<8 | uint16(read[i+1])
		}
		return uint16(read[i+1])<<8 | uint16(read[i])
	}
	for i := 2; i < n; i += 2 {
		switch u := unit(i); {
		case u == 0, u >= 0xdc00 && u < 0xe000:
			return 0, false
		case u >= 0xd800 && u < 0xdc00:
			if i+2 >= n {
				if cut {
					return i, true
				}
				return 0, false
			}
			if v := unit(i + 2); v < 0xdc00 || v >= 0xe000 {
				return 0, false
			}
			i += 2
		}
	}
	return n, true
}

// TextString is the text of the first n bytes of read that Text found to be text, as UTF-8: UTF-16 decoded, and without
// the byte-order mark, which is no letter of the text.
func TextString(read []byte, n int) string {
	b := read[:n]
	switch {
	case len(b) >= 2 && (b[0] == 0xff && b[1] == 0xfe || b[0] == 0xfe && b[1] == 0xff):
		u := make([]uint16, 0, len(b)/2)
		for i := 2; i+1 < len(b); i += 2 {
			if b[0] == 0xfe {
				u = append(u, uint16(b[i])<<8|uint16(b[i+1]))
			} else {
				u = append(u, uint16(b[i+1])<<8|uint16(b[i]))
			}
		}
		return string(utf16.Decode(u))
	case len(b) >= 3 && b[0] == 0xef && b[1] == 0xbb && b[2] == 0xbf:
		return string(b[3:])
	}
	return string(b)
}

func noText(size int64) int64 {
	if size > ReadBytes {
		return size
	}
	return 0
}

// partial says whether b is the start of one letter of UTF-8 that lacks its end.
func partial(b []byte) bool {
	if len(b) == 0 || utf8.FullRune(b) {
		return false
	}
	// Complete it with the smallest continuation bytes that make it a valid letter, if any do.
	for _, fill := range [][]byte{{0x80, 0x80, 0x80}, {0xa0, 0x80, 0x80}, {0x90, 0x80, 0x80}, {0x9f, 0xbf, 0xbf}, {0x8f, 0xbf, 0xbf}} {
		c := append(slices.Clone(b), fill...)
		if r, size := utf8.DecodeRune(c); r != utf8.RuneError && size > len(b) {
			return true
		}
	}
	return false
}

// SizeText writes a size as the question and the page do: 1 byte, 999 bytes, 12 KB, 2.1 MB (1000 bytes to a KB).
func SizeText(n int64) string {
	switch {
	case n == 1:
		return "1 byte"
	case n < 1000:
		return fmt.Sprintf("%d bytes", n)
	}
	if k := int64(math.Floor(float64(n)/1000 + 0.5)); k < 1000 {
		return fmt.Sprintf("%d KB", k)
	}
	return fmt.Sprintf("%.1f MB", math.Floor(float64(n)/100000+0.5)/10)
}

// An Entry of a listing: its name and kind (file or folder), size and when it was changed last (ms).
type Entry struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

// Order sorts a listing as every client does, folders first, then files, each by the code points of their names, and
// keeps the first ListEntries; more counts the rest.
func Order(entries []Entry) (shown []Entry, more int) {
	s := slices.Clone(entries)
	slices.SortStableFunc(s, func(a, b Entry) int {
		if a.Kind != b.Kind {
			if a.Kind == "folder" {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Name, b.Name) // UTF-8 bytes sort as code points
	})
	if len(s) > ListEntries {
		return s[:ListEntries], len(s) - ListEntries
	}
	return s, 0
}

// An Attachment is a file attached to the chat that a write brings: its name and its bytes in standard base64.
type Attachment struct {
	Name string `json:"name"`
	Data string `json:"data"`
}

// An Item is one file of a job: list, read or write, in a folder by its name, at a path; a write brings Text or an
// Attachment (Bytes is what it writes); For is "download" for a read the page fetches for the person.
type Item struct {
	Op         string      `json:"op"`
	Folder     string      `json:"folder"`
	Path       string      `json:"path"`
	For        string      `json:"for,omitempty"`
	Text       *string     `json:"text,omitempty"`
	Attachment *Attachment `json:"attachment,omitempty"`
	Bytes      []byte      `json:"-"`
}

// ItemsOf reads the items of a files job from its act as it came (proto.Act.Raw): its items, or the one the act names
// itself, or why it is refused whole (bad-job, too-many-files, too-large) before anything is asked or done.
func ItemsOf(raw []byte) ([]Item, string) {
	var top map[string]json.RawMessage
	if json.Unmarshal(raw, &top) != nil {
		return nil, BadJob
	}
	list := []json.RawMessage{raw}
	if it, ok := top["items"]; ok {
		if json.Unmarshal(it, &list) != nil || len(list) == 0 {
			return nil, BadJob
		}
	}
	if len(list) > MaxItems {
		return nil, TooMany
	}
	var items []Item
	for _, r := range list {
		it, reason := itemOf(r)
		if reason != "" {
			return nil, reason
		}
		items = append(items, it)
	}
	return items, ""
}

func itemOf(raw json.RawMessage) (Item, string) {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil {
		return Item{}, BadJob
	}
	str := func(k string) (string, bool, bool) { // value, present, a string
		v, ok := m[k]
		if !ok {
			return "", false, true
		}
		var s string
		return s, true, json.Unmarshal(v, &s) == nil
	}
	var it Item
	var ok, isStr bool
	if it.Op, _, isStr = str("op"); !isStr || !slices.Contains([]string{"list", "read", "write"}, it.Op) {
		return Item{}, BadJob
	}
	if it.Folder, _, isStr = str("folder"); !isStr || it.Folder == "" {
		return Item{}, BadJob
	}
	if it.Path, _, isStr = str("path"); !isStr {
		return Item{}, BadJob
	}
	if it.For, ok, isStr = str("for"); ok && (!isStr || it.For != "download" || it.Op != "read") {
		return Item{}, BadJob
	}
	if it.Op != "write" {
		return it, ""
	}
	text, hasText, textStr := str("text")
	rawFile, hasFile := m["attachment"]
	if hasText == hasFile || (hasText && !textStr) {
		return Item{}, BadJob
	}
	if hasText {
		if len(text) > WriteBytes {
			return Item{}, TooLarge
		}
		it.Text, it.Bytes = &text, []byte(text)
		return it, ""
	}
	var a Attachment
	if json.Unmarshal(rawFile, &a) != nil || !base64re.MatchString(a.Data) || len(a.Data)%4 != 0 {
		return Item{}, BadJob
	}
	if base64.StdEncoding.DecodedLen(len(a.Data)) > WriteBytes+2 {
		return Item{}, TooLarge
	}
	b, err := base64.StdEncoding.DecodeString(a.Data)
	if err != nil {
		return Item{}, BadJob
	}
	if len(b) > WriteBytes {
		return Item{}, TooLarge
	}
	it.Attachment, it.Bytes = &a, b
	return it, ""
}

// Place is where an item is, as the person named the folder: the folder and the folders of the path, joined by ›; for a
// list the whole path, else without the file's own name, which name gives.
func Place(it Item) (place, name string) {
	parts, _ := Parts(it.Path, "linux")
	if it.Op == "list" {
		return strings.Join(append([]string{it.Folder}, parts...), " › "), ""
	}
	if len(parts) == 0 {
		return it.Folder, ""
	}
	return strings.Join(append([]string{it.Folder}, parts[:len(parts)-1]...), " › "), parts[len(parts)-1]
}

// Words are what the question says of an item (§1.6, PROTOCOL.md, Files): its line when it is the job's only one, a note
// when a write replaces a file (replaces: that file's size; 0 when there is none), and its step when it is one of
// several. size is what a write brings, or the size of a file read for a download.
func Words(it Item, size, replaces int64) (line, note, step string) {
	place, name := Place(it)
	switch {
	case it.Op == "list":
		return "Sleutel wants to list the folder " + place + ".", "", "List the folder " + place
	case it.Op == "read" && it.For == "download":
		s := fmt.Sprintf("“%s” (%s) in %s to your browser", name, SizeText(size), place)
		return "Sleutel wants to send " + s + ".", "", "Send " + s
	case it.Op == "read":
		return fmt.Sprintf("Sleutel wants to read “%s” in %s.", name, place), "", fmt.Sprintf("Read “%s” in %s", name, place)
	}
	line = fmt.Sprintf("Sleutel wants to write “%s” (%s) in %s.", name, SizeText(size), place)
	step = fmt.Sprintf("Write “%s” (%s) in %s", name, SizeText(size), place)
	if replaces > 0 {
		note = fmt.Sprintf("It replaces the file “%s” that is there now (%s).", name, SizeText(replaces))
		step += fmt.Sprintf(", in place of the file there now (%s)", SizeText(replaces))
	}
	return line, note, step
}
