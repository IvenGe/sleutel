#!/bin/sh
# Says whether a client binary may be released: it must not hold the test hook (the build tag sleutel_testhooks), whose
# marker symbol is sleutel/client/internal/testhook.Marker, read with go tool nm, nor the one place where Update can
# take a test's release key and release server instead of the compiled-in key, sleutel/client/internal/update.TestReleaseHook. A binary whose symbols cannot be read
# is refused too, so a release keeps its symbols (build.sh links without -s), and so is a Windows program without its
# manifest. The Mac client's universal program (a fat Mach-O, which go tool nm does not read) is split into its slices
# with the repository's own tools/lipo, and each is checked; it must hold both, arm64 and x86_64. The Android APK is
# checked for its signature, a debug build, the test hook, its permissions, its accessibility service and its lists
# (below). build.sh runs this on every binary.
#
#   clients/check-release.sh <binary>
#   SLEUTEL_APK_UNSIGNED=1 clients/check-release.sh <APK>   an APK left for the owner to sign: all but its signature
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
GO=${GO:-go}
command -v "$GO" >/dev/null 2>&1 || GO=/usr/local/go/bin/go
bin=${1:?usage: check-release.sh <binary>}
# The Android app (§6.5, §7.14): its v2 or v3 signature verifies, it is no debug build, it holds no class of the test hook
# (which lives in the debug source set only, package io.github.ivenge.sleutel.testhook), it asks for the design's
# permissions only and lets Android alone bind its accessibility service, and the lists it decides by are the shared
# files of clients/protocol, byte for byte.
case "$bin" in
  *.apk)
    SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
    BT=$(ls -d "$SDK"/build-tools/* 2>/dev/null | LC_ALL=C sort -V | tail -n 1)
    if [ -z "$BT" ] || [ ! -x "$BT/apksigner" ]; then
      echo "$bin: no apksigner (ANDROID_HOME), so its signature cannot be checked" >&2
      exit 1
    fi
    # An APK the release workflow left for the owner to sign (SLEUTEL_APK_UNSIGNED=1) is checked for all of the rest;
    # it is no release until the owner's signature is on it, and then this check runs on it again without the setting.
    if [ "${SLEUTEL_APK_UNSIGNED:-}" = 1 ]; then
      echo "$bin is not signed yet: its signature is the owner's to add, and this check runs again on the signed APK" >&2
    elif ! out=$("$BT/apksigner" verify --verbose "$bin" 2>&1) || ! printf '%s\n' "$out" | grep -Eq 'Verified using v[23] scheme \(APK Signature Scheme v[23]\): true'; then
      echo "$bin: its signature does not verify (apksigner verify): $out" >&2
      exit 1
    fi
    if "$BT/aapt2" dump badging "$bin" 2>/dev/null | grep -q "application-debuggable"; then
      echo "$bin is a debug build; a release never is" >&2
      exit 1
    fi
    if unzip -p "$bin" 'classes*.dex' | grep -aq 'Lio/github/ivenge/sleutel/testhook/'; then
      echo "$bin holds the test hook (io.github.ivenge.sleutel.testhook); a release never does" >&2
      exit 1
    fi
    # What it may ask of Android (§2.7, §6.5): the permissions the design names and no more (no SYSTEM_ALERT_WINDOW: the
    # frame is the accessibility service's own overlay), and its accessibility service bound by Android alone.
    want='android.permission.FOREGROUND_SERVICE
android.permission.FOREGROUND_SERVICE_SPECIAL_USE
android.permission.INTERNET
android.permission.POST_NOTIFICATIONS
android.permission.QUERY_ADVANCED_PROTECTION_MODE
android.permission.RECEIVE_BOOT_COMPLETED
android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
com.termux.permission.RUN_COMMAND'
    got=$("$BT/aapt2" dump permissions "$bin" | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | LC_ALL=C sort)
    if [ "$got" != "$want" ]; then
      echo "$bin asks for other permissions than the design names: $(printf '%s' "$got" | tr '\n' ' ')" >&2
      exit 1
    fi
    # Each service that answers android.accessibilityservice.AccessibilityService must carry BIND_ACCESSIBILITY_SERVICE,
    # which only Android holds; the attributes of a service come before its children in aapt2's tree.
    open=$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$bin" | awk '
      function flush() { if (acc && perm != "android.permission.BIND_ACCESSIBILITY_SERVICE") bad = bad (bad == "" ? "" : ", ") name; n += acc }
      /E: (service|receiver|activity|activity-alias|provider) / { if (in_) flush(); in_ = ($0 ~ /E: service /); own = 1; name = ""; perm = ""; acc = 0; next }
      in_ && own && /A: .*:name\(/ { name = $0; sub(/.*:name\([^)]*\)="/, "", name); sub(/".*/, "", name) }
      in_ && own && /A: .*:permission\(/ { perm = $0; sub(/.*:permission\([^)]*\)="/, "", perm); sub(/".*/, "", perm) }
      in_ && /E: / { own = 0 }
      in_ && /"android\.accessibilityservice\.AccessibilityService"/ { acc = 1 }
      END { if (in_) flush(); if (n == 0) print "none"; else printf "%s", bad }')
    if [ "$open" = none ]; then
      echo "$bin has no accessibility service" >&2
      exit 1
    fi
    if [ -n "$open" ]; then
      echo "$bin: its accessibility service $open is not bound by Android alone (BIND_ACCESSIBILITY_SERVICE)" >&2
      exit 1
    fi
    for f in risk.json runs-anything.json redact.json terminals.json files-deny.json; do
      if ! unzip -p "$bin" "$f" | cmp -s - "$HERE/protocol/$f"; then
        echo "$bin: its $f is not clients/protocol/$f" >&2
        exit 1
      fi
    done
    exit 0
    ;;
esac
# hooked says whether one program (not a universal one) holds the test hook; 2 when its symbols cannot be read.
# released says whether its Update can only check with the compiled-in release key: 1 when it holds the mark of the
# test's release key (update.TestReleaseHook).
hooked() {
  if ! syms=$("$GO" tool nm "$1" 2>/dev/null); then
    return 2
  fi
  printf '%s\n' "$syms" | grep -q 'sleutel/client/internal/testhook\.Marker'
}
released() {
  ! "$GO" tool nm "$1" 2>/dev/null | grep -q 'sleutel/client/internal/update\.TestReleaseHook'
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
    if ! released "$slice"; then
      echo "$bin lets Update take a test's release key in its $(basename "$slice") slice (sleutel/client/internal/update.TestReleaseHook); a release never does" >&2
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
if ! released "$bin"; then
  echo "$bin lets Update take a test's release key (sleutel/client/internal/update.TestReleaseHook); a release never does" >&2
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
