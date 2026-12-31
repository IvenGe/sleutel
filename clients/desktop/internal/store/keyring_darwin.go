//go:build darwin

// The keyring of the Mac client: the person's Keychain (§2.8, §3.4); files only this user can read where macOS gives
// the client no Keychain to use, which the Terms page says (KeyringText).
package store

// OpenKeyring gives the Keychain, else files in dir.
func OpenKeyring(dir string) Keyring {
	if k, err := MacKeychain(); err == nil {
		return k
	}
	return FileKeyring(dir)
}
