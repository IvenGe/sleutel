// Package localui is the client's Terms page (DESIGN device-control §1.9, §6.2, §7.13): a page the client serves on
// the loopback address only, opened in the person's browser. The address it opens carries a token that works once and
// is exchanged at once for a cookie (HttpOnly, SameSite=Strict); the page then loads again without it, so the
// browser's history holds no working address. It answers only requests that carry that cookie and name this
// loopback address as their Host; it takes changes only as JSON from its own origin, never answers CORS, and refuses
// to be framed. It can narrow the terms; a widening, Resume, pairing, unpairing and clearing the log go to the
// client's own window, which takes only real input, so a program that steals the cookie can only narrow.
package localui

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"sleutel/client/internal/agent"
	"sleutel/client/internal/app"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/shell"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// Title is the window title the page has in the browser; the client finds its Terms page by it (§2.8).
const Title = "Sleutel client: terms"

// TokenLife is how long an address the client opened stays good when it is not used.
const TokenLife = 2 * time.Minute

const cookieName = "sleutel_terms"

// Actions are what the page asks of the client beyond its terms. Each goes through the client's own window first
// where it must; any may be nil.
type Actions struct {
	Pair   func(ctx context.Context, address, code, name string) (string, error)
	Unpair func(ctx context.Context) string
	Remove func(ctx context.Context) string
	Rotate func(ctx context.Context) error
	// PairingLine is what a pairing under way says now: asking, the check code, paired, or why it failed.
	PairingLine func() string
	Notes       []string // the lines of this computer: the desktop, the keyring, the tray
	// Grants are the system's own grants this computer is missing (macOS: Screen & System Audio Recording,
	// Accessibility), each with a button; Grant has the system ask the person for one and opens its settings. The page
	// grants nothing itself: the system asks the person. Nil on a system without such grants.
	Grants func() []GrantView
	Grant  func(ctx context.Context, id string) (string, error)
	// StopKey is the stop key as this computer's keyboard names it; empty: Ctrl+Alt+Shift+Esc.
	StopKey string
	// NotesOf and StopKeyOf, where set, give the lines and the stop key as they are now, in place of Notes and StopKey:
	// a Wayland desktop binds the stop key in its own dialog, may change it in its settings or take it away, and its
	// portal can restart (StopKeyOf "" while none is bound: StopKey then).
	NotesOf   func() []string
	StopKeyOf func() string
	// Update is the notice of a newer client as the page shows it, nil while there is none; DoUpdate is its Update
	// (the client asks its own window first, then downloads, checks and installs); NotNow hides it.
	Update   func() *UpdateView
	DoUpdate func(ctx context.Context) (string, error)
	NotNow   func()
}

// An UpdateView is the notice of a newer client: its text, whether Update is offered, the release page, why there is
// no Update where the client says (Why), and what an update under way says now (Line).
type UpdateView struct {
	Version string `json:"version"`
	Text    string `json:"text"`
	Link    string `json:"link"`
	Update  bool   `json:"update"`
	Why     string `json:"why,omitempty"`
	Line    string `json:"line,omitempty"`
}

// A GrantView is one of the system's grants the page offers to have asked: what is missing, and its button.
type GrantView struct {
	ID     string `json:"id"`
	Text   string `json:"text"`
	Button string `json:"button"`
}

// A Server is the Terms page of one run of the client.
type Server struct {
	A     *agent.Agent
	Asker ui.Asker
	Do    Actions

	port     int
	ln       net.Listener
	mu       sync.Mutex
	tokens   map[string]time.Time
	sessions map[string]bool
	now      func() time.Time
}

// New makes the page; Listen opens it.
func New(a *agent.Agent, asker ui.Asker, do Actions) *Server {
	return &Server{A: a, Asker: asker, Do: do, tokens: map[string]time.Time{}, sessions: map[string]bool{}, now: time.Now}
}

// Listen opens the page on a port of the loopback address that the system picks.
func (s *Server) Listen() error {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	s.ln, s.port = ln, ln.Addr().(*net.TCPAddr).Port
	srv := &http.Server{Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	return nil
}

func (s *Server) Close() {
	if s.ln != nil {
		s.ln.Close()
	}
}

func random32() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func (s *Server) origin() string { return "http://127.0.0.1:" + strconv.Itoa(s.port) }

// NewAddress gives an address of the page with a new token that works once, for the browser to open.
func (s *Server) NewAddress() string {
	t := random32()
	s.mu.Lock()
	s.tokens[t] = s.now()
	s.mu.Unlock()
	return s.origin() + "/?t=" + t
}

// Handler serves the page.
func (s *Server) Handler() http.Handler { return http.HandlerFunc(s.serve) }

func headers(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'")
	h.Set("X-Frame-Options", "DENY")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cache-Control", "no-store")
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
}

func fail(w http.ResponseWriter, code int, text string) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(code)
	io.WriteString(w, text+"\n")
}

// signedIn says whether the request carries a cookie this run of the client handed out.
func (s *Server) signedIn(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil || len(c.Value) != 64 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.sessions {
		if subtle.ConstantTimeCompare([]byte(k), []byte(c.Value)) == 1 {
			return true
		}
	}
	return false
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	headers(w)
	// Only this loopback address, never a name: a web page of another site that points its name at 127.0.0.1 is
	// refused here.
	if r.Host != "127.0.0.1:"+strconv.Itoa(s.port) {
		fail(w, http.StatusForbidden, "This page answers only at its own address.")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		fail(w, http.StatusMethodNotAllowed, "Not here.")
		return
	}
	if r.Method == http.MethodGet && r.URL.Path == "/" && r.URL.Query().Has("t") {
		s.exchange(w, r)
		return
	}
	if !s.signedIn(r) {
		fail(w, http.StatusForbidden, "Open the Terms page from the Sleutel client: its tray menu, or run sleutel-client again.")
		return
	}
	if r.Method == http.MethodPost {
		if !s.sameOrigin(r) {
			fail(w, http.StatusForbidden, "This page takes changes only from itself.")
			return
		}
		if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != "application/json" {
			fail(w, http.StatusUnsupportedMediaType, "This page takes changes only as JSON.")
			return
		}
		s.post(w, r)
		return
	}
	switch r.URL.Path {
	case "/":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, pageHTML)
	case "/terms.js":
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		io.WriteString(w, pageJS)
	case "/terms.css":
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		io.WriteString(w, pageCSS)
	case "/api/view":
		writeJSON(w, http.StatusOK, s.View())
	default:
		fail(w, http.StatusNotFound, "Not here.")
	}
}

// sameOrigin says whether a change comes from this page: no Origin but this one, and no cross-site fetch.
func (s *Server) sameOrigin(r *http.Request) bool {
	if o := r.Header.Get("Origin"); o != "" && o != s.origin() {
		return false
	}
	if f := r.Header.Get("Sec-Fetch-Site"); f != "" && f != "same-origin" {
		return false
	}
	return true
}

// exchange takes the token of the address once, and hands the browser a cookie for it.
func (s *Server) exchange(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("t")
	s.mu.Lock()
	made, ok := s.tokens[t]
	delete(s.tokens, t)
	for k, at := range s.tokens {
		if s.now().Sub(at) > TokenLife {
			delete(s.tokens, k)
		}
	}
	ok = ok && s.now().Sub(made) <= TokenLife
	sid := ""
	if ok {
		sid = random32()
		s.sessions[sid] = true
	}
	s.mu.Unlock()
	if !ok {
		fail(w, http.StatusForbidden, "This address of the Terms page was used already or is too old. Open the Terms page again from the Sleutel client.")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: sid, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
	w.Header().Set("Location", "/")
	w.WriteHeader(http.StatusSeeOther)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// A KindView is a kind as the page lists it.
type KindView struct {
	Kind  string `json:"kind"`
	Name  string `json:"name"`
	Scope string `json:"scope"` // in the words of the Terms page
	Can   bool   `json:"can"`   // whether this client can do it yet
	Max   int64  `json:"max"`   // the longest standing grant, ms
	// Standing says whether Allow without asking is offered for the kind here; Note says why not, when it is not.
	Standing bool   `json:"standing"`
	Note     string `json:"note,omitempty"`
	// Text is the line under the kind where this computer's differs from the page's own (Windows: PowerShell, C:\...).
	Text string `json:"text,omitempty"`
}

// Paired is the server the client is paired with.
type Paired struct {
	Host string `json:"host"`
	Name string `json:"name"`
}

// View is what the page shows.
type View struct {
	Terms   terms.File  `json:"terms"`
	Now     int64       `json:"now"`
	Paired  *Paired     `json:"paired"`
	Status  string      `json:"status"`
	Kinds   []KindView  `json:"kinds"`
	Notes   []string    `json:"notes"`
	Log     []string    `json:"log"`
	Version string      `json:"version"`
	Left    int         `json:"left"`
	Pairing string      `json:"pairing,omitempty"`
	Grants  []GrantView `json:"grants,omitempty"`
	StopKey string      `json:"stopKey"`
	Update  *UpdateView `json:"update,omitempty"`
}

// View is the page's state now.
func (s *Server) View() View {
	st := s.A.State()
	now := time.Now()
	v := View{Terms: st.Terms, Now: now.UnixMilli(), Status: s.A.Status(), Notes: append([]string{}, s.Do.Notes...), Version: app.Version, Left: s.A.LeftRunning()}
	if s.Do.NotesOf != nil {
		v.Notes = append([]string{}, s.Do.NotesOf()...)
	}
	if st.Pairing != nil {
		v.Paired = &Paired{Host: proto.HostOf(st.Pairing.Origin), Name: st.Pairing.Name}
	}
	if s.Do.PairingLine != nil {
		v.Pairing = s.Do.PairingLine()
	}
	if s.Do.Grants != nil {
		v.Grants = s.Do.Grants()
	}
	v.StopKey = s.Do.StopKey
	if s.Do.StopKeyOf != nil {
		if k := s.Do.StopKeyOf(); k != "" {
			v.StopKey = k
		}
	}
	if v.StopKey == "" {
		v.StopKey = "Ctrl+Alt+Shift+Esc"
	}
	if s.Do.Update != nil {
		v.Update = s.Do.Update()
	}
	for _, k := range terms.Kinds {
		g := st.Terms.Terms.Of(k)
		kv := KindView{Kind: k, Name: terms.KindName(k), Scope: terms.ScopeText(k, g, v.Now), Can: s.A.Can(k), Max: terms.MaxOf(k, g, shell.Family(s.A.Runner.ShellPath())), Standing: s.A.Standing(k), Text: s.A.KindText(k)}
		if kv.Can && !kv.Standing {
			kv.Note = s.A.NoStanding(k)
		}
		v.Kinds = append(v.Kinds, kv)
	}
	if s.A.Log != nil {
		es, _ := s.A.Log.Read()
		for i := len(es) - 1; i >= 0 && len(v.Log) < 200; i-- {
			v.Log = append(v.Log, logbook.Line(es[i], now, time.Local))
		}
	}
	return v
}

// settingsOK refuses settings out of their range, whether they narrow or widen; the agent checks the grants of a
// widening itself.
func settingsOK(st terms.Settings) error {
	f := terms.Defaults()
	f.Settings = st
	return terms.Validate(f, time.Now().UnixMilli())
}

// confirm asks the client's own window, at most two minutes.
func (s *Server) confirm(ctx context.Context, c ui.Confirmation) bool {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	return s.Asker.Confirm(ctx, c)
}

func (s *Server) post(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Terms   *terms.File `json:"terms"`
		Address string      `json:"address"`
		Code    string      `json:"code"`
		Name    string      `json:"name"`
		ID      string      `json:"id"`
		Path    string      `json:"path"`
		Confirm bool        `json:"confirm"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "That cannot be read."})
		return
	}
	ctx := r.Context()
	answer := func(text string, err error) {
		switch {
		case err == nil:
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "text": text, "view": s.View()})
		case errors.Is(err, agent.ErrNotChanged), errors.Is(err, terms.ErrBusy):
			writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "view": s.View()})
		default:
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "view": s.View()})
		}
	}
	switch r.URL.Path {
	case "/api/terms":
		if body.Terms == nil {
			answer("", errors.New("No terms were sent."))
			return
		}
		if err := settingsOK(body.Terms.Settings); err != nil {
			answer("", err)
			return
		}
		answer("", s.A.ChangeTerms(ctx, *body.Terms, terms.TermsPage))
	case "/api/folders/add":
		// The page sends a path; the client's own window names the folder and shows its path before it is added. The
		// home folder is first answered with its warning (§1.9), which the page shows with Confirm.
		err := s.A.AddFolder(ctx, body.Path, body.Confirm, terms.TermsPage)
		if errors.Is(err, agent.ErrHomeFolder) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "home": true, "view": s.View()})
			return
		}
		answer("", err)
	case "/api/folders/remove":
		answer("", s.A.RemoveFolder(body.Name, terms.TermsPage))
	case "/api/pause":
		answer("Sleutel is paused on this computer.", s.A.Pause(terms.TermsPage))
	case "/api/resume":
		answer("", s.A.Resume(ctx, terms.TermsPage))
	case "/api/end-left":
		n := s.A.EndLeft(terms.TermsPage)
		answer(agent.EndedText(n), nil)
	case "/api/log/clear":
		if !s.confirm(ctx, ui.Confirmation{Title: "Clear what Sleutel did on this computer?", Lines: []string{"The log is your record of what Sleutel asked and did here. It is never sent anywhere."}, Yes: "Clear the log", No: "Cancel"}) {
			answer("", agent.ErrNotChanged)
			return
		}
		answer("The log is cleared.", s.A.ClearLog(terms.TermsPage))
	case "/api/unpair", "/api/remove":
		host := "Sleutel"
		if st := s.A.State(); st.Pairing != nil {
			host = proto.HostOf(st.Pairing.Origin)
		}
		c := ui.Confirmation{Title: "Unpair this computer from " + host + "?", Yes: "Unpair", No: "Cancel"}
		act := s.Do.Unpair
		if r.URL.Path == "/api/remove" {
			c = ui.Confirmation{Title: "Unpair this computer and remove the Sleutel client?", Lines: []string{"Its key, its terms, its log and its start at sign-in are removed."}, Yes: "Unpair and remove", No: "Cancel"}
			act = s.Do.Remove
		}
		if act == nil || !s.confirm(ctx, c) {
			answer("", agent.ErrNotChanged)
			return
		}
		answer(act(ctx), nil)
	case "/api/pair":
		if s.Do.Pair == nil {
			answer("", errors.New("This client cannot pair from here."))
			return
		}
		text, err := s.Do.Pair(ctx, body.Address, body.Code, body.Name)
		answer(text, err)
	case "/api/grant":
		if s.Do.Grant == nil {
			answer("", errors.New("This computer has no permissions of the system's own to ask for."))
			return
		}
		text, err := s.Do.Grant(ctx, body.ID)
		answer(text, err)
	case "/api/update":
		// The client asks its own window before it downloads anything, so a program that holds the cookie can at most
		// have that window asked; what it installs is only a newer version the release key signed.
		if s.Do.DoUpdate == nil || s.Do.Update == nil || s.Do.Update() == nil {
			answer("", errors.New("There is no update to install."))
			return
		}
		text, err := s.Do.DoUpdate(ctx)
		answer(text, err)
	case "/api/update/not-now":
		if s.Do.NotNow != nil {
			s.Do.NotNow()
		}
		answer("", nil)
	case "/api/rotate":
		if s.Do.Rotate == nil || !s.A.Paired() {
			answer("", errors.New("This computer is not paired."))
			return
		}
		answer("This computer has a new key. The old one no longer works.", s.Do.Rotate(ctx))
	default:
		fail(w, http.StatusNotFound, "Not here.")
	}
}
