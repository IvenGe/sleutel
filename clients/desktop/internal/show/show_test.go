package show

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestEveryCaseOfTheVectors(t *testing.T) {
	var v struct {
		Cases []struct {
			Name, Text, Shown string
			Lines, Chars      int
			Warnings          []string
		}
	}
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "show.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, c := range v.Cases {
		names = append(names, c.Name)
		got := Show(c.Text)
		want := Shown{Text: c.Shown, Lines: c.Lines, Chars: c.Chars, Warnings: c.Warnings}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s:\n got %+q\nwant %+q", c.Name, got, want)
		}
	}
	for _, want := range []string{"markup", "bidi", "zero-width", "escape", "500", "mixes", "long"} {
		if !strings.Contains(strings.Join(names, "\n"), want) {
			t.Errorf("no case of %s", want)
		}
	}
}

func TestTheSizeLineUnderTheBox(t *testing.T) {
	for text, want := range map[string]string{"git status": "1 line, 10 characters", "a\nb": "2 lines, 3 characters", "x": "1 line, 1 character", "": "0 lines, 0 characters"} {
		if got := Show(text).Size(); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}
