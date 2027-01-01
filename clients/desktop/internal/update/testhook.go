//go:build sleutel_testhooks

// In a build with the test hook only (never released: clients/check-release.sh refuses a binary that holds
// TestReleaseHook), Update can be pointed at a test's own release server and key, from the environment:
// SLEUTEL_CLIENT_TEST_RELEASE_KEY (the public half, base64), SLEUTEL_CLIENT_TEST_RELEASE_ADDR (host:port every host is
// dialled at) and SLEUTEL_CLIENT_TEST_RELEASE_CA (a PEM file of the test server's certificate, whose name is
// example.com, as httptest's is).
package update

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http"
	"os"
)

// TestReleaseHook is the mark by which check-release.sh knows a binary whose Update can take a test's key.
var TestReleaseHook = "sleutel-client test hook: Update may take a test's release key and release server; this build is never released"

func init() {
	key, addr, ca := os.Getenv("SLEUTEL_CLIENT_TEST_RELEASE_KEY"), os.Getenv("SLEUTEL_CLIENT_TEST_RELEASE_ADDR"), os.Getenv("SLEUTEL_CLIENT_TEST_RELEASE_CA")
	if key == "" || addr == "" || ca == "" || TestReleaseHook == "" {
		return
	}
	pem, err := os.ReadFile(ca)
	pool := x509.NewCertPool()
	if err != nil || !pool.AppendCertsFromPEM(pem) {
		return
	}
	tr := &http.Transport{
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, addr)
		},
		TLSClientConfig: &tls.Config{RootCAs: pool, ServerName: "example.com"},
	}
	testRelease = &testSetup{Key: key, Transport: tr}
}
