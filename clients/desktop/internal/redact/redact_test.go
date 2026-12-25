package redact

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestEveryCaseOfTheVectors(t *testing.T) {
	var v struct {
		Cases []struct {
			Name, Text, Out string
			Hidden          int
		}
	}
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "protocol", "vectors", "redact.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Cases) < 8 {
		t.Fatal("too few cases")
	}
	for _, c := range v.Cases {
		out, hidden := Hide(c.Text)
		if out != c.Out || hidden != c.Hidden {
			t.Errorf("%s:\n got %q (%d)\nwant %q (%d)", c.Name, out, hidden, c.Out, c.Hidden)
		}
	}
}
