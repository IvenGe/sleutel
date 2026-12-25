package store

import (
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// A Keyring keeps the device key and the MAC key of the terms.
type Keyring interface {
	Get(name string) ([]byte, error)
	Set(name string, value []byte) error
	Delete(name string) error
	Kind() string // "secret service" or "file"
}

var ErrNoSecret = errors.New("no such secret")

// The names of the secrets the client keeps.
const (
	DeviceKey    = "device-key"
	DeviceKeyNew = "device-key-new" // while a rotation's answer is unknown
	TermsMAC     = "terms-mac"
)

var Secrets = []string{DeviceKey, DeviceKeyNew, TermsMAC}

// OpenKeyring gives the Secret Service when the desktop has one, else files in dir that only this user can read.
func OpenKeyring(dir string) Keyring {
	if s := SecretService(); s != nil {
		return s
	}
	return FileKeyring(dir)
}

// KeyringText is what the Terms page says when the keys are files (§3.4); nothing when they are in a keyring.
func KeyringText(k Keyring) string {
	if k.Kind() == "file" {
		return "Your desktop has no keyring, so the key is a file. A backup of your home folder holds it."
	}
	return ""
}

type fileKeyring struct{ dir string }

// FileKeyring keeps each secret in a file of mode 0600 in a folder of mode 0700: the device key in key.pem.
func FileKeyring(dir string) Keyring { return fileKeyring{dir} }

func (f fileKeyring) Kind() string { return "file" }

func (f fileKeyring) file(name string) string {
	switch name {
	case DeviceKey:
		return filepath.Join(f.dir, "key.pem")
	case DeviceKeyNew:
		return filepath.Join(f.dir, "key-new.pem")
	}
	return filepath.Join(f.dir, strings.ReplaceAll(name, "/", "_")+".secret")
}

func blockType(name string) string {
	if strings.HasSuffix(name, "key") || strings.HasSuffix(name, "key-new") {
		return "PRIVATE KEY"
	}
	return "SLEUTEL CLIENT SECRET"
}

func (f fileKeyring) Get(name string) ([]byte, error) {
	b, err := os.ReadFile(f.file(name))
	if os.IsNotExist(err) {
		return nil, ErrNoSecret
	}
	if err != nil {
		return nil, err
	}
	blk, _ := pem.Decode(b)
	if blk == nil {
		return nil, errors.New(f.file(name) + " cannot be read")
	}
	return blk.Bytes, nil
}

func (f fileKeyring) Set(name string, value []byte) error {
	if err := os.MkdirAll(f.dir, 0o700); err != nil {
		return err
	}
	os.Chmod(f.dir, 0o700)
	return writeFile(f.file(name), pem.EncodeToMemory(&pem.Block{Type: blockType(name), Bytes: value}))
}

func (f fileKeyring) Delete(name string) error {
	err := os.Remove(f.file(name))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// writeFile writes a file of mode 0600 whole: to a file beside it, then in its place.
func writeFile(path string, b []byte) error {
	tmp := path + ".new"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}
