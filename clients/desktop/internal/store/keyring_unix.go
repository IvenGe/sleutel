//go:build !windows && !darwin

// The keyring of the Linux client: the Secret Service where the desktop has one (the Mac client has keyring_darwin.go).
package store

// OpenKeyring gives the Secret Service when the desktop has one, else files in dir that only this user can read.
func OpenKeyring(dir string) Keyring {
	if s := SecretService(); s != nil {
		return s
	}
	return FileKeyring(dir)
}
