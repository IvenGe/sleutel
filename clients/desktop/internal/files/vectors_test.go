// The pure rules of Files against clients/protocol/vectors/files.json, the cases the Kotlin client and the API's tests
// read too: how a path is read, where a write never goes, how a chosen folder is named, what of a file is brought as
// text, how a size is written, how a listing is ordered, what a job may hold, and the question's words.
package files

import (
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"sleutel/client/internal/proto"
)

type vectors struct {
	Limits map[string]int `json:"limits"`
	Paths  []struct {
		Name string   `json:"name"`
		Path string   `json:"path"`
		OS   []string `json:"os"`
		Out  struct {
			Parts  []string `json:"parts"`
			Reason string   `json:"reason"`
		} `json:"out"`
	} `json:"paths"`
	Deny []struct {
		Name string  `json:"name"`
		OS   string  `json:"os"`
		Home string  `json:"home"`
		Path string  `json:"path"`
		Disk string  `json:"disk"`
		Out  *string `json:"out"`
	} `json:"deny"`
	Folders []struct {
		Name  string   `json:"name"`
		OS    string   `json:"os"`
		Home  string   `json:"home"`
		Own   []string `json:"own"`
		Path  string   `json:"path"`
		Taken []string `json:"taken"`
		Out   struct {
			Name   string  `json:"name"`
			Warn   *string `json:"warn"`
			Refuse string  `json:"refuse"`
		} `json:"out"`
	} `json:"folders"`
	Text []struct {
		Name   string `json:"name"`
		First  string `json:"first"`
		Hex    string `json:"hex"`
		Repeat *struct {
			Hex   string `json:"hex"`
			Count int    `json:"count"`
		} `json:"repeat"`
		Then string `json:"then"`
		Out  struct {
			Text      bool    `json:"text"`
			TextBytes int     `json:"textBytes"`
			Left      int64   `json:"left"`
			As        *string `json:"as"`
		} `json:"out"`
	} `json:"text"`
	Sizes [][2]any `json:"sizes"`
	Lists []struct {
		Name    string  `json:"name"`
		Entries []Entry `json:"entries"`
		Make    *struct {
			Folders int `json:"folders"`
			Files   int `json:"files"`
		} `json:"make"`
		Out struct {
			Order []string `json:"order"`
			More  int      `json:"more"`
			Count int      `json:"count"`
			First []string `json:"first"`
			Last  string   `json:"last"`
		} `json:"out"`
	} `json:"lists"`
	Jobs []struct {
		Name            string          `json:"name"`
		Act             json.RawMessage `json:"act"`
		TextBytes       int             `json:"textBytes"`
		AttachmentBytes int             `json:"attachmentBytes"`
		Out             struct {
			Items  int    `json:"items"`
			Reason string `json:"reason"`
		} `json:"out"`
	} `json:"jobs"`
	Words []struct {
		Item     Item   `json:"item"`
		Size     int64  `json:"size"`
		Replaces int64  `json:"replaces"`
		Line     string `json:"line"`
		Note     string `json:"note"`
		Step     string `json:"step"`
	} `json:"words"`
}

func readVectors(t *testing.T) vectors {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "files.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestTheLimitsAreThoseOfTheVectors(t *testing.T) {
	v := readVectors(t)
	want := map[string]int{"listEntries": ListEntries, "readBytes": ReadBytes, "writeBytes": WriteBytes, "items": MaxItems, "partBytes": PartBytes, "pathBytes": PathBytes, "answerBytes": AnswerBytes}
	if !reflect.DeepEqual(v.Limits, want) {
		t.Fatalf("%v, want %v", v.Limits, want)
	}
}

func TestAPathIsReadAsEveryClientReadsIt(t *testing.T) {
	for _, c := range readVectors(t).Paths {
		for _, goos := range c.OS {
			parts, reason := Parts(c.Path, goos)
			if reason != c.Out.Reason || (reason == "" && !reflect.DeepEqual(parts, nonNil(c.Out.Parts))) {
				t.Errorf("%s (%s): got %q %q, want %q %q", c.Name, goos, parts, reason, c.Out.Parts, c.Out.Reason)
			}
		}
	}
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func TestAWriteIsRefusedWhereTheDenyListSays(t *testing.T) {
	for _, c := range readVectors(t).Deny {
		got := ""
		if r := DenyOn(SplitOS(c.Path, c.OS), SplitOS(c.Home, c.OS), c.OS, c.Disk); r != nil {
			got = r.ID
			if r.Why == "" {
				t.Errorf("%s: the rule %s says no why", c.Name, r.ID)
			}
		}
		want := ""
		if c.Out != nil {
			want = *c.Out
		}
		if got != want {
			t.Errorf("%s (%s %s): got %q, want %q", c.Name, c.OS, c.Path, got, want)
		}
	}
}

func TestAChosenFolderIsNamedWarnedOfOrRefused(t *testing.T) {
	for _, c := range readVectors(t).Folders {
		name, warn, refuse := Choose(c.Path, c.Home, c.Own, c.Taken, c.OS)
		want := ""
		if c.Out.Warn != nil {
			want = *c.Out.Warn
		}
		if refuse != c.Out.Refuse || (refuse == "" && (name != c.Out.Name || warn != want)) {
			t.Errorf("%s: got %q %q %q, want %q %q %q", c.Name, name, warn, refuse, c.Out.Name, want, c.Out.Refuse)
		}
	}
}

func TestWhatOfAFileIsBroughtAsText(t *testing.T) {
	for _, c := range readVectors(t).Text {
		b, _ := hex.DecodeString(c.First)
		if c.Repeat != nil {
			one, _ := hex.DecodeString(c.Repeat.Hex)
			b = append(b, strings.Repeat(string(one), c.Repeat.Count)...)
		}
		h, _ := hex.DecodeString(c.Hex)
		tail, _ := hex.DecodeString(c.Then)
		b = append(append(b, h...), tail...)
		read := b[:min(len(b), ReadBytes)]
		isText, n, left := Text(read, int64(len(b)))
		if isText != c.Out.Text || left != c.Out.Left || (isText && n != c.Out.TextBytes) {
			t.Errorf("%s: got %v %d %d, want %v %d %d", c.Name, isText, n, left, c.Out.Text, c.Out.TextBytes, c.Out.Left)
		}
		if c.Out.As != nil && (!isText || TextString(read, n) != *c.Out.As) {
			t.Errorf("%s: the text is %q, want %q", c.Name, TextString(read, n), *c.Out.As)
		}
	}
}

func TestASizeIsWrittenAsEveryClientWritesIt(t *testing.T) {
	for _, c := range readVectors(t).Sizes {
		if got := SizeText(int64(c[0].(float64))); got != c[1].(string) {
			t.Errorf("%v: got %q", c, got)
		}
	}
}

func TestAListingComesInTheOrderOfTheVectors(t *testing.T) {
	for _, c := range readVectors(t).Lists {
		entries := c.Entries
		if c.Make != nil {
			for i := range c.Make.Files {
				entries = append(entries, Entry{Name: "f" + pad3(i), Kind: "file"})
			}
			for i := range c.Make.Folders {
				entries = append(entries, Entry{Name: "d" + string(rune('0'+i)), Kind: "folder"})
			}
		}
		shown, more := Order(entries)
		if c.Make != nil {
			if len(shown) != c.Out.Count || more != c.Out.More || shown[len(shown)-1].Name != c.Out.Last || shown[0].Name != c.Out.First[0] || shown[2].Name != c.Out.First[2] {
				t.Errorf("%s: %d entries, %d more, last %q", c.Name, len(shown), more, shown[len(shown)-1].Name)
			}
			continue
		}
		var names []string
		for _, e := range shown {
			names = append(names, e.Name)
		}
		if !reflect.DeepEqual(names, c.Out.Order) || more != c.Out.More {
			t.Errorf("%s: got %q %d, want %q %d", c.Name, names, more, c.Out.Order, c.Out.More)
		}
	}
}

func pad3(i int) string { s := "00" + itoa(i); return s[len(s)-3:] }
func itoa(i int) string {
	if i < 10 {
		return string(rune('0' + i))
	}
	return itoa(i/10) + string(rune('0'+i%10))
}

func TestWhatAJobMayHold(t *testing.T) {
	for _, c := range readVectors(t).Jobs {
		raw := []byte(c.Act)
		if c.TextBytes > 0 || c.AttachmentBytes > 0 {
			m := map[string]any{}
			json.Unmarshal(raw, &m)
			if c.TextBytes > 0 {
				m["text"] = strings.Repeat("a", c.TextBytes)
			}
			if c.AttachmentBytes > 0 {
				m["attachment"] = map[string]any{"name": "big.bin", "data": base64.StdEncoding.EncodeToString(make([]byte, c.AttachmentBytes))}
			}
			raw, _ = json.Marshal(m)
		}
		// The act comes as the poll brought it: a field of the wrong type is the job's fault, never the poll's.
		var act proto.Act
		if err := json.Unmarshal(raw, &act); err != nil {
			t.Fatalf("%s: the act does not read: %v", c.Name, err)
		}
		items, reason := ItemsOf(act.Raw)
		if reason != c.Out.Reason || (reason == "" && len(items) != c.Out.Items) {
			t.Errorf("%s: got %d items, %q; want %d, %q", c.Name, len(items), reason, c.Out.Items, c.Out.Reason)
		}
	}
}

func TestTheQuestionSaysWhatHappens(t *testing.T) {
	for _, w := range readVectors(t).Words {
		line, note, step := Words(w.Item, w.Size, w.Replaces)
		if line != w.Line || note != w.Note || step != w.Step {
			t.Errorf("got %q / %q / %q\nwant %q / %q / %q", line, note, step, w.Line, w.Note, w.Step)
		}
	}
}

// Every rule of the shared list is built in and read: a client that lost one would write where the others refuse.
func TestTheDenyListIsTheSharedOne(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "files-deny.json"))
	if err != nil {
		t.Fatal(err)
	}
	var l struct {
		Rules []struct{ ID string } `json:"rules"`
	}
	json.Unmarshal(b, &l)
	if len(l.Rules) == 0 || len(l.Rules) != len(rules) {
		t.Fatalf("%d rules built in, %d shared", len(rules), len(l.Rules))
	}
	for i, r := range l.Rules {
		if rules[i].ID != r.ID {
			t.Errorf("rule %d: %s, want %s", i, rules[i].ID, r.ID)
		}
	}
}
