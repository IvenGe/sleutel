#!/bin/sh
# Says whether a client binary may be released: it must not hold the test hook (the build tag sleutel_testhooks), whose
# marker symbol is sleutel/client/internal/testhook.Marker, read with go tool nm. A binary whose symbols cannot be read
# is refused too, so a release keeps its symbols (build.sh links without -s), and so is a Windows program without its
# manifest. build.sh runs this on every binary.
#
#   clients/check-release.sh <binary>
set -eu
GO=${GO:-go}
command -v "$GO" >/dev/null 2>&1 || GO=/usr/local/go/bin/go
bin=${1:?usage: check-release.sh <binary>}
if ! syms=$("$GO" tool nm "$bin" 2>/dev/null); then
  echo "$bin: its symbols cannot be read, so it cannot be checked for the test hook; a release keeps them" >&2
  exit 1
fi
if printf '%s\n' "$syms" | grep -q 'sleutel/client/internal/testhook\.Marker'; then
  echo "$bin holds the test hook (sleutel/client/internal/testhook.Marker); a release never does" >&2
  exit 1
fi
# A Windows release carries its manifest (build.sh, tools/winres): without it Windows' guess at installers may ask for
# an administrator, and the program would be listed by its file name instead of Sleutel client.
case "$bin" in
  *.exe)
    if ! grep -qa 'requestedExecutionLevel level="asInvoker"' "$bin"; then
      echo "$bin has no manifest of its own (asInvoker, per-monitor-v2 DPI): build it with clients/build.sh" >&2
      exit 1
    fi
    ;;
esac
