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

// testReleaseSetters lists the places, in the Go files under root that are neither tests nor of a test-hook build, that
// could set testRelease.
func testReleaseSetters(root string) ([]string, error) {
	var setters []string
	err := filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err != nil || fi.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return err
		}
		fs := token.NewFileSet()
		f, err := parser.ParseFile(fs, p, nil, parser.ParseComments)
		if err != nil {
			return err
		}
		hooked := false
		for _, cg := range f.Comments {
			for _, c := range cg.List {
				if e, err := constraint.Parse(c.Text); err == nil {
					hooked = e.Eval(func(tag string) bool { return tag == "sleutel_testhooks" }) && !e.Eval(func(string) bool { return false })
				}
			}
		}
		if hooked {
			return nil
		}
		isIt := func(e ast.Expr) bool { id, ok := e.(*ast.Ident); return ok && id.Name == "testRelease" }
		found := func(n ast.Node) { setters = append(setters, fs.Position(n.Pos()).String()) }
		ast.Inspect(f, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.AssignStmt: // testRelease = …, also with others
				for _, l := range n.Lhs {
					if isIt(l) {
						found(n)
					}
				}
			case *ast.UnaryExpr: // &testRelease: whoever holds the pointer can set it
				if n.Op == token.AND && isIt(n.X) {
					found(n)
				}
			case *ast.ValueSpec: // var testRelease = …; only the bare declaration in install.go
				for _, id := range n.Names {
					if id.Name == "testRelease" && len(n.Values) > 0 {
						found(n)
					}
				}
			case *ast.RangeStmt: // for _, testRelease = range …
				if n.Tok == token.ASSIGN && (n.Key != nil && isIt(n.Key) || n.Value != nil && isIt(n.Value)) {
					found(n)
				}
			}
			return true
		})
		return nil
	})
	return setters, err
}

func TestOnlyATestOrATestHookBuildSetsTheTestRelease(t *testing.T) {
	setters, err := testReleaseSetters(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	if len(setters) != 0 {
		t.Errorf("the test release is set outside a test or a test-hook build: %v", setters)
	}
	if testRelease != nil {
		t.Error("a plain build has no test release")
	}
}

// The guard itself, on files of its own: every way a plain file could give testRelease a value is found, and the
// test hook's own file and the bare declaration are not.
func TestTheGuardFindsEveryWayAPlainFileCouldSetTheTestRelease(t *testing.T) {
	for name, src := range map[string]string{
		"an assignment":            "func init() { testRelease = &testSetup{Key: \"k\"} }",
		"an assignment of two":     "func init() { var x int; testRelease, x = &testSetup{}, 1; _ = x }",
		"through a pointer":        "func init() { if k := os.Getenv(\"K\"); k != \"\" { p := &testRelease; *p = &testSetup{Key: k} } }",
		"a pointer kept in a var":  "var keep = &testRelease",
		"a declaration with value": "var testRelease = &testSetup{Key: \"k\"}",
		"a range over values":      "func init() { for _, testRelease = range []*testSetup{{}} {} }",
	} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "plain.go"), []byte("package update\n\nimport \"os\"\n\nvar _ = os.Getenv\n\n"+src+"\n"), 0o644)
		if got, err := testReleaseSetters(dir); err != nil || len(got) == 0 {
			t.Errorf("%s: not found (%v %v)", name, got, err)
		}
	}
	for name, src := range map[string]string{
		"the bare declaration":       "package update\n\nvar testRelease *testSetup\n",
		"the test hook's own file":   "//go:build sleutel_testhooks\n\npackage update\n\nfunc init() { p := &testRelease; *p = &testSetup{} }\n",
		"a reading of the test hook": "package update\n\nfunc key() string { if t := testRelease; t != nil { return t.Key }; return \"\" }\n",
	} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "plain.go"), []byte(src), 0o644)
		if got, err := testReleaseSetters(dir); err != nil || len(got) != 0 {
			t.Errorf("%s: found %v (%v)", name, got, err)
		}
	}
}
