// The test's release (key and transport) is set only by a test or by a build with the tag sleutel_testhooks
// (decision 1): no other file of the client assigns it, so a release binary checks updates with the compiled-in key
// alone. clients/check-release.sh refuses a binary that holds TestReleaseHook, the mark of the one place that can.
package update

import (
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// shipped are the systems the client is released for (clients/build.sh), each with the tag of its architecture's
// default level, which the go tool sets in a build for it.
var shipped = []struct{ goos, goarch, level string }{
	{"linux", "amd64", "amd64.v1"}, {"linux", "arm64", "arm64.v8.0"},
	{"windows", "amd64", "amd64.v1"}, {"windows", "arm64", "arm64.v8.0"},
	{"darwin", "amd64", "amd64.v1"}, {"darwin", "arm64", "arm64.v8.0"},
}

// plain says whether a build without tags, for one of the systems the client is released for, with cgo or without it,
// compiles the file. go/build decides it as the go tool does: by the file's name (_linux, _arm64 …), the build lines
// before its package clause (a //go:build line, else its +build lines) and import "C".
func plain(p string) (bool, error) {
	for _, s := range shipped {
		for _, cgo := range []bool{false, true} {
			ctx := build.Default
			ctx.GOOS, ctx.GOARCH, ctx.CgoEnabled, ctx.BuildTags = s.goos, s.goarch, cgo, nil
			ctx.ToolTags = append(append([]string(nil), build.Default.ToolTags...), s.level)
			if ok, err := ctx.MatchFile(filepath.Dir(p), filepath.Base(p)); ok || err != nil {
				return ok, err
			}
		}
	}
	return false, nil
}

// testReleaseSetters lists the places, in the Go files under root that are not tests and that a build without tags
// compiles (so not the test hook's own file, which only a build with sleutel_testhooks takes), that could set
// testRelease.
func testReleaseSetters(root string) ([]string, error) {
	var setters []string
	err := filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err != nil || fi.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return err
		}
		if ok, err := plain(p); !ok || err != nil {
			return err
		}
		fs := token.NewFileSet()
		f, err := parser.ParseFile(fs, p, nil, parser.ParseComments)
		if err != nil {
			return err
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
	// A file that a build without tags, for one of the systems the client is released for, compiles, whatever else its
	// build lines name: the go tool decides which files a build takes, so the guard asks it the same way.
	const set = "\npackage update\n\nfunc init() { testRelease = &testSetup{Key: \"k\"} }\n"
	for _, c := range []struct{ name, file, src string }{
		{"a file of the test hook or of Linux", "plain.go", "//go:build sleutel_testhooks || linux\n" + set},
		{"a file of the test hook or of any other build", "plain.go", "//go:build sleutel_testhooks || !sleutel_testhooks\n" + set},
		{"a build line after the package clause", "plain.go", "package update\n\n//go:build sleutel_testhooks\n\nvar keep = &testRelease\n"},
		{"an old +build line under a //go:build line", "plain.go", "//go:build linux\n\n// +build sleutel_testhooks\n" + set},
		{"a file of Windows on arm64 alone", "plain.go", "//go:build windows && arm64\n" + set},
		{"a file of a build without cgo", "plain.go", "//go:build !cgo\n" + set},
		{"a file of a build with cgo", "plain.go", "//go:build cgo\n" + set},
		{"a file of a Go from 1.21 on", "plain.go", "//go:build go1.21\n" + set},
		{"a file of arm64 at its default level", "plain.go", "//go:build arm64.v8.0\n" + set},
		{"a file named for a Mac", "plain_darwin.go", set},
	} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, c.file), []byte(c.src), 0o644)
		if got, err := testReleaseSetters(dir); err != nil || len(got) == 0 {
			t.Errorf("%s: not found (%v %v)", c.name, got, err)
		}
	}
	for name, src := range map[string]string{
		"the bare declaration":                  "package update\n\nvar testRelease *testSetup\n",
		"the test hook's own file":              "//go:build sleutel_testhooks\n\npackage update\n\nfunc init() { p := &testRelease; *p = &testSetup{} }\n",
		"a file of the test hook on Linux":      "//go:build sleutel_testhooks && linux\n" + set,
		"a file of the test hook, +build alone": "// +build sleutel_testhooks\n" + set,
		"a reading of the test hook":            "package update\n\nfunc key() string { if t := testRelease; t != nil { return t.Key }; return \"\" }\n",
	} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "plain.go"), []byte(src), 0o644)
		if got, err := testReleaseSetters(dir); err != nil || len(got) != 0 {
			t.Errorf("%s: found %v (%v)", name, got, err)
		}
	}
}
