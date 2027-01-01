// Command sleutel-sign signs the manifest of a Sleutel client release with the release key (Ed25519), and checks a
// signature, as the clients do with the public half they are built with (DESIGN device-control §6.6). The private
// half is the owner's: it is made on their own computer and never goes into the repository.
//
//	sleutel-sign keygen <private key file>                       a new key pair; prints the public half
//	sleutel-sign manifest <version> <released> <manifest> <file…> writes manifest.json with the sha256 of each file
//	sleutel-sign sign <private key file> <manifest>               writes <manifest>.sig
//	sleutel-sign verify <public key> <manifest> [--files]         checks <manifest>.sig, and with --files each file's sum
//	                                                              and that each archive holds what Update takes out of it
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

const usage = "sleutel-sign keygen <key> | manifest <version> <released> <manifest.json> <file>... | sign <key> <manifest.json> | verify <public key> <manifest.json> [--files]"

func main() {
	if err := runArgs(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// A Manifest names a release and the sha256 of each of its files.
type Manifest struct {
	Version  string            `json:"version"`
	Released string            `json:"released"`
	Files    map[string]string `json:"files"`
}

var (
	semver = regexp.MustCompile(`^\d{1,6}\.\d{1,6}\.\d{1,6}$`)
	date   = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	sum    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	name   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
)

func check(b []byte) (Manifest, error) {
	var m Manifest
	if err := json.Unmarshal(b, &m); err != nil {
		return m, errors.New("the manifest is not JSON: " + err.Error())
	}
	if !semver.MatchString(m.Version) || !date.MatchString(m.Released) || len(m.Files) == 0 {
		return m, errors.New("a manifest has a version x.y.z, a date released (YYYY-MM-DD) and its files")
	}
	for f, s := range m.Files {
		if !name.MatchString(f) || !sum.MatchString(s) {
			return m, fmt.Errorf("%q: a file of the release is a plain name with the sha256 of its bytes in hex", f)
		}
	}
	// What is signed is what sleutel-sign manifest writes, byte for byte: a key twice, a key of another case, another
	// field or other white space would let the list a person reads differ from the list a client reads.
	if canon, err := json.MarshalIndent(m, "", "  "); err != nil || !bytes.Equal(append(canon, '\n'), b) {
		return m, errors.New("the manifest is not as sleutel-sign manifest writes it: write it anew with sleutel-sign manifest over your own files")
	}
	return m, nil
}

func readKey(path string) (ed25519.PrivateKey, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	blk, _ := pem.Decode(b)
	if blk == nil || blk.Type != "SLEUTEL RELEASE KEY" || len(blk.Bytes) != ed25519.SeedSize {
		return nil, errors.New(path + " is not a release key of sleutel-sign")
	}
	return ed25519.NewKeyFromSeed(blk.Bytes), nil
}

func fileSum(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func runArgs(args []string, out io.Writer) error {
	if len(args) == 0 {
		return errors.New(usage)
	}
	switch {
	case args[0] == "keygen" && len(args) == 2:
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return err
		}
		f, err := os.OpenFile(args[1], os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return fmt.Errorf("%v (keygen never writes over a key)", err)
		}
		if err := pem.Encode(f, &pem.Block{Type: "SLEUTEL RELEASE KEY", Bytes: priv.Seed()}); err != nil {
			f.Close()
			return err
		}
		if err := f.Close(); err != nil {
			return err
		}
		fmt.Fprintf(out, "The private half is in %s. Keep it off GitHub and out of every repository; whoever has it can sign client releases.\nPublic key: %s\n", args[1], base64.StdEncoding.EncodeToString(pub))
		return nil
	case args[0] == "manifest" && len(args) >= 5:
		m := Manifest{Version: args[1], Released: args[2], Files: map[string]string{}}
		for _, p := range args[4:] {
			s, err := fileSum(p)
			if err != nil {
				return err
			}
			m.Files[filepath.Base(p)] = s
		}
		b, _ := json.MarshalIndent(m, "", "  ")
		b = append(b, '\n')
		if _, err := check(b); err != nil {
			return err
		}
		return os.WriteFile(args[3], b, 0o644)
	case args[0] == "sign" && len(args) == 3:
		priv, err := readKey(args[1])
		if err != nil {
			return err
		}
		b, err := os.ReadFile(args[2])
		if err != nil {
			return err
		}
		if _, err := check(b); err != nil {
			return err
		}
		sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, b))
		if err := os.WriteFile(args[2]+".sig", []byte(sig+"\n"), 0o644); err != nil {
			return err
		}
		fmt.Fprintf(out, "Signed %s; the signature is in %s.sig.\n", args[2], args[2])
		return nil
	case args[0] == "verify" && (len(args) == 3 || len(args) == 4 && args[3] == "--files"):
		pub, err := base64.StdEncoding.DecodeString(args[1])
		if err != nil || len(pub) != ed25519.PublicKeySize {
			return errors.New("the public key is the base64 that keygen printed")
		}
		b, err := os.ReadFile(args[2])
		if err != nil {
			return err
		}
		s, err := os.ReadFile(args[2] + ".sig")
		if err != nil {
			return err
		}
		sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(s)))
		if err != nil || !ed25519.Verify(pub, b, sig) {
			return errors.New("This manifest is not signed by this release key.")
		}
		m, err := check(b)
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "%s (version %s) is signed by the release key.\n", args[2], m.Version)
		if len(args) == 4 {
			var names []string
			for f := range m.Files {
				names = append(names, f)
			}
			sort.Strings(names)
			for _, f := range names {
				p := filepath.Join(filepath.Dir(args[2]), f)
				got, err := fileSum(p)
				if err != nil || got != m.Files[f] {
					return fmt.Errorf("%s does not match the manifest", f)
				}
				if err := checkArchive(f, p); err != nil {
					return err
				}
			}
			fmt.Fprintf(out, "%d files match.\n", len(names))
		}
		return nil
	}
	return errors.New(usage)
}
