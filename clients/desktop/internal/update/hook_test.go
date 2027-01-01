// The test's release (key and transport) is set only by a test or by a build with the tag sleutel_testhooks
// (decision 1): no other file of the client assigns it, so a release binary checks updates with the compiled-in key
// alone. clients/check-release.sh refuses a binary that holds TestReleaseHook, the mark of the one place that can.
package update

import (
	"go/ast"
	"go/build/constraint"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOnlyATestOrATestHookBuildSetsTheTestRelease(t *testing.T) {
	root := filepath.Join("..", "..")
	var setters []string
	filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err != nil || fi.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return nil
		}
		fs := token.NewFileSet()
		f, err := parser.ParseFile(fs, p, nil, parser.ParseComments)
		if err != nil {
			t.Fatal(err)
		}
		hooked := false
		for _, cg := range f.Comments {
			for _, c := range cg.List {
				if e, err := constraint.Parse(c.Text); err == nil {
					hooked = e.Eval(func(tag string) bool { return tag == "sleutel_testhooks" }) && !e.Eval(func(string) bool { return false })
				}
			}
		}
		ast.Inspect(f, func(n ast.Node) bool {
			if as, ok := n.(*ast.AssignStmt); ok {
				for _, l := range as.Lhs {
					if id, ok := l.(*ast.Ident); ok && id.Name == "testRelease" && !hooked {
						setters = append(setters, fs.Position(as.Pos()).String())
					}
				}
			}
			return true
		})
		return nil
	})
	if len(setters) != 0 {
		t.Errorf("the test release is set outside a test or a test-hook build: %v", setters)
	}
	if testRelease != nil {
		t.Error("a plain build has no test release")
	}
}
