// The Windows client's start at sign-in (DESIGN device-control §1.2, §6.3): a value of the person's own Run key that
// starts the installed program; no service, no scheduled task, nothing that needs an administrator.
package store

import (
	"errors"

	"golang.org/x/sys/windows/registry"
)

// SetStartAtSignIn writes the Run value for the installed program, or removes it.
func SetStartAtSignIn(p Paths, on bool) error {
	k, err := registry.OpenKey(registry.CURRENT_USER, RunKey, registry.SET_VALUE|registry.QUERY_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if on {
		if p.Program == "" {
			return errors.New("the client is not installed")
		}
		return k.SetStringValue(RunValueName, RunValue(p.Program))
	}
	if err := k.DeleteValue(RunValueName); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}

// StartsAtSignIn gives the Run value as it is now ("" when there is none).
func StartsAtSignIn() string {
	k, err := registry.OpenKey(registry.CURRENT_USER, RunKey, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, _ := k.GetStringValue(RunValueName)
	return v
}
