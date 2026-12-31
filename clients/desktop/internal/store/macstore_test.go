package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"sleutel/client/internal/terms"
)

// On a Mac the client keeps its terms (where there is no Keychain), its marks and its lock in ~/Library/Application
// Support/Sleutel client, and its log where macOS keeps the logs of a person's programs, ~/Library/Logs/Sleutel client
// (DESIGN device-control §3.8, §6.4). Its socket is there too, unless that path is longer than a Unix socket's 104
// bytes: then it is in the person's own temporary folder.
func TestTheMacClientKeepsItsStateInApplicationSupportAndItsLogInLogs(t *testing.T) {
	p := MacPathsFor("/Users/you", "/var/folders/xy/abc/T/")
	want := Paths{
		Home:   "/Users/you",
		Config: "/Users/you/Library/Application Support/Sleutel client",
		State:  "/Users/you/Library/Application Support/Sleutel client",
		Logs:   "/Users/you/Library/Logs/Sleutel client",
		Socket: "/Users/you/Library/Application Support/Sleutel client/control.sock",
	}
	if p != want {
		t.Fatalf("MacPathsFor = %+v\nwant %+v", p, want)
	}
	if p.Log() != "/Users/you/Library/Logs/Sleutel client/log.jsonl" {
		t.Errorf("the log is %s", p.Log())
	}
	long := "/Users/" + strings.Repeat("a", 60)
	if q := MacPathsFor(long, "/var/folders/xy/abc/T/"); q.Socket != "/var/folders/xy/abc/T/sleutel-client.sock" {
		t.Errorf("a home whose socket path would be too long gives %s", q.Socket)
	}
	if q := MacPathsFor(long, "relative/T"); q.Socket != "" {
		t.Errorf("without a whole temporary folder and with too long a path there is no socket: %s", q.Socket)
	}
	if q := MacPathsFor("", "/tmp"); q.Config != "" || q.State != "" || q.Logs != "" {
		t.Errorf("without a home folder the client keeps nothing: %+v", q)
	}
	// Linux and Windows keep the log in their state folder, as before.
	if l := PathsFor("/home/you", map[string]string{}).Log(); l != "/home/you/.local/state/sleutel-client/log.jsonl" {
		t.Errorf("the Linux log is %s", l)
	}
}

// The Keychain's items of the client, as dictionaries of the Security framework (§2.8, §3.4): generic passwords of the
// service "Sleutel client", one account per secret, in the person's login keychain (no data-protection keychain, which
// needs an entitlement, and nothing that syncs). The item's access list is the Keychain's own: it names the program
// that made the item, so another program that asks makes macOS ask the person.
func TestTheKeychainItemsOfTheClientAreGenericPasswordsOfItsService(t *testing.T) {
	q := Dict{"kSecClass": Const("kSecClassGenericPassword"), "kSecAttrService": "Sleutel client", "kSecAttrAccount": "device-key"}
	if got := KeychainQuery(DeviceKey); !reflect.DeepEqual(got, q) {
		t.Errorf("KeychainQuery = %v, want %v", got, q)
	}
	item := Dict{"kSecClass": Const("kSecClassGenericPassword"), "kSecAttrService": "Sleutel client", "kSecAttrAccount": "terms",
		"kSecAttrLabel": "Sleutel client: terms", "kSecAttrDescription": "The terms of the Sleutel client on this Mac", "kSecValueData": []byte("{}")}
	if got := KeychainItem(TermsItem, []byte("{}")); !reflect.DeepEqual(got, item) {
		t.Errorf("KeychainItem = %v\nwant %v", got, item)
	}
	read := Dict{"kSecClass": Const("kSecClassGenericPassword"), "kSecAttrService": "Sleutel client", "kSecAttrAccount": "terms-mac",
		"kSecReturnData": true, "kSecMatchLimit": Const("kSecMatchLimitOne")}
	if got := KeychainRead(TermsMAC); !reflect.DeepEqual(got, read) {
		t.Errorf("KeychainRead = %v, want %v", got, read)
	}
	if got := KeychainChange([]byte("x")); !reflect.DeepEqual(got, Dict{"kSecValueData": []byte("x")}) {
		t.Errorf("KeychainChange = %v", got)
	}
	for _, d := range []Dict{KeychainQuery(DeviceKey), KeychainItem(DeviceKey, nil), KeychainRead(DeviceKey)} {
		for k := range d {
			if strings.Contains(k, "Synchronizable") || strings.Contains(k, "DataProtection") || strings.Contains(k, "AccessGroup") {
				t.Errorf("%s: the client's items stay in this Mac's login keychain", k)
			}
		}
	}
}

// fakeKeychain answers as SecItem* do, for one service.
type fakeKeychain struct {
	mu    sync.Mutex
	items map[string][]byte
	calls []string
	deny  bool // the person chose Deny when macOS asked
}

func (f *fakeKeychain) account(d Dict) string {
	if d["kSecClass"] != Const("kSecClassGenericPassword") || d["kSecAttrService"] != KeychainService {
		panic("an item of another class or service")
	}
	return d["kSecAttrAccount"].(string)
}

func (f *fakeKeychain) CopyMatching(q Dict) ([]byte, int32) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "copy "+f.account(q))
	if f.deny {
		return nil, -128
	}
	v, ok := f.items[f.account(q)]
	if !ok {
		return nil, -25300
	}
	return append([]byte{}, v...), 0
}

func (f *fakeKeychain) Add(item Dict) int32 {
	f.mu.Lock()
	defer f.mu.Unlock()
	a := f.account(item)
	f.calls = append(f.calls, "add "+a)
	if _, ok := f.items[a]; ok {
		return -25299
	}
	if f.items == nil {
		f.items = map[string][]byte{}
	}
	f.items[a] = append([]byte{}, item["kSecValueData"].([]byte)...)
	return 0
}

func (f *fakeKeychain) Update(q, change Dict) int32 {
	f.mu.Lock()
	defer f.mu.Unlock()
	a := f.account(q)
	f.calls = append(f.calls, "update "+a)
	if _, ok := f.items[a]; !ok {
		return -25300
	}
	f.items[a] = append([]byte{}, change["kSecValueData"].([]byte)...)
	return 0
}

func (f *fakeKeychain) Delete(q Dict) int32 {
	f.mu.Lock()
	defer f.mu.Unlock()
	a := f.account(q)
	f.calls = append(f.calls, "delete "+a)
	if _, ok := f.items[a]; !ok {
		return -25300
	}
	delete(f.items, a)
	return 0
}

func (f *fakeKeychain) set(a string, b []byte) { f.mu.Lock(); f.items[a] = b; f.mu.Unlock() }

// The device key and the MAC key of the terms are Keychain items: a secret that is not there reads as none, a new one
// is added and a known one changed in place, and a delete of one that is gone is no error. A Keychain that refuses (the
// person chose Deny, the Keychain stays locked) says so in plain words.
func TestTheKeysOfAMacAreKeptInTheKeychain(t *testing.T) {
	f := &fakeKeychain{}
	k := Keychain(f)
	if k.Kind() != "Keychain" || KeyringText(k) != "" {
		t.Errorf("kind %q, text %q", k.Kind(), KeyringText(k))
	}
	if _, err := k.Get(DeviceKey); !errors.Is(err, ErrNoSecret) {
		t.Fatalf("a key not yet there: %v", err)
	}
	if err := k.Set(DeviceKey, []byte("one")); err != nil {
		t.Fatal(err)
	}
	if err := k.Set(DeviceKey, []byte("two")); err != nil {
		t.Fatal(err)
	}
	if b, err := k.Get(DeviceKey); err != nil || string(b) != "two" {
		t.Fatalf("Get = %q, %v", b, err)
	}
	if err := k.Delete(DeviceKey); err != nil {
		t.Fatal(err)
	}
	if err := k.Delete(DeviceKey); err != nil {
		t.Fatalf("a delete of a key that is gone: %v", err)
	}
	want := []string{"copy device-key", "update device-key", "add device-key", "update device-key", "copy device-key", "delete device-key", "delete device-key"}
	if !reflect.DeepEqual(f.calls, want) {
		t.Errorf("calls %v\nwant %v", f.calls, want)
	}
	f.deny = true
	_, err := k.Get(TermsMAC)
	if err == nil || errors.Is(err, ErrNoSecret) || !strings.Contains(err.Error(), "macOS did not give Sleutel client its Keychain item") {
		t.Errorf("a Keychain that refuses: %v", err)
	}
	for status, words := range map[int32]string{-25308: "the Keychain is locked", -128: "you chose Deny", -25293: "you chose Deny", -25291: "no Keychain", -61: "-61"} {
		if e := KeychainError(status); e == nil || !strings.Contains(e.Error(), words) {
			t.Errorf("KeychainError(%d) = %v, want it to say %q", status, e, words)
		}
	}
	if KeychainError(0) != nil {
		t.Error("errSecSuccess is no error")
	}
}

// With the Keychain, the terms themselves are a Keychain item, sealed with their MAC as the file is on Linux, and no
// terms file is written: a program that changes the item, or deletes it once the client keeps a MAC key, turns
// everything off and pauses, as a changed file does (§2.8).
func TestOnAMacTheTermsAreAKeychainItemUnderTheirMAC(t *testing.T) {
	dir := t.TempDir()
	f := &fakeKeychain{}
	p := MacPathsFor(dir, "/tmp")
	s := Open(p, Keychain(f))
	if s.Doc == nil {
		t.Fatal("a store with the Keychain keeps its terms there")
	}
	st, why, err := s.Load()
	if err != nil || why != "" || st.Terms.Terms.Of(terms.Commands).Scope != terms.Off {
		t.Fatalf("a first start: %v %q %+v", err, why, st)
	}
	st.Terms.Terms.Commands = terms.Grant{Scope: terms.Ask}
	st.Pairing = &Pairing{Origin: "https://sleutel.example.test", Device: "pd-test"}
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(p.Config, "terms.json")); !os.IsNotExist(err) {
		t.Errorf("no terms file is written next to the Keychain item: %v", err)
	}
	if f.items[TermsItem] == nil || f.items[TermsMAC] == nil {
		t.Fatalf("items %v", f.calls)
	}
	got, why, err := s.Load()
	if err != nil || why != "" || got.Terms.Terms.Of(terms.Commands).Scope != terms.Ask || got.Pairing.Device != "pd-test" {
		t.Fatalf("read back: %v %q %+v", err, why, got)
	}
	// Another program writes the item (it got past macOS's question): it cannot make the MAC.
	f.set(TermsItem, []byte(strings.Replace(string(f.items[TermsItem]), `"ask"`, `"allow"`, 1)))
	got, why, _ = s.Load()
	if why != ChangedText || got.Terms.Terms.Of(terms.Commands).Scope != terms.Off || !got.Terms.Terms.Paused || got.Pairing == nil {
		t.Errorf("a changed item: %q %+v", why, got)
	}
	delete(f.items, TermsItem)
	if _, why, _ = s.Load(); why != ChangedText {
		t.Errorf("an item deleted while a MAC key is kept: %q", why)
	}
	// Remove takes the items and the folders, the log's included.
	os.MkdirAll(p.Logs, 0o700)
	os.WriteFile(p.Log(), []byte("{}\n"), 0o600)
	s.Save(st)
	if left := s.Remove(); len(left) != 0 {
		t.Errorf("left %v", left)
	}
	if len(f.items) != 0 {
		t.Errorf("Keychain items left: %v", f.items)
	}
	for _, d := range []string{p.Config, p.Logs} {
		if _, err := os.Stat(d); !os.IsNotExist(err) {
			t.Errorf("%s is still there", d)
		}
	}
}

// macOS tells a program nothing when another one changes its Keychain item, so while the client runs it looks at the
// item every few seconds: a change it did not make is told, its own writes are not, and nothing is told once it ended.
func TestTheMacClientLooksAtItsTermsWhileItRuns(t *testing.T) {
	f := &fakeKeychain{}
	s := Open(MacPathsFor(t.TempDir(), "/tmp"), Keychain(f))
	st, _, _ := s.Load()
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	told := make(chan string, 4)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go s.Poll(ctx, 10*time.Millisecond, func(why string) { told <- why })
	for i := 0; i < 5; i++ {
		st.Terms.Settings.LogDays = 31 + i
		if err := s.Save(st); err != nil {
			t.Fatal(err)
		}
		time.Sleep(15 * time.Millisecond)
	}
	select {
	case why := <-told:
		t.Fatalf("the client's own writes were told: %q", why)
	default:
	}
	f.set(TermsItem, []byte(`{"state":{},"mac":"00"}`))
	select {
	case why := <-told:
		if why != ChangedText {
			t.Errorf("told %q", why)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a change by another program was not told")
	}
	cancel()
	time.Sleep(30 * time.Millisecond)
	for len(told) > 0 {
		<-told
	}
	f.set(TermsItem, []byte(`{"state":{},"mac":"01"}`))
	time.Sleep(50 * time.Millisecond)
	if len(told) > 0 {
		t.Error("a change after the client ended was told")
	}
}

// Start the client when I sign in on a Mac is SMAppService.mainApp (§6.4): the client registers itself while the box
// is ticked and it is not yet registered (macOS then shows "Background Items Added"), unregisters while it is not, and
// leaves alone what waits for the person's approval in Login Items or what macOS cannot find.
func TestTheMacClientRegistersItsStartAtSignInOnlyAsTheBoxSays(t *testing.T) {
	type change struct{ register, unregister bool }
	cases := []struct {
		status int
		want   bool
		do     change
	}{
		{SignInNotRegistered, true, change{true, false}},
		{SignInNotRegistered, false, change{}},
		{SignInEnabled, true, change{}},
		{SignInEnabled, false, change{false, true}},
		{SignInRequiresApproval, true, change{}},
		{SignInRequiresApproval, false, change{false, true}},
		{SignInNotFound, true, change{true, false}},
		{SignInNotFound, false, change{}},
	}
	for _, c := range cases {
		r, u := SignInChange(c.status, c.want)
		if (change{r, u}) != c.do {
			t.Errorf("status %d, wanted %v: register %v, unregister %v; want %+v", c.status, c.want, r, u, c.do)
		}
	}
	if SignInText(SignInRequiresApproval) != "macOS waits for you to allow Sleutel client to start when you sign in: System Settings › General › Login Items & Extensions." {
		t.Errorf("text %q", SignInText(SignInRequiresApproval))
	}
	if SignInText(SignInEnabled) != "" || SignInText(SignInNotRegistered) != "" {
		t.Error("only a start that waits for the person has a line")
	}
	if SignInText(SignInNotFound) != "Sleutel client starts when you sign in only from its app in Applications." {
		t.Errorf("text %q", SignInText(SignInNotFound))
	}
}

// A Keychain that refuses (Deny, still locked, no window to ask in) is still the person's Keychain: the client keeps
// using it and says why it cannot read it, rather than starting again with new keys in files.
func TestOnlyAMacWithoutAKeychainKeepsKeysInFiles(t *testing.T) {
	for st, there := range map[int32]bool{
		errSecSuccess: true, errSecItemNotFound: true, errSecUserCanceled: true, errSecAuthFailed: true,
		errSecInteractionNotAllowed: true, errSecNotAvailable: false, errSecNoSuchKeychain: false,
	} {
		if KeychainThere(st) != there {
			t.Errorf("status %d: there %v", st, !there)
		}
	}
}
