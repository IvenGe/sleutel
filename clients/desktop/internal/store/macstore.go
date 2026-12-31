// The Mac client's places, its Keychain items and its start at sign-in, as pure parts that are tested on every system
// (DESIGN device-control §2.8, §3.4, §3.8, §6.4): its state in ~/Library/Application Support/Sleutel client, its log
// in ~/Library/Logs/Sleutel client, the device key, the MAC key and the sealed terms as generic passwords of the
// service "Sleutel client" in the person's login keychain (whose access list names the program that made them, so that
// another program that asks makes macOS ask the person), a look at the terms every few seconds while the client runs
// (macOS tells a program nothing of a change to its item), and what SMAppService.mainApp is told for Start the client
// when I sign in. The Security and ServiceManagement calls are in keychain_darwin.go and signin_darwin.go.
package store

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"time"
)

const macFolder = "Sleutel client"

// maxSocket is the longest path of a Unix socket on macOS (sun_path, 104 bytes with its closing NUL).
const maxSocket = 103

// MacPathsFor gives the Mac places of a home folder; tmp is the person's own temporary folder ($TMPDIR, which macOS
// makes for each user, mode 0700), for the socket when its path in the home folder would be too long. Without a home
// folder the client keeps nothing.
func MacPathsFor(home, tmp string) Paths {
	if !filepath.IsAbs(home) {
		return Paths{}
	}
	support := filepath.Join(home, "Library", "Application Support", macFolder)
	p := Paths{Home: home, Config: support, State: support, Logs: filepath.Join(home, "Library", "Logs", macFolder)}
	p.Socket = filepath.Join(support, "control.sock")
	if len(p.Socket) > maxSocket {
		p.Socket = ""
		if s := filepath.Join(tmp, "sleutel-client.sock"); filepath.IsAbs(tmp) && len(s) <= maxSocket {
			p.Socket = s
		}
	}
	return p
}

// A Dict is a dictionary of the Security framework as the client writes it: its keys and its constant values by their
// names in Security.framework (kSecClass, kSecClassGenericPassword), its other values a string, bytes or a bool.
// keychain_darwin.go makes a CFDictionary of it.
type Dict map[string]any

// A Const is a constant of the Security framework, by its name.
type Const string

// KeychainService is the service of the client's Keychain items; each secret is an account of it.
const KeychainService = macFolder

// keychainService is the service the items are made under: KeychainService, but another in the macOS tests, so that a
// test run on a person's own Mac never touches their client's items.
var keychainService = KeychainService

// TermsItem is the account of the item that keeps the sealed terms.
const TermsItem = "terms"

var itemText = map[string]string{
	DeviceKey:    "The key by which this Mac proves itself to your Sleutel",
	DeviceKeyNew: "The next key of this Mac, while Sleutel has not yet confirmed it",
	TermsMAC:     "The key that seals the terms of the Sleutel client on this Mac",
	TermsItem:    "The terms of the Sleutel client on this Mac",
}

// KeychainQuery finds the item of a secret: a generic password of the client's service, in the login keychain (no
// data-protection keychain, which needs an entitlement only a signed developer gets, and nothing that syncs).
func KeychainQuery(name string) Dict {
	return Dict{"kSecClass": Const("kSecClassGenericPassword"), "kSecAttrService": keychainService, "kSecAttrAccount": name}
}

// KeychainItem is a new item of a secret, with the label and the description Keychain Access shows.
func KeychainItem(name string, value []byte) Dict {
	d := KeychainQuery(name)
	d["kSecAttrLabel"] = macFolder + ": " + name
	d["kSecAttrDescription"] = itemText[name]
	d["kSecValueData"] = value
	return d
}

// KeychainRead asks for one item's value.
func KeychainRead(name string) Dict {
	d := KeychainQuery(name)
	d["kSecReturnData"] = true
	d["kSecMatchLimit"] = Const("kSecMatchLimitOne")
	return d
}

// KeychainChange is the change of an item's value.
func KeychainChange(value []byte) Dict { return Dict{"kSecValueData": value} }

// The OSStatus values the client tells apart (SecBase.h).
const (
	errSecSuccess               = 0
	errSecUserCanceled          = -128
	errSecNotAvailable          = -25291
	errSecAuthFailed            = -25293
	errSecNoSuchKeychain        = -25294
	errSecDuplicateItem         = -25299
	errSecItemNotFound          = -25300
	errSecInteractionNotAllowed = -25308
)

// KeychainThere tells from the status of a first look whether this Mac has a Keychain for the client. Only a Mac with
// none keeps the keys in files: a Keychain that refuses (the person chose Deny when macOS asked after an update, or it
// stays locked) is still the one the client uses, as falling back to files then would start it unpaired with new keys.
func KeychainThere(status int32) bool {
	return status != errSecNotAvailable && status != errSecNoSuchKeychain
}

// KeychainError says in plain words why the Keychain refused; nil for errSecSuccess.
func KeychainError(status int32) error {
	switch status {
	case errSecSuccess:
		return nil
	case errSecUserCanceled, errSecAuthFailed:
		return errors.New("macOS did not give Sleutel client its Keychain item: you chose Deny, or the password was not given")
	case errSecInteractionNotAllowed:
		return errors.New("macOS did not give Sleutel client its Keychain item: the Keychain is locked, and macOS could not ask you to unlock it")
	case errSecNotAvailable, errSecNoSuchKeychain:
		return errors.New("this Mac has no Keychain the client can use")
	}
	return fmt.Errorf("the Keychain answered %d", status)
}

// KeychainCalls are the Security framework's SecItem functions, each with an OSStatus.
type KeychainCalls interface {
	CopyMatching(q Dict) (data []byte, status int32)
	Add(item Dict) int32
	Update(q, change Dict) int32
	Delete(q Dict) int32
}

type keychain struct{ c KeychainCalls }

// Keychain keeps the secrets, and the sealed terms, as items of the person's login keychain.
func Keychain(c KeychainCalls) Keyring { return keychain{c} }

func (k keychain) Kind() string { return "Keychain" }

func (k keychain) Get(name string) ([]byte, error) {
	b, st := k.c.CopyMatching(KeychainRead(name))
	if st == errSecItemNotFound {
		return nil, ErrNoSecret
	}
	if err := KeychainError(st); err != nil {
		return nil, err
	}
	return b, nil
}

// Set changes the item in place, so that its access list stays as macOS made it; a new one is added.
func (k keychain) Set(name string, value []byte) error {
	st := k.c.Update(KeychainQuery(name), KeychainChange(value))
	if st == errSecItemNotFound {
		st = k.c.Add(KeychainItem(name, value))
	}
	return KeychainError(st)
}

func (k keychain) Delete(name string) error {
	if st := k.c.Delete(KeychainQuery(name)); st != errSecItemNotFound {
		return KeychainError(st)
	}
	return nil
}

// A Doc keeps the sealed terms somewhere other than the terms file. Read gives fs.ErrNotExist for terms not kept.
type Doc interface {
	Read() ([]byte, error)
	Write(b []byte) error
	Remove() error
}

// TermsDoc keeps the sealed terms as the Keychain item "terms" (Open takes it).
func (k keychain) TermsDoc() Doc { return keychainDoc{k} }

type keychainDoc struct{ k keychain }

func (d keychainDoc) Read() ([]byte, error) {
	b, err := d.k.Get(TermsItem)
	if errors.Is(err, ErrNoSecret) {
		return nil, fs.ErrNotExist
	}
	return b, err
}

func (d keychainDoc) Write(b []byte) error { return d.k.Set(TermsItem, b) }
func (d keychainDoc) Remove() error        { return d.k.Delete(TermsItem) }

// Poll looks at the terms every while ctx lasts and tells onChange of a change the client did not make: macOS tells a
// program nothing when another one changes its Keychain item (or its file), so the client looks. The watch_darwin.go
// Watch is this, every two seconds.
func (s *Store) Poll(ctx context.Context, every time.Duration, onChange func(why string)) {
	s.watchLoop(ctx, func() ([]string, bool, error) {
		select {
		case <-ctx.Done():
		case <-time.After(every):
		}
		return nil, true, nil
	}, onChange)
}

// The states SMAppService.mainApp gives (SMAppServiceStatus).
const (
	SignInNotRegistered    = 0
	SignInEnabled          = 1
	SignInRequiresApproval = 2
	SignInNotFound         = 3
)

// SignInChange says what SMAppService.mainApp is told so that the client starts at sign-in as Start the client when I
// sign in says: registered while the box is ticked and it is not (macOS then shows "Background Items Added"),
// unregistered while the box is not ticked. A start that waits for the person's approval in Login Items is theirs to
// give; registering it again changes nothing.
func SignInChange(status int, want bool) (register, unregister bool) {
	switch status {
	case SignInEnabled, SignInRequiresApproval:
		return false, !want
	}
	return want, false
}

// SignInText is the Terms page's line for a start at sign-in that does not happen yet; "" when it does, or is off.
func SignInText(status int) string {
	switch status {
	case SignInRequiresApproval:
		return "macOS waits for you to allow Sleutel client to start when you sign in: System Settings › General › Login Items & Extensions."
	case SignInNotFound:
		return "Sleutel client starts when you sign in only from its app in Applications."
	}
	return ""
}
