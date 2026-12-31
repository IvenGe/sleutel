//go:build !windows

// The keyring of the Linux and macOS clients: the Secret Service where the desktop has one.
package store

// OpenKeyring gives the Secret Service when the desktop has one, else files in dir that only this user can read.
func OpenKeyring(dir string) Keyring {
	if s := SecretService(); s != nil {
		return s
	}
	return FileKeyring(dir)
}
