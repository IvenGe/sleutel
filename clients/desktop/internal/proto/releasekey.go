package proto

// ReleaseKey is the public half of the project's client release key (Ed25519, standard base64), with which a client
// checks the signed manifest of an update by itself, with no help from the server (DESIGN device-control §6.6). It is
// empty until the owner makes the key with sleutel-sign keygen (clients/README.md, Making a release); a client
// without it installs no update at all. Only the public half is ever written here.
const ReleaseKey = ""
