package proto

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
)

// A Key is the device's ECDSA P-256 key. Its public half travels as SPKI DER in standard base64; the private half never
// leaves the device.
type Key struct {
	priv *ecdsa.PrivateKey
	pub  string
}

func NewKey() (*Key, error) {
	p, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	return keyOf(p)
}

func keyOf(p *ecdsa.PrivateKey) (*Key, error) {
	der, err := x509.MarshalPKIXPublicKey(&p.PublicKey)
	if err != nil {
		return nil, err
	}
	return &Key{priv: p, pub: base64.StdEncoding.EncodeToString(der)}, nil
}

// Public is the public half as the server keeps it.
func (k *Key) Public() string { return k.pub }

// Sign gives the DER ECDSA-SHA256 signature of text, in base64url without padding.
func (k *Key) Sign(text string) (string, error) {
	h := sha256.Sum256([]byte(text))
	sig, err := ecdsa.SignASN1(rand.Reader, k.priv, h[:])
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(sig), nil
}

// Marshal writes the private key (PKCS #8 DER), for the key store.
func (k *Key) Marshal() []byte {
	b, _ := x509.MarshalPKCS8PrivateKey(k.priv)
	return b
}

// ParseKey reads a key the store kept.
func ParseKey(der []byte) (*Key, error) {
	any, err := x509.ParsePKCS8PrivateKey(der)
	if err != nil {
		return nil, err
	}
	p, ok := any.(*ecdsa.PrivateKey)
	if !ok || p.Curve != elliptic.P256() {
		return nil, errors.New("not a P-256 key")
	}
	return keyOf(p)
}

// Verify says whether sig (base64url, DER) is pub's signature over text.
func Verify(pub, text, sig string) bool {
	der, err := base64.StdEncoding.DecodeString(pub)
	if err != nil {
		return false
	}
	k, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		return false
	}
	ek, ok := k.(*ecdsa.PublicKey)
	if !ok {
		return false
	}
	s, err := base64.RawURLEncoding.DecodeString(sig)
	if err != nil {
		return false
	}
	h := sha256.Sum256([]byte(text))
	return ecdsa.VerifyASN1(ek, h[:], s)
}
