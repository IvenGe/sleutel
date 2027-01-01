// Files jobs (DESIGN device-control P11; PROTOCOL.md, Files): decided as the kind Files by the same decide() as every
// other kind, then each file by where its path really leads on this disk (internal/files), asked once in the client's own
// window with what literally happens, done only in the folders the person chose here, and answered file by file. The
// folders themselves are chosen only in the client's own window (AddFolder, ChangeTerms) and removed from anywhere.
package agent

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"sleutel/client/internal/files"
	"sleutel/client/internal/logbook"
	"sleutel/client/internal/proto"
	"sleutel/client/internal/redact"
	"sleutel/client/internal/show"
	"sleutel/client/internal/terms"
	"sleutel/client/internal/ui"
)

// disk is this computer's files as Files sees them now: the home folder, the client's own folders, and the hiding of
// keys and tokens in text that is read when the terms say so. The home folder and the client's own folders are taken by
// their real paths too, as the chosen folders are kept (files.Disk.Resolved).
func (a *Agent) disk(s terms.Settings) files.Disk {
	p := a.Store.P
	d := files.Disk{GOOS: files.GOOS(), Home: p.Home}
	for _, o := range []string{p.Config, p.State, p.Logs, p.Install} {
		if o != "" {
			d.Own = append(d.Own, o)
		}
	}
	if s.HideSecrets {
		d.Hide = redact.Hide
	}
	return d.Resolved()
}

// decideFiles reads the terms for a files job now: Files, in its chat, with what the chat has read from elsewhere.
func (a *Agent) decideFiles(j proto.Job) terms.Decision {
	a.mu.Lock()
	t := a.st.Terms.Terms
	t.Cloned = a.cloned
	a.mu.Unlock()
	now := a.ms()
	job := terms.Job{Kind: terms.Files, Chat: grantChat(j), Tainted: j.Tainted}
	return terms.Decide(t, grantsFor(a.Grants.List(now), j), job, terms.Step{}, now)
}

// filesJob does a files job: its items, the kind's decision, each item's path, one question, then each item in turn.
func (a *Agent) filesJob(ctx context.Context, j proto.Job) {
	items, reason := files.ItemsOf(j.Act.Raw)
	if reason != "" {
		a.refuse(ctx, j, reason)
		return
	}
	d := a.decideFiles(j)
	if d.Result == terms.Refuse {
		a.refuse(ctx, j, d.Reason)
		return
	}
	st := a.State()
	disk := a.disk(st.Terms.Settings)
	results := make([]proto.FileResult, len(items))
	looks := map[int]files.Look{}
	var todo []int
	for i, it := range items {
		look, r, ok := disk.Check(st.Terms.Settings.Folders, it)
		if ok {
			looks[i] = look
			todo = append(todo, i)
		} else {
			results[i] = r
		}
	}
	e := a.entry(j)
	e.What = filesWhat(items, looks)
	if len(todo) == 0 {
		a.filesRefused(ctx, j, results, e)
		return
	}
	via, asked := d.Via, d.Result == terms.Asks
	settings := st.Terms.Settings
	if asked {
		q := FilesQuestionFor(j, items, todo, looks, Where{Host: a.host(), Seconds: settings.QuestionSeconds, ChatMinutes: settings.ChatMinutes})
		answer, stopped := a.askWith(ctx, j, settings, q)
		if a.notAllowed(ctx, j, answer, stopped) {
			return
		}
		via = string(answer)
		if answer == terms.Chat {
			a.Grants.Add(grantChat(j), terms.Files, a.ms(), time.Duration(settings.ChatMinutes)*time.Minute)
		}
		// Paused, turned off or unpaired while the question was open: the answer no longer counts.
		if d := a.decideFiles(j); d.Result == terms.Refuse {
			a.refuse(ctx, j, d.Reason)
			return
		}
	}
	if cancels, err := a.Server.State(ctx, j.ID, "running"); err == nil && len(cancels) > 0 {
		go a.Cancel(cancels)
	}
	// A write nobody was asked about is kept with the terms before it is done: what it writes stays once Files asks
	// again, and can change what a granted command does (askWhy.filesWrote). A write the person allowed at its question
	// showed what it writes.
	if !asked && slices.ContainsFunc(todo, func(i int) bool { return items[i].Op == "write" }) {
		a.wroteUnasked()
	}
	// The folders as they are now: one removed while the question was open is no longer there to write in.
	now := a.State().Terms.Settings
	disk = a.disk(now)
	done, brought := 0, 0
	for _, i := range todo {
		if a.isStopped(j.ID) {
			results[i] = proto.FileResult{Status: "stopped", Op: items[i].Op, Folder: items[i].Folder, Path: items[i].Path}
			continue
		}
		r := disk.Do(now.Folders, items[i])
		// One answer must fit in what the relay takes from a device: a read past AnswerBytes is left out, and says so.
		if n := broughtBytes(r); brought+n > files.AnswerBytes {
			r = proto.FileResult{Status: "refused", Reason: files.TooLarge, Words: files.AnswerFullWords, Op: r.Op, Folder: r.Folder, Path: r.Path}
		} else {
			brought += n
		}
		results[i] = r
		if r.Status == "done" {
			done++
		}
	}
	a.mu.Lock()
	a.lastEnd = a.ms()
	a.mu.Unlock()
	if done == 0 {
		a.filesRefused(ctx, j, results, e)
		return
	}
	a.post(ctx, proto.Result{Job: j.ID, Status: "done", Decision: decision(via), Files: results})
	e.Decision, e.Result = decisionWords(via, asked, settings.ChatMinutes), filesResult(results)
	a.note(e)
	if !asked {
		a.say(a.filesText(j, items, todo, via))
	}
}

// filesRefused posts a job none of whose files was done: it ends as its first file did.
func (a *Agent) filesRefused(ctx context.Context, j proto.Job, results []proto.FileResult, e logbook.Entry) {
	first := results[0]
	for _, r := range results {
		if r.Status != "" && r.Status != "done" {
			first = r
			break
		}
	}
	a.post(ctx, proto.Result{Job: j.ID, Status: first.Status, Reason: first.Reason, Words: first.Words, Files: results})
	e.Decision, e.Result = "Not allowed: "+fileReasonWords(first), filesResult(results)
	a.note(e)
}

var fileReasons = map[string]string{
	files.NotInFolders: "not in a folder chosen for Files",
	files.BadPath:      "no path a file can have here",
	files.NeverWritten: "Sleutel never writes there",
	files.NotAFile:     "no file that Sleutel reads or writes",
	files.NotAFolder:   "no folder",
	files.NotFound:     "not there",
	files.TooLarge:     "larger than 2 MB",
	files.TooMany:      "more than 20 files in one job",
}

func fileReasonWords(r proto.FileResult) string {
	if w, ok := fileReasons[r.Reason]; ok {
		return w
	}
	if r.Status == "stopped" {
		return "stopped in Sleutel"
	}
	if r.Words != "" {
		return r.Words
	}
	return r.Reason
}

// filesWhat is what a files job asks, as the log writes it: its steps.
func filesWhat(items []files.Item, looks map[int]files.Look) string {
	var out []string
	for i, it := range items {
		look := looks[i]
		_, _, step := files.Words(it, sizeOf(it, look), max(look.Replaces, 0))
		out = append(out, step)
	}
	return strings.Join(out, "; ")
}

// broughtBytes is what a file's answer brings: its text and its data as sent.
func broughtBytes(r proto.FileResult) int {
	n := 0
	if r.Text != nil {
		n += len(*r.Text)
	}
	if r.Data != nil {
		n += len(*r.Data)
	}
	return n
}

func sizeOf(it files.Item, look files.Look) int64 {
	if it.Op == "write" {
		return int64(len(it.Bytes))
	}
	return look.Size
}

// filesResult is what the files of a job came to, as the log writes it.
func filesResult(results []proto.FileResult) string {
	var out []string
	for _, r := range results {
		switch {
		case r.Status == "done" && r.Op == "list":
			out = append(out, fmt.Sprintf("listed %d entries", len(*r.Entries)+*r.More))
		case r.Status == "done" && r.Op == "read":
			out = append(out, "read "+files.SizeText(*r.Size))
		case r.Status == "done":
			out = append(out, "wrote "+files.SizeText(*r.Size))
		default:
			out = append(out, r.Status+": "+fileReasonWords(r))
		}
	}
	return strings.Join(out, "; ")
}

// filesText is the notification of files used under a grant, without a question (§1.8).
func (a *Agent) filesText(j proto.Job, items []files.Item, todo []int, via string) string {
	what := fmt.Sprintf("used %d files in your folders", len(todo))
	if len(todo) == 1 {
		it := items[todo[0]]
		place, name := files.Place(it)
		switch it.Op {
		case "list":
			what = "listed the folder " + place
		case "read":
			what = fmt.Sprintf("read “%s” in %s", name, place)
		default:
			what = fmt.Sprintf("wrote “%s” in %s", name, place)
		}
	}
	how := "allowed until " + terms.When(a.State().Terms.Terms.Files.Until, a.ms())
	if via == "chat" {
		how = "allowed in this chat for a while"
		for _, g := range grantsFor(a.Grants.List(a.ms()), j) {
			if g.Chat == grantChat(j) && g.Kind == terms.Files {
				how = "allowed in this chat until " + terms.When(g.Until, a.ms())
			}
		}
	}
	return fmt.Sprintf("Sleutel %s for “%s” (%s).", what, OneLine(j.Chat.Title), how)
}

// FilesQuestionFor writes the client's question about a files job (§1.6; PROTOCOL.md, Files): what happens to each file
// it asks about, literally, the chat and where what is read goes, the text a write brings in its box, and the three
// answers.
func FilesQuestionFor(j proto.Job, items []files.Item, todo []int, looks map[int]files.Look, w Where) ui.Question {
	to := "the AI of the chat"
	if j.To != "" {
		to = OneLine(j.To)
	}
	reads, downloads := false, false
	var texts []int
	for _, i := range todo {
		switch {
		case items[i].Op == "read" && items[i].For == "download":
			downloads = true
		case items[i].Op != "write":
			reads = true
		case items[i].Text != nil:
			texts = append(texts, i)
		}
	}
	chat := fmt.Sprintf("For the chat “%s”, from %s.", OneLine(j.Chat.Title), OneLine(w.Host))
	switch {
	case reads:
		chat += " What Sleutel reads goes to " + to + "."
	case downloads:
		chat += " Sleutel says the file goes to your browser, not to the AI."
	}
	q := ui.Question{
		Lines:   []string{chat},
		Buttons: []string{"Allow once", fmt.Sprintf("Allow this chat for %d minutes", w.ChatMinutes), "Don't allow"},
		Footer:  fmt.Sprintf("If you don't answer within %d seconds, the answer is No.", w.Seconds),
		Timeout: time.Duration(w.Seconds) * time.Second,
	}
	if len(todo) == 1 {
		it, look := items[todo[0]], looks[todo[0]]
		line, note, _ := files.Words(it, sizeOf(it, look), max(look.Replaces, 0))
		q.Title = OneLine(line)
		if it.Attachment != nil {
			q.Lines = append(q.Lines, "It writes the file “"+OneLine(it.Attachment.Name)+"” that was attached to the chat.")
		}
		if note != "" {
			q.Notes = append(q.Notes, OneLine(note))
		}
	} else {
		q.Title = fmt.Sprintf("Sleutel wants to use %d files in your folders", len(todo))
		q.Buttons[0] = fmt.Sprintf("Allow these %d", len(todo))
		for n, i := range todo {
			it, look := items[i], looks[i]
			_, _, step := files.Words(it, sizeOf(it, look), max(look.Replaces, 0))
			q.Lines = append(q.Lines, fmt.Sprintf("%d. %s", n+1, OneLine(step)))
		}
	}
	// The text a write brings is shown in full, as a command is: through show(), in a box.
	if len(texts) > 0 {
		var b strings.Builder
		for n, i := range texts {
			if len(texts) > 1 {
				if n > 0 {
					b.WriteString("\n")
				}
				_, name := files.Place(items[i])
				b.WriteString("── " + name + " ──\n")
			}
			b.WriteString(*items[i].Text)
		}
		q.Box = show.Show(b.String())
		q.Notes = append(q.Notes, q.Box.Warnings...)
	}
	if line := taintLine(j); line != "" {
		q.Notes = append(q.Notes, line)
	}
	return q
}

// ErrHomeFolder is what AddFolder says before it takes a folder that is the home folder or holds it (§1.9): the Terms
// page shows it and asks again with the person's confirmation.
var ErrHomeFolder = errors.New(files.HomeWarning)

// AddFolder adds a folder to Files from the client's own window (the Terms page asks it): the folder's real path is
// taken, named as every client names it, refused when it holds the client's own files, and, when it is the home folder
// or holds it, taken only once home says the person confirmed the warning. Adding a folder widens the terms, so the
// client's own window asks for it too (ChangeTerms).
func (a *Agent) AddFolder(ctx context.Context, path string, home bool, src terms.Source) error {
	real, err := a.realFolder(path)
	if err != nil {
		return err
	}
	cur := a.State().Terms
	if slices.ContainsFunc(cur.Settings.Folders, func(f terms.Folder) bool {
		return files.Within(real, f.Path, files.GOOS()) && files.Within(f.Path, real, files.GOOS())
	}) {
		return errors.New("This folder is chosen already.")
	}
	disk := a.disk(cur.Settings)
	name, warn, refuse := files.Choose(real, disk.Home, disk.Own, folderNames(cur.Settings.Folders), files.GOOS())
	if refuse != "" {
		return errors.New(files.OwnWords)
	}
	if warn != "" && !home {
		return ErrHomeFolder
	}
	next := cur.Clone()
	next.Settings.Folders = append(next.Settings.Folders, terms.Folder{Name: name, Path: real})
	return a.ChangeTerms(ctx, next, src)
}

// RemoveFolder takes a folder away from Files, which narrows the terms at once, from any source.
func (a *Agent) RemoveFolder(name string, src terms.Source) error {
	next := a.State().Terms.Clone()
	n := len(next.Settings.Folders)
	next.Settings.Folders = slices.DeleteFunc(next.Settings.Folders, func(f terms.Folder) bool { return f.Name == name })
	if len(next.Settings.Folders) == n {
		return errors.New("“" + name + "” is not a folder of Files here.")
	}
	return a.ChangeTerms(context.Background(), next, src)
}

func folderNames(fs []terms.Folder) []string {
	var out []string
	for _, f := range fs {
		out = append(out, f.Name)
	}
	return out
}

// realFolder is the real path of a folder the person named (~ for the home folder), or why it cannot be one. A folder is
// taken as people paste one: in quotes (Explorer's Copy as path), or as a file address (a folder dropped from a file
// manager into the field).
func (a *Agent) realFolder(path string) (string, error) {
	p := strings.TrimSpace(path)
	if len(p) >= 2 && (p[0] == '"' || p[0] == '\'') && p[len(p)-1] == p[0] {
		p = strings.TrimSpace(p[1 : len(p)-1])
	}
	if strings.HasPrefix(strings.ToLower(p), "file://") {
		u, err := url.Parse(p)
		remote := err == nil && u.Host != "" && !strings.EqualFold(u.Host, "localhost")
		switch {
		case err != nil:
			return "", errors.New("“" + OneLine(path) + "” is no folder Sleutel can use.")
		case remote && files.GOOS() != "windows":
			return "", errors.New("“" + OneLine(path) + "” is an address of another computer, not a folder of this computer.")
		case remote:
			p = `\\` + u.Host + filepath.FromSlash(u.Path) // file://server/share is \\server\share, a share Windows opens
		case files.GOOS() == "windows":
			p = strings.TrimPrefix(filepath.FromSlash(u.Path), `\`) // file:///C:/Users/… is C:\Users\…
		default:
			p = u.Path
		}
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		p = filepath.Join(a.Store.P.Home, p[1:])
	}
	if !filepath.IsAbs(p) {
		return "", errors.New("Give the whole path of the folder, as " + filepath.Join(a.Store.P.Home, "Documents") + ".")
	}
	// The folder is kept by its real path as the disk resolves it (on Windows with its junctions and mapped drives), so
	// that each later path is checked against the same.
	real, err := files.RealFolder(p)
	switch {
	case err == nil:
		return real, nil
	case errors.Is(err, fs.ErrNotExist):
		return "", errors.New("There is no folder “" + OneLine(path) + "” on this computer.")
	default:
		return "", errors.New("“" + OneLine(path) + "” is no folder Sleutel can use.")
	}
}

// checkFolders checks the folders a change of the terms adds, whatever sent it (the Terms page sends the whole terms):
// each must be a folder by its real path, named as AddFolder names it, and none may hold the client's own files; a folder
// the person already chose keeps its name. It gives the lines the client's own window adds to its question: the warning
// of a folder that is the home folder or holds it.
func (a *Agent) checkFolders(cur, next terms.File) ([]string, error) {
	var lines []string
	var taken []string
	for _, f := range next.Settings.Folders {
		if slices.Contains(cur.Settings.Folders, f) {
			taken = append(taken, f.Name)
			continue
		}
		real, err := a.realFolder(f.Path)
		if err != nil {
			return nil, err
		}
		disk := a.disk(next.Settings)
		name, warn, refuse := files.Choose(real, disk.Home, disk.Own, taken, files.GOOS())
		if refuse != "" {
			return nil, errors.New(files.OwnWords)
		}
		if real != f.Path || name != f.Name {
			return nil, errors.New("The folder “" + OneLine(f.Name) + "” is not one the client can name so. Add it with Add folder.")
		}
		if warn != "" {
			lines = append(lines, warn)
		}
		taken = append(taken, name)
	}
	if len(taken) != len(slices.Compact(slices.Sorted(slices.Values(taken)))) {
		return nil, errors.New("Two folders of Files have one name.")
	}
	return lines, nil
}
