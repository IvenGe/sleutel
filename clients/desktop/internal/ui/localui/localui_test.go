//go:build linux

package localui

import (
	"context"
	"encoding/json"
	"image"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/files"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/screen"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/store"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

func TestMain(m *testing.M) {
	if err := shell.Init(); err != nil {
		panic(err)
	}
	os.Exit(m.Run())
}

// The client's own window, as the test plays it: it says yes or no, and keeps what it was asked.
type window struct {
	mu        sync.Mutex
	yes       bool
	confirmed []ui.Confirmation
}

func (w *window) Ask(context.Context, ui.Question) terms.Answer { return terms.No }
func (w *window) Confirm(_ context.Context, c ui.Confirmation) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.confirmed = append(w.confirmed, c)
	return w.yes
}
func (w *window) Notify(string) {}
func (w *window) Status(string) {}

type page struct {
	s   *Server
	a   *agent.Agent
	win *window
	log *logbook.Book
}

func newPage(t *testing.T, setup func(*terms.File)) *page {
	home := t.TempDir()
	p := store.PathsFor(home, map[string]string{})
	st := store.Open(p, store.FileKeyring(p.Config))
	f := terms.Defaults()
	if setup != nil {
		setup(&f)
	}
	st.Save(store.State{Terms: f, Pairing: &store.Pairing{Origin: "https://sleutel.example.org", Device: "pd-k3m9q2x7v1c8a4tz", Name: "Laptop"}})
	win := &window{}
	log := &logbook.Book{Path: p.Log(), Days: 30}
	a := &agent.Agent{Store: st, Log: log, Runner: &shell.Runner{Shell: "/bin/bash", Home: home, Scope: func() bool { return false }, IDs: func() (int, []int) { return 65534, nil }}, Asker: win, Notify: win}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	s := New(a, win, Actions{})
	s.port = 4242
	return &page{s: s, a: a, win: win, log: log}
}

const host = "127.0.0.1:4242"

func (p *page) do(method, target string, body string, h map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://"+host+target, strings.NewReader(body))
	r.Host = host
	for k, v := range h {
		if k == "Host" {
			r.Host = v
			continue
		}
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	p.s.Handler().ServeHTTP(w, r)
	return w
}

// signIn opens the page with a new address, as the client opens it, and gives the cookie it was handed for it.
func (p *page) signIn(t *testing.T) string {
	t.Helper()
	u, _ := url.Parse(p.s.NewAddress())
	w := p.do("GET", "/?"+u.RawQuery, "", nil)
	if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/" {
		t.Fatalf("the address is answered %d %v", w.Code, w.Header())
	}
	c := w.Header().Get("Set-Cookie")
	for _, want := range []string{"HttpOnly", "SameSite=Strict", "Path=/"} {
		if !strings.Contains(c, want) {
			t.Errorf("the cookie lacks %s: %s", want, c)
		}
	}
	return strings.SplitN(c, ";", 2)[0]
}

func json_(cookie string) map[string]string {
	return map[string]string{"Cookie": cookie, "Content-Type": "application/json", "Origin": "http://" + host, "Sec-Fetch-Site": "same-origin"}
}

func TestWithoutTheCookieThePageAndItsQuestionsAreRefused(t *testing.T) {
	p := newPage(t, nil)
	for _, r := range []struct{ method, target string }{{"GET", "/"}, {"GET", "/terms.js"}, {"GET", "/api/view"}, {"POST", "/api/terms"}, {"POST", "/api/pause"}} {
		if w := p.do(r.method, r.target, "{}", map[string]string{"Content-Type": "application/json"}); w.Code != http.StatusForbidden {
			t.Errorf("%s %s: %d", r.method, r.target, w.Code)
		}
	}
	if w := p.do("GET", "/", "", map[string]string{"Cookie": "sleutel_terms=" + strings.Repeat("0", 64)}); w.Code != http.StatusForbidden {
		t.Errorf("a made-up cookie: %d", w.Code)
	}
}

func TestTheAddressWorksOnceAndTheSecondLoadIsRefused(t *testing.T) {
	p := newPage(t, nil)
	address := p.s.NewAddress()
	if !strings.HasPrefix(address, "http://127.0.0.1:4242/?t=") || len(address) != len("http://127.0.0.1:4242/?t=")+64 {
		t.Fatalf("address %s", address)
	}
	u, _ := url.Parse(address)
	first := p.do("GET", "/?"+u.RawQuery, "", nil)
	if first.Code != http.StatusSeeOther {
		t.Fatalf("%d", first.Code)
	}
	cookie := strings.SplitN(first.Header().Get("Set-Cookie"), ";", 2)[0]
	if again := p.do("GET", "/?"+u.RawQuery, "", nil); again.Code != http.StatusForbidden || again.Header().Get("Set-Cookie") != "" {
		t.Errorf("the address from the browser's history works again: %d", again.Code)
	}
	page := p.do("GET", "/", "", map[string]string{"Cookie": cookie})
	if page.Code != 200 || !strings.Contains(page.Body.String(), "<title>Sleutel client: terms</title>") {
		t.Errorf("%d %s", page.Code, page.Body.String())
	}
	// An address not used for two minutes is no good either.
	p.s.now = func() time.Time { return time.Now().Add(3 * time.Minute) }
	u, _ = url.Parse(p.s.NewAddress())
	p.s.now = func() time.Time { return time.Now().Add(6 * time.Minute) }
	if late := p.do("GET", "/?"+u.RawQuery, "", nil); late.Code != http.StatusForbidden {
		t.Errorf("an old address: %d", late.Code)
	}
}

func TestOnlyTheLoopbackAddressIsServed(t *testing.T) {
	p := newPage(t, nil)
	cookie := p.signIn(t)
	for _, h := range []string{"localhost:4242", "sleutel.example.org", "127.0.0.1:4243", "127.0.0.1"} {
		if w := p.do("GET", "/", "", map[string]string{"Cookie": cookie, "Host": h}); w.Code != http.StatusForbidden {
			t.Errorf("Host %s: %d", h, w.Code)
		}
	}
}

func TestACrossOriginFormIsRefusedAndNoAnswerAllowsCORS(t *testing.T) {
	p := newPage(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	cookie := p.signIn(t)
	off := `{"terms":{"terms":{"commands":{"scope":"off"},"input":{"scope":"off"},"files":{"scope":"off"},"screen":{"scope":"off"}},"settings":{"questionSeconds":60,"chatMinutes":15,"hideSecrets":true,"startAtSignIn":true,"stayConnected":true,"logDays":30}}}`
	for name, h := range map[string]map[string]string{
		"a form":                             {"Cookie": cookie, "Content-Type": "application/x-www-form-urlencoded"},
		"plain text":                         {"Cookie": cookie, "Content-Type": "text/plain"},
		"another origin":                     {"Cookie": cookie, "Content-Type": "application/json", "Origin": "https://sleutel.example.org"},
		"a cross-site fetch":                 {"Cookie": cookie, "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"},
		"the null origin":                    {"Cookie": cookie, "Content-Type": "application/json", "Origin": "null"},
		"another loopback page":              {"Cookie": cookie, "Content-Type": "application/json", "Origin": "http://127.0.0.1:8080"},
		"no cookie, json":                    {"Content-Type": "application/json", "Origin": "http://" + host},
		"a same-site, not same-origin fetch": {"Cookie": cookie, "Content-Type": "application/json", "Sec-Fetch-Site": "same-site"},
	} {
		w := p.do("POST", "/api/terms", off, h)
		if w.Code < 400 {
			t.Errorf("%s: %d", name, w.Code)
		}
	}
	if p.a.State().Terms.Terms.Commands.Scope != terms.Ask {
		t.Fatal("a refused request changed the terms")
	}
	for _, m := range []string{"OPTIONS", "PUT", "DELETE"} {
		if w := p.do(m, "/api/terms", "", map[string]string{"Cookie": cookie, "Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}); w.Code != http.StatusMethodNotAllowed {
			t.Errorf("%s: %d", m, w.Code)
		}
	}
	for _, target := range []string{"/", "/api/view", "/terms.js"} {
		w := p.do("GET", target, "", map[string]string{"Cookie": cookie, "Origin": "https://evil.example"})
		for k := range w.Header() {
			if strings.HasPrefix(strings.ToLower(k), "access-control-") {
				t.Errorf("%s answers %s", target, k)
			}
		}
	}
}

func TestThePageCannotBeFramed(t *testing.T) {
	p := newPage(t, nil)
	cookie := p.signIn(t)
	for _, target := range []string{"/", "/api/view", "/terms.js", "/terms.css", "/nothing"} {
		w := p.do("GET", target, "", map[string]string{"Cookie": cookie})
		csp := w.Header().Get("Content-Security-Policy")
		if !strings.Contains(csp, "frame-ancestors 'none'") || !strings.Contains(csp, "default-src 'none'") || w.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("%s: %q %q", target, csp, w.Header().Get("X-Frame-Options"))
		}
		if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Errorf("%s keeps or tells: %v", target, w.Header())
		}
	}
	if w := p.do("GET", "/", "", map[string]string{"Cookie": cookie}); strings.Contains(w.Body.String(), "<script>") || !strings.Contains(w.Body.String(), `<script src="/terms.js"`) {
		t.Error("the page has inline script, which its policy refuses")
	}
}

func post(t *testing.T, p *page, cookie, route string, body any) (int, map[string]any) {
	b, _ := json.Marshal(body)
	w := p.do("POST", route, string(b), json_(cookie))
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func TestAWideningAsksTheClientsOwnWindowAndANarrowingIsAppliedAndLogged(t *testing.T) {
	p := newPage(t, func(f *terms.File) { f.Terms.Commands = terms.Grant{Scope: terms.Ask} })
	cookie := p.signIn(t)
	// Narrowing: applied at once, no window, and written in the log with where it was made.
	next := p.a.State().Terms
	next.Terms.Commands = terms.Grant{Scope: terms.Off}
	if code, out := post(t, p, cookie, "/api/terms", map[string]any{"terms": next}); code != 200 || out["error"] != nil {
		t.Fatalf("%d %v", code, out)
	}
	if p.a.State().Terms.Terms.Commands.Scope != terms.Off || len(p.win.confirmed) != 0 {
		t.Fatalf("not narrowed, or a window asked: %+v %d", p.a.State().Terms.Terms.Commands, len(p.win.confirmed))
	}
	es, _ := p.log.Read()
	if e := es[len(es)-1]; e.Event != "Run commands: Ask every time → Off (in the Terms page)" {
		t.Errorf("the log: %+v", e)
	}
	// Widening: the client's own window asks; the person says no there, and nothing changes.
	wide := p.a.State().Terms
	wide.Terms.Commands = terms.Grant{Scope: terms.Allow, Set: time.Now().UnixMilli(), Until: time.Now().Add(2 * time.Hour).UnixMilli(), Prefixes: []string{"git status"}}
	code, out := post(t, p, cookie, "/api/terms", map[string]any{"terms": wide})
	if code != 409 || out["error"] != "Nothing was changed." || len(p.win.confirmed) != 1 || p.a.State().Terms.Terms.Commands.Scope != terms.Off {
		t.Fatalf("%d %v %d", code, out, len(p.win.confirmed))
	}
	if c := p.win.confirmed[0]; !strings.Contains(strings.Join(c.Lines, "\n"), "Allow Sleutel to run commands that start with “git status” without asking, until") {
		t.Errorf("the window says %+v", c)
	}
	// The person says yes in the window: then it is changed.
	p.win.yes = true
	if code, out := post(t, p, cookie, "/api/terms", map[string]any{"terms": wide}); code != 200 || out["error"] != nil {
		t.Fatalf("%d %v", code, out)
	}
	if g := p.a.State().Terms.Terms.Commands; g.Scope != terms.Allow || g.Prefixes[0] != "git status" || len(p.win.confirmed) != 2 {
		t.Errorf("%+v", g)
	}
	// Resume asks the window too; Pause does not.
	if code, _ := post(t, p, cookie, "/api/pause", map[string]any{}); code != 200 || !p.a.State().Terms.Terms.Paused || len(p.win.confirmed) != 2 {
		t.Errorf("pause %d", code)
	}
	p.win.yes = false
	if code, _ := post(t, p, cookie, "/api/resume", map[string]any{}); code != 409 || !p.a.State().Terms.Terms.Paused || len(p.win.confirmed) != 3 {
		t.Errorf("resume %d", code)
	}
	// Clearing the log asks the window: it is the person's record of what Sleutel did here.
	if code, _ := post(t, p, cookie, "/api/log/clear", map[string]any{}); code != 409 {
		t.Errorf("clear %d", code)
	}
	if es, _ := p.log.Read(); len(es) == 0 {
		t.Error("the log was cleared without the window")
	}
}

func TestTheViewSaysWhatTheClientKnows(t *testing.T) {
	p := newPage(t, nil)
	p.s.Do.Notes = []string{"This desktop (X11) lets any program see and type; only this client's terms protect you here."}
	cookie := p.signIn(t)
	w := p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie})
	var v View
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	if v.Paired == nil || v.Paired.Host != "sleutel.example.org" || v.Paired.Name != "Laptop" || len(v.Kinds) != 4 || v.Kinds[0].Name != "Run commands" || !v.Kinds[0].Can || v.Kinds[3].Can {
		t.Errorf("%+v", v)
	}
	if len(v.Notes) != 1 || v.Terms.Settings.QuestionSeconds != 60 {
		t.Errorf("%+v", v)
	}
}

// A pretend screen for a client that sees it.
type aScreen struct{}

func (aScreen) Bounds() image.Rectangle                     { return image.Rect(0, 0, 1920, 1080) }
func (aScreen) Windows() ([]screen.Window, error)           { return nil, nil }
func (aScreen) Grab(r image.Rectangle) (*image.RGBA, error) { return image.NewRGBA(r), nil }

// Where the client sees the screen, the Terms page offers See the screen: Off and Ask every time. Allow without asking
// is not offered, because the client cannot tell here whether the screen is locked (DESIGN device-control §1.9, §6.2).
func TestTheTermsPageOffersSeeTheScreenWithAskEveryTime(t *testing.T) {
	p := newPage(t, nil)
	p.a.Screen = &screen.Shooter{Src: aScreen{}}
	cookie := p.signIn(t)
	var v View
	if err := json.Unmarshal(p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie}).Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	s := v.Kinds[3]
	if s.Kind != terms.Screen || !s.Can || s.Standing || s.Note != "Sleutel cannot tell here whether the screen is locked, so it does not see the screen without asking." {
		t.Errorf("%+v", s)
	}
	if c := v.Kinds[0]; !c.Can || !c.Standing || c.Note != "" {
		t.Errorf("%+v", c)
	}
	// Ask every time: a widening, asked in the client's own window.
	p.win.yes = true
	ask := p.a.State().Terms
	ask.Terms.Screen = terms.Grant{Scope: terms.Ask}
	if code, out := post(t, p, cookie, "/api/terms", map[string]any{"terms": ask}); code != 200 || out["error"] != nil || len(p.win.confirmed) != 1 {
		t.Fatalf("%d %v %d", code, out, len(p.win.confirmed))
	}
	if p.a.State().Terms.Terms.Screen.Scope != terms.Ask {
		t.Fatalf("%+v", p.a.State().Terms.Terms.Screen)
	}
	// Allow without asking: refused with the reason, whatever the window would say, and nothing changes.
	allow := p.a.State().Terms
	allow.Terms.Screen = terms.Grant{Scope: terms.Allow, Set: time.Now().UnixMilli(), Until: time.Now().Add(time.Hour).UnixMilli()}
	code, out := post(t, p, cookie, "/api/terms", map[string]any{"terms": allow})
	if code != 400 || out["error"] != "Sleutel cannot tell here whether the screen is locked, so it does not see the screen without asking." || len(p.win.confirmed) != 1 {
		t.Fatalf("%d %v %d", code, out, len(p.win.confirmed))
	}
	if p.a.State().Terms.Terms.Screen.Scope != terms.Ask {
		t.Errorf("%+v", p.a.State().Terms.Terms.Screen)
	}
	// The page's own script offers only Off and Ask every time where Allow is not offered.
	if !strings.Contains(pageJS, "k.standing") {
		t.Error("the page's script does not read standing")
	}
}

func TestTheTermsPageShowsTheLineOfRunCommandsThatTheAgentGives(t *testing.T) {
	p := newPage(t, nil)
	for _, k := range p.s.View().Kinds {
		if k.Text != "" {
			t.Errorf("Linux: %s has the line %q; the page's own lines stay", k.Kind, k.Text)
		}
	}
	p.a.Windows = true
	var got string
	for _, k := range p.s.View().Kinds {
		if k.Kind == terms.Commands {
			got = k.Text
		}
	}
	if !strings.HasPrefix(got, "As you, in ") || !strings.Contains(got, ", starting in "+p.a.Runner.Dir()+".") {
		t.Errorf("Windows: %q", got)
	}
	if !strings.Contains(pageJS, "k.text ||") {
		t.Error("the page does not show the line the client gives")
	}
}

// Where the system has grants of its own (macOS), the Terms page lists each one that is missing with a button, and the
// button asks the client to have the system ask the person (and open its pane); the page itself grants nothing. The
// page names the stop key of this computer.
func TestTheTermsPageOffersTheSystemsMissingGrantsAndHasThemAsked(t *testing.T) {
	p := newPage(t, nil)
	var asked []string
	p.s.Do.Grants = func() []GrantView {
		return []GrantView{{ID: "screen", Text: "macOS does not let Sleutel client record the screen.", Button: "Ask macOS"}}
	}
	p.s.Do.Grant = func(_ context.Context, id string) (string, error) {
		asked = append(asked, id)
		return "After you allow one, quit Sleutel client and open it again.", nil
	}
	p.s.Do.StopKey = "Control+Option+Shift+Esc"
	cookie := p.signIn(t)
	w := p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie})
	var v View
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Grants) != 1 || v.Grants[0].ID != "screen" || v.Grants[0].Button != "Ask macOS" || v.StopKey != "Control+Option+Shift+Esc" {
		t.Fatalf("%+v", v)
	}
	if code, out := post(t, p, cookie, "/api/grant", map[string]any{"id": "screen"}); code != 200 || out["text"] != "After you allow one, quit Sleutel client and open it again." || len(asked) != 1 || asked[0] != "screen" {
		t.Fatalf("%d %v %v", code, out, asked)
	}
	// Without a cookie nothing is asked.
	if w := p.do("POST", "/api/grant", `{"id":"screen"}`, map[string]string{"Content-Type": "application/json"}); w.Code == 200 || len(asked) != 1 {
		t.Fatalf("%d %v", w.Code, asked)
	}
	// A computer without such grants: none listed, the stop key of every other system, and the route refuses.
	q := newPage(t, nil)
	c2 := q.signIn(t)
	w = q.do("GET", "/api/view", "", map[string]string{"Cookie": c2})
	var v2 View
	json.Unmarshal(w.Body.Bytes(), &v2)
	if len(v2.Grants) != 0 || v2.StopKey != "Ctrl+Alt+Shift+Esc" {
		t.Fatalf("%+v", v2)
	}
	if code, _ := post(t, q, c2, "/api/grant", map[string]any{"id": "screen"}); code != 400 {
		t.Fatalf("%d", code)
	}
	if !strings.Contains(pageHTML, `id="grants"`) || !strings.Contains(pageHTML, `id="stopkey"`) {
		t.Fatal("the page has no place for the grants or the stop key")
	}
}

// The Files row of the Terms page (P11): Add folder sends a path, which the client's own window names and shows
// before it is added; the home folder is first answered with its warning, and added only once the page sends the
// person's confirmation; Remove takes a folder away at once. The page draws the folders by name and path.
func TestTheFilesRowAddsAFolderThroughTheWindowAndWarnsOfTheHomeFolder(t *testing.T) {
	p := newPage(t, nil)
	cookie := p.signIn(t)
	home := p.a.Store.P.Home
	docs := home + "/Documents"
	os.MkdirAll(docs, 0o755)
	p.win.yes = true
	if code, out := post(t, p, cookie, "/api/folders/add", map[string]any{"path": docs}); code != 200 || out["error"] != nil {
		t.Fatalf("%d %v", code, out)
	}
	if fs := p.a.State().Terms.Settings.Folders; len(fs) != 1 || fs[0] != (terms.Folder{Name: "Documents", Path: docs}) || len(p.win.confirmed) != 1 {
		t.Fatalf("%v %d", fs, len(p.win.confirmed))
	}
	// The home folder: the warning first, with nothing asked or added.
	code, out := post(t, p, cookie, "/api/folders/add", map[string]any{"path": home})
	if code != 409 || out["error"] != files.HomeWarning || out["home"] != true || len(p.win.confirmed) != 1 {
		t.Fatalf("%d %v %d", code, out, len(p.win.confirmed))
	}
	if code, out := post(t, p, cookie, "/api/folders/add", map[string]any{"path": home, "confirm": true}); code != 200 || out["error"] != nil || len(p.win.confirmed) != 2 {
		t.Fatalf("%d %v", code, out)
	}
	if c := p.win.confirmed[1]; !strings.Contains(strings.Join(c.Lines, "\n"), files.HomeWarning) {
		t.Errorf("%+v", c)
	}
	// The view has the folders by name and path, for this page only.
	var v View
	json.Unmarshal(p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie}).Body.Bytes(), &v)
	if fs := v.Terms.Settings.Folders; len(fs) != 2 || fs[1].Name != "Home" || fs[1].Path != home {
		t.Errorf("%v", fs)
	}
	// Remove: at once, no window.
	if code, out := post(t, p, cookie, "/api/folders/remove", map[string]any{"name": "Home"}); code != 200 || out["error"] != nil || len(p.win.confirmed) != 2 {
		t.Fatalf("%d %v", code, out)
	}
	if fs := p.a.State().Terms.Settings.Folders; len(fs) != 1 || fs[0].Name != "Documents" {
		t.Errorf("%v", fs)
	}
	if code, out := post(t, p, cookie, "/api/folders/remove", map[string]any{"name": "Home"}); code != 400 || out["error"] != "“Home” is not a folder of Files here." {
		t.Errorf("%d %v", code, out)
	}
	// The page's script draws the row: Add folder, Remove, the warning and its Confirm, and sends the confirmation.
	for _, want := range []string{"'/api/folders/add'", "'/api/folders/remove'", "Add folder", "'Remove'", "j.home", "confirm: true", "f.path"} {
		if !strings.Contains(pageJS, want) {
			t.Errorf("the page's script lacks %s", want)
		}
	}
	if !strings.Contains(pageHTML, `id="folder-path"`) || !strings.Contains(pageHTML, `id="folders"`) {
		t.Error("the page has no Files row")
	}
}

// Each folder's Remove button says which folder it takes away, for a screen reader and the keyboard, as the phone's
// Terms screen does (Remove “Documents”). Before, every button was named just Remove.
func TestEachRemoveButtonOfFilesNamesItsFolder(t *testing.T) {
	if !strings.Contains(pageJS, "b.setAttribute('aria-label', 'Remove “' + f.name + '”')") {
		t.Error("the Remove button of a folder does not name the folder")
	}
}

// The update notice on the Terms page (P12): the notice's text with Update (where the client offers it), a link to
// the release page and Not now; Update and Not now go to the client, which asks its own window before it installs.
func TestTheTermsPageShowsTheUpdateNoticeWithUpdateOpenAndNotNow(t *testing.T) {
	p := newPage(t, nil)
	var updated, dismissed int
	notice := &UpdateView{Version: "0.5.0", Text: "Sleutel client 0.5.0 is available.", Link: "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0", Update: true}
	p.s.Do.Update = func() *UpdateView { return notice }
	p.s.Do.DoUpdate = func(context.Context) (string, error) {
		updated++
		return "Asking you in the client's own window first.", nil
	}
	p.s.Do.NotNow = func() { dismissed++; notice = nil }
	cookie := p.signIn(t)
	var v View
	json.Unmarshal(p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie}).Body.Bytes(), &v)
	if v.Update == nil || v.Update.Text != "Sleutel client 0.5.0 is available." || !v.Update.Update || v.Update.Link != "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0" {
		t.Fatalf("the view holds the notice: %+v", v.Update)
	}
	if code, out := post(t, p, cookie, "/api/update", map[string]any{}); code != 200 || out["text"] != "Asking you in the client's own window first." || updated != 1 {
		t.Fatalf("%d %v %d", code, out, updated)
	}
	if w := p.do("POST", "/api/update", `{}`, map[string]string{"Content-Type": "application/json"}); w.Code == 200 || updated != 1 {
		t.Fatalf("without the cookie nothing is updated: %d %d", w.Code, updated)
	}
	if code, out := post(t, p, cookie, "/api/update/not-now", map[string]any{}); code != 200 || dismissed != 1 {
		t.Fatalf("%d %v %d", code, out, dismissed)
	}
	var after View
	json.Unmarshal(p.do("GET", "/api/view", "", map[string]string{"Cookie": cookie}).Body.Bytes(), &after)
	if after.Update != nil {
		t.Errorf("after Not now the page shows no notice: %+v", after.Update)
	}
	// A client that offers no update at all: no notice, and the route refuses.
	q := newPage(t, nil)
	c2 := q.signIn(t)
	if code, _ := post(t, q, c2, "/api/update", map[string]any{}); code != 400 {
		t.Fatalf("%d", code)
	}
	for _, want := range []string{"'/api/update'", "'/api/update/not-now'", "'Open the release page'", "'Not now'", "'Update'", "u.why", "u.line", "https://github.com/"} {
		if !strings.Contains(pageJS, want) {
			t.Errorf("the page's script lacks %s", want)
		}
	}
	if !strings.Contains(pageHTML, `id="update"`) {
		t.Error("the page has no place for the notice")
	}
}
