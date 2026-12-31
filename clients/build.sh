#!/bin/sh
# Builds the Sleutel client for Linux and Windows (amd64 and arm64) and sleutel-sign, the same bytes every time from the
# same commit, whatever the umask of who builds: no cgo, -trimpath, -buildvcs=false, fixed -ldflags, and archives with
# the commit's time (SOURCE_DATE_EPOCH), no owners and fixed modes (0755): a .tar.gz for Linux, a .zip with
# sleutel-client.exe for Windows. The version is clients/VERSION, or the one in the code while that says none. A release binary that
# holds the test hook (the build tag sleutel_testhooks) stops the build.
#
#   clients/build.sh              into clients/dist
#   OUT=/tmp/x clients/build.sh   elsewhere
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT:-$HERE/dist}
GO=${GO:-go}
command -v "$GO" >/dev/null 2>&1 || GO=/usr/local/go/bin/go
export CGO_ENABLED=0 GOTOOLCHAIN=${GOTOOLCHAIN:-local} GOFLAGS=-mod=readonly
VERSION=$(head -n 1 "$HERE/VERSION" 2>/dev/null | tr -d '[:space:]')
case "$VERSION" in
  ''|none) VERSION=$(sed -n 's/^var Version = "\([0-9.]*\)"$/\1/p' "$HERE/desktop/internal/app/app.go") ;;
esac
EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$HERE" log -1 --format=%ct 2>/dev/null || echo 0)}

# The lists the client is built with must be the shared ones.
for f in risk.json runs-anything.json redact.json terminals.json; do
  if ! cmp -s "$HERE/protocol/$f" "$HERE/desktop/internal/protocol/$f"; then
    echo "clients/desktop/internal/protocol/$f differs from clients/protocol/$f: run (cd clients/desktop && go generate ./internal/protocol)" >&2
    exit 1
  fi
done

mkdir -p "$OUT"
LDFLAGS="-w -buildid= -X sleutel/client/internal/app.Version=$VERSION"
for arch in amd64 arm64; do
  dir="$OUT/sleutel-client-linux-$arch"
  rm -rf "$dir"; mkdir -p "$dir"
  (cd "$HERE/desktop" && GOOS=linux GOARCH=$arch "$GO" build -trimpath -buildvcs=false -ldflags "$LDFLAGS" -o "$dir/sleutel-client" ./cmd/sleutel-client)
  # The symbols stay in (no -s), so that this check can read them.
  GO="$GO" "$HERE/check-release.sh" "$dir/sleutel-client"
  # Go writes the program, and mkdir its folder, with 0777 less the umask; the archive holds the modes, so they are fixed.
  chmod 0755 "$dir/sleutel-client" "$dir"
  touch -d "@$EPOCH" "$dir/sleutel-client" "$dir"
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$EPOCH" -C "$OUT" -cf - "sleutel-client-linux-$arch" | gzip -n -9 > "$OUT/sleutel-client-linux-$arch.tar.gz"
  rm -rf "$dir"
done
# Windows: a program of the Windows desktop (-H windowsgui: no console window at sign-in) with its resources (the
# manifest, the version information Windows lists it by, the icon), written by the repository's own tools/winres into a
# copy of the source, so that the checkout stays as it is; -trimpath makes the copy's place leave no trace. Then the
# program alone in a zip, its time the commit's (read as UTC), without extra fields (-X) or folders (-D). A zip holds a
# time in whole two seconds and zip rounds an odd second up, which can be the next minute, hour or day: the program is
# given the even second at or before the commit's, so that its time is never later than the commit.
SRC=$(mktemp -d "${TMPDIR:-/tmp}/sleutel-client-src.XXXXXX")
trap 'rm -rf "$SRC"' EXIT
cp -R "$HERE/desktop/." "$SRC/"
for arch in amd64 arm64; do
  dir="$OUT/sleutel-client-windows-$arch"
  rm -rf "$dir" "$OUT/sleutel-client-windows-$arch.zip"; mkdir -p "$dir"
  (cd "$SRC" && "$GO" run ./tools/winres -arch "$arch" -version "$VERSION" -o "cmd/sleutel-client/rsrc_windows_$arch.syso")
  (cd "$SRC" && GOOS=windows GOARCH=$arch "$GO" build -trimpath -buildvcs=false -ldflags "$LDFLAGS -H windowsgui" -o "$dir/sleutel-client.exe" ./cmd/sleutel-client)
  GO="$GO" "$HERE/check-release.sh" "$dir/sleutel-client.exe"
  chmod 0755 "$dir/sleutel-client.exe"
  touch -d "@$((EPOCH - EPOCH % 2))" "$dir/sleutel-client.exe"
  (cd "$dir" && TZ=UTC zip -q -X -D -9 "$OUT/sleutel-client-windows-$arch.zip" sleutel-client.exe)
  rm -rf "$dir"
done
(cd "$HERE/sign" && "$GO" build -trimpath -buildvcs=false -ldflags "-w -buildid=" -o "$OUT/sleutel-sign" .)
(cd "$OUT" && sha256sum sleutel-client-linux-*.tar.gz sleutel-client-windows-*.zip)
echo "Built sleutel-client $VERSION in $OUT"
