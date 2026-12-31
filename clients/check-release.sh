#!/bin/sh
# Says whether a client binary may be released: it must not hold the test hook (the build tag sleutel_testhooks), whose
# marker symbol is sleutel/client/internal/testhook.Marker, read with go tool nm. A binary whose symbols cannot be read
# is refused too, so a release keeps its symbols (build.sh links without -s), and so is a Windows program without its
# manifest. The Mac client's universal program (a fat Mach-O, which go tool nm does not read) is split into its slices
# with the repository's own tools/lipo, and each is checked; it must hold both, arm64 and x86_64. build.sh runs this on
# every binary.
#
#   clients/check-release.sh <binary>
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
GO=${GO:-go}
command -v "$GO" >/dev/null 2>&1 || GO=/usr/local/go/bin/go
bin=${1:?usage: check-release.sh <binary>}
# hooked says whether one program (not a universal one) holds the test hook; 2 when its symbols cannot be read.
hooked() {
  if ! syms=$("$GO" tool nm "$1" 2>/dev/null); then
    return 2
  fi
  printf '%s\n' "$syms" | grep -q 'sleutel/client/internal/testhook\.Marker'
}
# A universal Mach-O starts with FAT_MAGIC, 0xcafebabe, big-endian.
if [ "$(head -c 4 "$bin" | od -An -tx1 | tr -d ' \n')" = cafebabe ]; then
  parts=$(mktemp -d "${TMPDIR:-/tmp}/sleutel-client-slices.XXXXXX")
  trap 'rm -rf "$parts"' EXIT
  if ! (cd "$HERE/desktop" && "$GO" run ./tools/lipo -split "$parts" "$bin") >/dev/null 2>&1; then
    echo "$bin: its slices cannot be read, so it cannot be checked for the test hook" >&2
    exit 1
  fi
  for arch in arm64 x86_64; do
    if [ ! -f "$parts/$arch" ]; then
      echo "$bin has no $arch slice: the Mac client's program holds arm64 and x86_64 (build it with clients/build.sh)" >&2
      exit 1
    fi
  done
  for slice in "$parts"/*; do
    if hooked "$slice"; then
      echo "$bin holds the test hook in its $(basename "$slice") slice (sleutel/client/internal/testhook.Marker); a release never does" >&2
      exit 1
    elif [ $? -eq 2 ]; then
      echo "$bin: the symbols of its $(basename "$slice") slice cannot be read, so it cannot be checked for the test hook; a release keeps them" >&2
      exit 1
    fi
  done
  exit 0
fi
if hooked "$bin"; then
  echo "$bin holds the test hook (sleutel/client/internal/testhook.Marker); a release never does" >&2
  exit 1
elif [ $? -eq 2 ]; then
  echo "$bin: its symbols cannot be read, so it cannot be checked for the test hook; a release keeps them" >&2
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
