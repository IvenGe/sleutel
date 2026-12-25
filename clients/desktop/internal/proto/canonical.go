// Package proto speaks the Sleutel client protocol (clients/protocol/PROTOCOL.md): the texts a device signs and its key,
// pairing, signed requests with the time offset and a key rotation whose answer may be lost, and the poll loop with its
// back-off, the job book (a job id runs once, an expired job is refused) and what the server says of the device
// (revoked, cloned, restarted). What a job may do is not decided here: that is the terms package.
package proto

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// RequestText is what a signed request signs.
func RequestText(origin, device, method, path string, time int64, nonce, run, bodySha string) string {
	return strings.Join([]string{"SLEUTEL-CLIENT-2", origin, device, strings.ToUpper(method), path, strconv.FormatInt(time, 10), nonce, run, bodySha}, "\n")
}

// PairText is what a new key signs to prove that the device holds it.
func PairText(origin, code, key string) string {
	return strings.Join([]string{"SLEUTEL-PAIR-2", origin, code, key}, "\n")
}

// RotateText is what the new key signs when the device makes a new key.
func RotateText(origin, device, key string) string {
	return strings.Join([]string{"SLEUTEL-ROTATE-2", origin, device, key}, "\n")
}

// BodySha is the sha256 of the exact bytes of a body, in hex.
func BodySha(body []byte) string {
	s := sha256.Sum256(body)
	return hex.EncodeToString(s[:])
}

// CheckCode is the code both sides show: the first 8 bytes of sha256 of the key's SPKI bytes, as a number, modulo
// 1,000,000, written as 6 digits.
func CheckCode(key string) (string, error) {
	der, err := base64.StdEncoding.DecodeString(key)
	if err != nil {
		return "", err
	}
	s := sha256.Sum256(der)
	return fmt.Sprintf("%06d", binary.BigEndian.Uint64(s[:8])%1000000), nil
}

// ShowCheck writes a check code as both sides show it: 482 913.
func ShowCheck(code string) string {
	if len(code) != 6 {
		return code
	}
	return code[:3] + " " + code[3:]
}

var codeRe = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{8}$`)

// NormalCode reads a pairing code as typed: any case, with or without its dash or spaces, O for 0, I and L for 1. Empty
// when it is no code.
func NormalCode(typed string) string {
	c := strings.ToUpper(typed)
	c = strings.NewReplacer(" ", "", "\t", "", "\n", "", "-", "", "O", "0", "I", "1", "L", "1").Replace(c)
	if !codeRe.MatchString(c) {
		return ""
	}
	return c
}

// ShownCode writes a code with its dash: K7Q4-M2XD.
func ShownCode(code string) string {
	if len(code) != 8 {
		return code
	}
	return code[:4] + "-" + code[4:]
}

var ErrAddress = errors.New("This is not the address of a Sleutel. Use the address that Pair a device… shows, as https://sleutel.example.org.")

// OriginOf gives the origin of a server's address as a browser writes it: https:// or http://, the host in lower case,
// the port only when it is not the default. An address without a scheme is https.
func OriginOf(address string) (string, error) {
	a := strings.TrimSpace(address)
	if a == "" {
		return "", ErrAddress
	}
	if !strings.Contains(a, "://") {
		if strings.Contains(a, ":") && !strings.Contains(a, ".") && !strings.HasPrefix(a, "[") && !strings.Contains(a, "localhost") {
			return "", ErrAddress
		}
		a = "https://" + a
	}
	u, err := url.Parse(a)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.Opaque != "" {
		return "", ErrAddress
	}
	host, port := strings.ToLower(u.Hostname()), u.Port()
	if host == "" {
		return "", ErrAddress
	}
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if port != "" {
		if p, err := strconv.Atoi(port); err != nil || p < 1 || p > 65535 {
			return "", ErrAddress
		}
	}
	if port == "" || (u.Scheme == "https" && port == "443") || (u.Scheme == "http" && port == "80") {
		return u.Scheme + "://" + host, nil
	}
	return u.Scheme + "://" + net.JoinHostPort(strings.Trim(host, "[]"), port), nil
}

// HostOf is the host of an origin, as the client's texts name a server: sleutel.example.org.
func HostOf(origin string) string {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return origin
	}
	return u.Host
}

// ParseLink reads a pairing link, <origin>/#pair=<code>.
func ParseLink(link string) (origin, code string, err error) {
	l := strings.TrimSpace(link)
	i := strings.Index(l, "#pair=")
	if i < 0 {
		return "", "", errors.New("This is not a pairing link. Copy it from Pair a device… in Sleutel, or give the address and the code.")
	}
	if code = NormalCode(l[i+len("#pair="):]); code == "" {
		return "", "", ErrCode
	}
	origin, err = OriginOf(l[:i])
	return origin, code, err
}
