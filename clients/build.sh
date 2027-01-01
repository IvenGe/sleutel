#!/bin/sh
# Builds the Sleutel client for Linux and Windows (amd64 and arm64), for macOS (one universal program in Sleutel
# client.app), for Android (sleutel-client-android.apk, with SLEUTEL_APK=1 and an Android SDK) and sleutel-sign, the same bytes every time from the same commit, whatever the umask of who builds: no
# cgo, -trimpath, -buildvcs=false, fixed -ldflags, and archives with the commit's time (SOURCE_DATE_EPOCH), no owners
# and fixed modes (0755): a .tar.gz for Linux, a .zip with sleutel-client.exe for Windows, a .zip with Sleutel
# client.app for macOS. The version is SLEUTEL_VERSION when it is set (a release: the tag's x.y.z), else clients/VERSION,
# or the one in the code while that says none; a release is built only with the Go of desktop/.go-version and the
# rcodesign and build-tools named below, so that every build of its tag makes the same bytes. A release binary that holds the test hook (the build tag
# sleutel_testhooks) stops the build. With SLEUTEL_MANIFEST=1 it writes manifest.json of every file of the release
# (sleutel-sign manifest), which only the owner signs, with the release key on their own computer (clients/README.md).
#
#   clients/build.sh              into clients/dist
#   OUT=/tmp/x clients/build.sh   elsewhere
#   SLEUTEL_APK=1 ANDROID_HOME=<the Android SDK> clients/build.sh   the APK too
#   SLEUTEL_VERSION=0.5.0 SLEUTEL_APK=1 SLEUTEL_MANIFEST=1 clients/build.sh   a release, as clients/ci/client-release.yml builds it
set -eu
# The tools a release is built with, each named once, so that the owner's build of a tag and the workflow's make the
# same bytes (clients/README.md, Making a release): rcodesign signs the Mac bundle ad hoc, build-tools align the APK.
# The Go version is in desktop/.go-version, which the workflow's setup-go reads too.
RCODESIGN_VERSION=0.29.0
ANDROID_BUILD_TOOLS=36.1.0
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT:-$HERE/dist}
GO=${GO:-go}
command -v "$GO" >/dev/null 2>&1 || GO=/usr/local/go/bin/go
export CGO_ENABLED=0 GOTOOLCHAIN=${GOTOOLCHAIN:-local} GOFLAGS=-mod=readonly
# A release is built at the version of its tag, which clients/VERSION does not name yet: the owner writes it there once the
# release is published, so that servers link to it only then (clients/README.md, Making a release).
if [ -n "${SLEUTEL_VERSION+set}" ]; then
  # Digits and dots only (no space, no line break), then x.y.z with 1 to 6 digits each, as the clients read a version.
  case "$SLEUTEL_VERSION" in *[!0-9.]*|'') good=no ;; *) good=yes ;; esac
  if [ "$good" = no ] || ! printf '%s\n' "$SLEUTEL_VERSION" | grep -Eqx '[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}'; then
    echo "SLEUTEL_VERSION \"$SLEUTEL_VERSION\" is no version x.y.z (0.5.0, say)" >&2
    exit 1
  fi
  VERSION=$SLEUTEL_VERSION
  # A release is the same bytes on every computer only when it is built with the same tools: the Go version is in every
  # program it builds, and the rcodesign version makes the Mac bundle's signature. So a release stops before it builds
  # anything with another Go or without that rcodesign, and says which it needs.
  want=go$(tr -d '[:space:]' < "$HERE/desktop/.go-version")
  have=$("$GO" env GOVERSION 2>/dev/null || echo "no Go")
  if [ "$have" != "$want" ]; then
    echo "A release is built with $want (clients/desktop/.go-version), so that every build of its tag makes the same bytes; this Go is $have" >&2
    exit 1
  fi
  if ! rcodesign --version 2>/dev/null | grep -qwF "$RCODESIGN_VERSION"; then
    echo "A release's Mac bundle is signed ad hoc with rcodesign $RCODESIGN_VERSION, so that every build of its tag makes the same bytes: cargo install --locked --version $RCODESIGN_VERSION apple-codesign" >&2
    exit 1
  fi
else
  VERSION=$(head -n 1 "$HERE/VERSION" 2>/dev/null | tr -d '[:space:]')
  case "$VERSION" in
    ''|none) VERSION=$(sed -n 's/^var Version = "\([0-9.]*\)"$/\1/p' "$HERE/desktop/internal/app/app.go") ;;
  esac
fi
EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$HERE" log -1 --format=%ct 2>/dev/null || echo 0)}
# Android orders the versions of an app by its versionCode, major*10000 + minor*100 + patch (android/app/build.gradle.kts),
# and installs an APK over the app only when its code is higher: a minor or patch above 99 would give a newer version a
# lower or equal code, and a code above 2100000000 is none Android takes. Such an APK is refused before anything is built.
if [ "${SLEUTEL_APK:-}" = 1 ]; then
  major=${VERSION%%.*} rest=${VERSION#*.}
  minor=${rest%%.*} patch=${rest#*.}
  if [ "$minor" -gt 99 ] || [ "$patch" -gt 99 ] || [ "$major" -gt 209999 ]; then
    echo "The Android app of version $VERSION cannot be ordered by Android, whose versionCode is major*10000 + minor*100 + patch: a minor and a patch of at most 99 and a major of at most 209999 keep every newer version installable over the app" >&2
    exit 1
  fi
fi

# The lists the client is built with must be the shared ones.
for f in risk.json runs-anything.json redact.json terminals.json files-deny.json; do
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
# macOS (§6.4): Sleutel client.app/Contents/{Info.plist, MacOS/sleutel-client, Resources/}, the program universal (the
# arm64 and the amd64 builds joined by the repository's own tools/lipo) and Info.plist written by tools/plist, both run
# on the copy of the source. The bundle is signed ad hoc as a whole with rcodesign when it is on PATH (Info.plist bound
# into the signature, the bundle id as its identifier); without rcodesign it stays unsigned, and this says so: macOS
# then asks for Open Anyway (clients/README.md), and clients/ci/macos-tests.yml signs it with codesign. The zip holds the
# bundle at its top, its folders included, with the even second at or before the commit's (read as UTC), fixed modes
# and no extra fields (-X).
mac="$OUT/sleutel-client-macos"
rm -rf "$mac" "$OUT/sleutel-client-macos.zip"; mkdir -p "$mac"
app="$mac/Sleutel client.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
for arch in arm64 amd64; do
  (cd "$SRC" && GOOS=darwin GOARCH=$arch "$GO" build -trimpath -buildvcs=false -ldflags "$LDFLAGS" -o "$mac/sleutel-client-$arch" ./cmd/sleutel-client)
done
(cd "$SRC" && "$GO" run ./tools/lipo -create -o "$app/Contents/MacOS/sleutel-client" "$mac/sleutel-client-arm64" "$mac/sleutel-client-amd64")
(cd "$SRC" && "$GO" run ./tools/plist -version "$VERSION" -o "$app/Contents/Info.plist")
rm "$mac/sleutel-client-arm64" "$mac/sleutel-client-amd64"
GO="$GO" "$HERE/check-release.sh" "$app/Contents/MacOS/sleutel-client"
if command -v rcodesign >/dev/null 2>&1; then
  rcodesign sign "$app" >/dev/null
  echo "Sleutel client.app is signed ad hoc with rcodesign"
else
  echo "rcodesign is not on PATH, so Sleutel client.app is not signed: macOS asks for Open Anyway (clients/README.md)" >&2
fi
find "$app" -type d -exec chmod 0755 {} +
find "$app" -type f -exec chmod 0644 {} +
chmod 0755 "$app/Contents/MacOS/sleutel-client"
find "$app" -exec touch -d "@$((EPOCH - EPOCH % 2))" {} +
(cd "$mac" && find "Sleutel client.app" | LC_ALL=C sort | TZ=UTC zip -q -X -9 -@ "$OUT/sleutel-client-macos.zip")
rm -rf "$mac"
(cd "$HERE/sign" && "$GO" build -trimpath -buildvcs=false -ldflags "-w -buildid=" -o "$OUT/sleutel-sign" .)
# Android (§6.5, §6.6): the APK from clients/android through its Gradle wrapper, built anew (clean) so that two builds
# of one commit hold the same entries, then aligned and signed with apksigner: APK Signature Scheme v3, which every
# Android the app runs on (11 and later) reads, so apksigner leaves v1 and v2 out; no v4 file beside it. With the owner's release key when SLEUTEL_ANDROID_KEYSTORE names it (its alias in
# SLEUTEL_ANDROID_KEY_ALIAS, its password in the variable SLEUTEL_ANDROID_KS_PASS names, never on the command line):
# Android installs an update only when it is signed with the same key, so only that key makes a release. Without it, a
# key made for this build and thrown away at its end signs the APK: it proves that the APK signs and installs, and no
# later build can update it. check-release.sh verifies the signature and the APK's contents; the APK's sha256 is written
# next to it. The APK is made when SLEUTEL_APK=1 asks for it, with an Android SDK in ANDROID_HOME: it needs that SDK and
# a Gradle build, which the desktop builds do not.
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
apks=""
if [ "${SLEUTEL_APK:-}" = 1 ]; then
  if [ -z "$SDK" ] || [ ! -d "$SDK/build-tools" ]; then
    echo "SLEUTEL_APK=1 asks for the Android APK, but ANDROID_HOME names no Android SDK (clients/README.md, Android: building)" >&2
    exit 1
  fi
  # The build-tools named above align and sign the APK; a release needs them, another build takes the newest there is.
  BT=$SDK/build-tools/$ANDROID_BUILD_TOOLS
  if [ ! -x "$BT/zipalign" ]; then
    if [ -n "${SLEUTEL_VERSION+set}" ]; then
      echo "A release's APK is aligned and signed with the Android SDK's build-tools $ANDROID_BUILD_TOOLS: sdkmanager --install \"build-tools;$ANDROID_BUILD_TOOLS\"" >&2
      exit 1
    fi
    BT=$(ls -d "$SDK"/build-tools/* | LC_ALL=C sort -V | tail -n 1)
  fi
  # The app is the version of the desktop programs (app/build.gradle.kts reads SLEUTEL_VERSION first).
  (cd "$HERE/android" && SOURCE_DATE_EPOCH=$EPOCH SLEUTEL_VERSION=$VERSION ./gradlew --quiet --console=plain --max-workers="${GRADLE_WORKERS:-2}" clean :app:assembleRelease)
  apk="$OUT/sleutel-client-android.apk"
  # The key made for this build lives in this folder only, and goes with it however the build ends.
  work=$(mktemp -d "${TMPDIR:-/tmp}/sleutel-client-apk.XXXXXX")
  trap 'rm -rf "$SRC" "$work"' EXIT
  "$BT/zipalign" -f 4 "$HERE/android/app/build/outputs/apk/release/app-release-unsigned.apk" "$work/aligned.apk"
  if [ "${SLEUTEL_APK_UNSIGNED:-}" = 1 ]; then
    # The release workflow without the owner's key: the APK is left unsigned, under a name no phone mistakes for the
    # release, for the owner to sign with their release key on their own computer (clients/README.md, Making a release).
    # Android installs no unsigned APK, and updates an app only with the key that signed it, so no key is made here.
    apk="$OUT/sleutel-client-android-unsigned.apk"
    cp "$work/aligned.apk" "$apk"
    echo "sleutel-client-android-unsigned.apk is not signed: sign it with your release key before the release is published (clients/README.md, Making a release)" >&2
  elif [ -n "${SLEUTEL_ANDROID_KEYSTORE:-}" ]; then
    "$BT/apksigner" sign --ks "$SLEUTEL_ANDROID_KEYSTORE" --ks-key-alias "${SLEUTEL_ANDROID_KEY_ALIAS:?the alias of the release key}" \
      --ks-pass "env:${SLEUTEL_ANDROID_KS_PASS:?the name of the variable that holds the keystore password}" \
      --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out "$apk" "$work/aligned.apk"
    echo "sleutel-client-android.apk is signed with the release key in $SLEUTEL_ANDROID_KEYSTORE"
  else
    SLEUTEL_THROWAWAY_PASS=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
    export SLEUTEL_THROWAWAY_PASS
    keytool -genkeypair -keystore "$work/throwaway.p12" -storetype PKCS12 -alias build -keyalg EC -groupname secp256r1 \
      -sigalg SHA256withECDSA -validity 2 -dname "CN=Sleutel client key made for one build and thrown away" \
      -storepass:env SLEUTEL_THROWAWAY_PASS -keypass:env SLEUTEL_THROWAWAY_PASS >/dev/null 2>&1
    "$BT/apksigner" sign --ks "$work/throwaway.p12" --ks-key-alias build --ks-pass env:SLEUTEL_THROWAWAY_PASS --key-pass env:SLEUTEL_THROWAWAY_PASS \
      --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out "$apk" "$work/aligned.apk"
    unset SLEUTEL_THROWAWAY_PASS
    echo "sleutel-client-android.apk is signed with a key made for this build and thrown away: it installs, but no release can update it (clients/README.md, Android)" >&2
  fi
  rm -rf "$work"
  chmod 0644 "$apk"
  touch -d "@$EPOCH" "$apk"
  name=$(basename "$apk")
  GO="$GO" SLEUTEL_APK_UNSIGNED="${SLEUTEL_APK_UNSIGNED:-}" "$HERE/check-release.sh" "$apk"
  (cd "$OUT" && sha256sum "$name" > "$name.sha256")
  apks=$name
fi
files="sleutel-client-linux-amd64.tar.gz sleutel-client-linux-arm64.tar.gz sleutel-client-windows-amd64.zip sleutel-client-windows-arm64.zip sleutel-client-macos.zip $apks"
(cd "$OUT" && sha256sum $files)
# The manifest of the release (§6.6): its version, the day of the commit (so two builds of one tag write the same
# bytes), and the sha256 of each file. Its signature is the owner's alone: this build never writes manifest.json.sig.
if [ "${SLEUTEL_MANIFEST:-}" = 1 ]; then
  released=$(date -u -d "@$EPOCH" +%F)
  (cd "$OUT" && ./sleutel-sign manifest "$VERSION" "$released" manifest.json $files)
  echo "manifest.json lists $(printf '%s\n' $files | wc -l | tr -d ' ') files; sign it with sleutel-sign sign on your own computer (clients/README.md, Making a release)"
fi
echo "Built sleutel-client $VERSION in $OUT"
