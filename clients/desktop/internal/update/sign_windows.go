// Windows' own signature of the client's program (DESIGN device-control §6.3, §6.6): WinVerifyTrust checks the
// Authenticode signature, and the signer is named by the subject of the certificate that signed it, read from the
// program's own signature (CryptQueryObject, CryptMsgGetParam, CertFindCertificateInStore). An unsigned program is
// told apart from one whose signature fails: only the first counts as unsigned.
package update

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
)

func init() { osSignature = windowsSignature }

var (
	crypt32          = windows.NewLazySystemDLL("crypt32.dll")
	cryptMsgGetParam = crypt32.NewProc("CryptMsgGetParam")
	cryptMsgClose    = crypt32.NewProc("CryptMsgClose")
)

const (
	cmsgSignerCertInfoParam = 7 // CMSG_SIGNER_CERT_INFO_PARAM
	certX500NameStr         = 3 // CERT_X500_NAME_STR
	encoding                = windows.X509_ASN_ENCODING | windows.PKCS_7_ASN_ENCODING
)

func windowsSignature(path string) (Signature, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return Signature{Signed: true}, err
	}
	file := &windows.WinTrustFileInfo{Size: uint32(unsafe.Sizeof(windows.WinTrustFileInfo{})), FilePath: p}
	data := &windows.WinTrustData{
		Size:                            uint32(unsafe.Sizeof(windows.WinTrustData{})),
		UIChoice:                        windows.WTD_UI_NONE,
		RevocationChecks:                windows.WTD_REVOKE_NONE,
		UnionChoice:                     windows.WTD_CHOICE_FILE,
		StateAction:                     windows.WTD_STATEACTION_VERIFY,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(file),
	}
	verr := windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	data.StateAction = windows.WTD_STATEACTION_CLOSE
	windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	switch verr {
	case nil:
	case windows.Errno(windows.TRUST_E_NOSIGNATURE), windows.Errno(windows.TRUST_E_SUBJECT_FORM_UNKNOWN), windows.Errno(windows.TRUST_E_PROVIDER_UNKNOWN):
		return Signature{}, nil
	default:
		return Signature{Signed: true}, verr
	}
	who, err := signerOf(p)
	if err != nil {
		return Signature{Signed: true}, err
	}
	return Signature{Signed: true, Signer: who}, nil
}

// signerOf is the subject of the certificate that signed the program, as an X.500 name.
func signerOf(p *uint16) (string, error) {
	var enc, content, format uint32
	var store, msg windows.Handle
	if err := windows.CryptQueryObject(windows.CERT_QUERY_OBJECT_FILE, unsafe.Pointer(p), windows.CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
		windows.CERT_QUERY_FORMAT_FLAG_BINARY, 0, &enc, &content, &format, &store, &msg, nil); err != nil {
		return "", err
	}
	defer windows.CertCloseStore(store, 0)
	defer cryptMsgClose.Call(uintptr(msg))
	var size uint32
	if r, _, err := cryptMsgGetParam.Call(uintptr(msg), cmsgSignerCertInfoParam, 0, 0, uintptr(unsafe.Pointer(&size))); r == 0 {
		return "", err
	}
	info := make([]byte, size)
	if r, _, err := cryptMsgGetParam.Call(uintptr(msg), cmsgSignerCertInfoParam, 0, uintptr(unsafe.Pointer(&info[0])), uintptr(unsafe.Pointer(&size))); r == 0 {
		return "", err
	}
	cert, err := windows.CertFindCertificateInStore(store, encoding, 0, windows.CERT_FIND_SUBJECT_CERT, unsafe.Pointer(&info[0]), nil)
	if err != nil {
		return "", err
	}
	defer windows.CertFreeCertificateContext(cert)
	flags := uint32(certX500NameStr)
	n := windows.CertGetNameString(cert, windows.CERT_NAME_RDN_TYPE, 0, unsafe.Pointer(&flags), nil, 0)
	if n <= 1 {
		return "", errors.New("the signer's certificate has no subject")
	}
	buf := make([]uint16, n)
	windows.CertGetNameString(cert, windows.CERT_NAME_RDN_TYPE, 0, unsafe.Pointer(&flags), &buf[0], n)
	return windows.UTF16ToString(buf), nil
}
