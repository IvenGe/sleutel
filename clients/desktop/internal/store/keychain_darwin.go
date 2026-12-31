//go:build darwin

// The Keychain of the Mac client through the Security framework (purego, no cgo): SecItemAdd, SecItemCopyMatching,
// SecItemUpdate and SecItemDelete on the dictionaries macstore.go writes, whose constants are read from the framework
// itself by their names.
package store

import (
	"sync"

	"github.com/ebitengine/purego"

	"sleutel/client/internal/macos"
)

type secCalls struct {
	consts map[string]macos.Ref

	add    func(attrs macos.Ref, result *macos.Ref) int32
	copy   func(query macos.Ref, result *macos.Ref) int32
	update func(query, attrs macos.Ref) int32
	delete func(query macos.Ref) int32
}

var (
	secOnce sync.Once
	sec     *secCalls
	secErr  error
)

// The constants the dictionaries name (SecItem.h).
var secNames = []string{"kSecClass", "kSecClassGenericPassword", "kSecAttrService", "kSecAttrAccount", "kSecAttrLabel",
	"kSecAttrDescription", "kSecValueData", "kSecReturnData", "kSecMatchLimit", "kSecMatchLimitOne"}

func security() (*secCalls, error) {
	secOnce.Do(func() {
		if secErr = macos.Load(); secErr != nil {
			return
		}
		lib, err := macos.Framework("/System/Library/Frameworks/Security.framework/Security")
		if err != nil {
			secErr = err
			return
		}
		c := &secCalls{consts: map[string]macos.Ref{}}
		for _, n := range secNames {
			v, err := macos.Constant(lib, n)
			if err != nil {
				secErr = err
				return
			}
			c.consts[n] = v
		}
		purego.RegisterLibFunc(&c.add, lib, "SecItemAdd")
		purego.RegisterLibFunc(&c.copy, lib, "SecItemCopyMatching")
		purego.RegisterLibFunc(&c.update, lib, "SecItemUpdate")
		purego.RegisterLibFunc(&c.delete, lib, "SecItemDelete")
		sec = c
	})
	return sec, secErr
}

// dict makes the CFDictionary of a Dict; free releases what it made.
func (c *secCalls) dict(d Dict) (ref macos.Ref, free func()) {
	var made []macos.Ref
	kv := map[macos.Ref]macos.Ref{}
	for k, v := range d {
		key, ok := c.consts[k]
		if !ok {
			panic("store: the Keychain constant " + k + " is not read") // a name macstore.go writes and secNames lacks
		}
		var val macos.Ref
		switch x := v.(type) {
		case Const:
			val = c.consts[string(x)]
		case string:
			val = macos.String(x)
			made = append(made, val)
		case []byte:
			val = macos.Data(x)
			made = append(made, val)
		case bool:
			val = macos.Bool(x)
		}
		kv[key] = val
	}
	ref = macos.Dict(kv)
	return ref, func() {
		macos.Release(ref)
		for _, m := range made {
			macos.Release(m)
		}
	}
}

func (c *secCalls) CopyMatching(q Dict) ([]byte, int32) {
	d, free := c.dict(q)
	defer free()
	var out macos.Ref
	st := c.copy(d, &out)
	if st != errSecSuccess {
		return nil, st
	}
	defer macos.Release(out)
	return macos.Bytes(out), st
}

func (c *secCalls) Add(item Dict) int32 {
	d, free := c.dict(item)
	defer free()
	return c.add(d, nil)
}

func (c *secCalls) Update(q, change Dict) int32 {
	dq, freeQ := c.dict(q)
	defer freeQ()
	dc, freeC := c.dict(change)
	defer freeC()
	return c.update(dq, dc)
}

func (c *secCalls) Delete(q Dict) int32 {
	d, free := c.dict(q)
	defer free()
	return c.delete(d)
}

// MacKeychain gives the person's Keychain, or an error where this Mac has none the client can use (it then keeps its
// keys in files, as the design allows, and the Terms page says so). A Keychain that is there but refuses (the person
// chose Deny when macOS asked after an update, or it stays locked) is still the one the client uses: falling back to
// files then would start the client unpaired with new keys; it says why it cannot start instead.
func MacKeychain() (Keyring, error) {
	c, err := security()
	if err != nil {
		return nil, err
	}
	// A look for an item that may not be there tells whether there is a Keychain to look in.
	if _, st := c.CopyMatching(KeychainRead(TermsMAC)); st == errSecNotAvailable || st == errSecNoSuchKeychain {
		return nil, KeychainError(st)
	}
	return Keychain(c), nil
}
