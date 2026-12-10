#!/usr/bin/env bash
# Fetch the official GlobalBoost Core 25.x node (globalboostd) for Linux or macOS
# and stage it as a Tauri sidecar: vendor/daemon/globalboostd-<rust target triple>.
#
#   scripts/fetch-vendor.sh            # uses the host platform
#
# Linux: from the official x86_64 release tarball (SHA-256 pinned).
# macOS: from the official GlobalBoost-Core.dmg if it contains globalboostd for this
#        CPU; otherwise built from the v25.x source with Bitcoin Core's `depends`
#        system (statically linked, so it runs on Macs without Homebrew).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dae="$root/vendor/daemon"
lic="$root/vendor/licenses"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$dae" "$lic"

REL="https://github.com/GlobalBoost/GlobalBoost-Y/releases/download/v25.x"
LINUX_TGZ="globalboost-25.0.0-x86_64-pc-linux-gnu.tar.gz"
LINUX_SHA="60ba638934e15137f2aaffdf21da68ba546fb27864bf81ca14fe7b3f75d2e26c"
MAC_DMG="GlobalBoost-Core.dmg"
MAC_SHA="d63a9aea356811a28dcddede003cf9bee036d1998655ad7eec6ef1c035b153c6"
SRC_TAG="v25.x"

triple="$(rustc -vV | sed -n 's/^host: //p')"
out="$dae/globalboostd-$triple"

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
fetch() { # url file sha
  curl -fsSL --retry 3 -o "$2" "$1"
  local got; got="$(sha "$2")"
  [ "$got" = "$3" ] || { echo "SHA-256 mismatch for $(basename "$2"): $got" >&2; exit 1; }
  echo "$(basename "$2") verified ($got)"
}

case "$(uname -s)" in
  Linux)
    [ "$triple" = "x86_64-unknown-linux-gnu" ] || { echo "Only x86_64 Linux has an official globalboostd build (host is $triple)." >&2; exit 1; }
    fetch "$REL/$LINUX_TGZ" "$tmp/core.tgz" "$LINUX_SHA"
    tar -xzf "$tmp/core.tgz" -C "$tmp"
    install -m 0755 "$tmp/x86_64-pc-linux-gnu/globalboostd" "$out"
    ;;
  Darwin)
    arch="$(uname -m)"   # arm64 | x86_64
    fetch "$REL/$MAC_DMG" "$tmp/core.dmg" "$MAC_SHA"
    mnt="$tmp/mnt"; mkdir -p "$mnt"
    hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$tmp/core.dmg" >/dev/null
    found="$(find "$mnt" -type f -name 'globalboostd' 2>/dev/null | head -1 || true)"
    echo "DMG contents:"; find "$mnt" -maxdepth 4 -type f -perm -u+x | sed "s#$mnt#  #" | head -20
    if [ -n "$found" ] && lipo -archs "$found" | tr ' ' '\n' | grep -qx "$arch"; then
      install -m 0755 "$found" "$out"
      echo "globalboostd taken from the official DMG ($(lipo -archs "$found"))"
    fi
    hdiutil detach "$mnt" >/dev/null || true
    if [ ! -x "$out" ]; then
      echo "The official DMG has no $arch globalboostd; building it from source ($SRC_TAG)…"
      cache="${GB_DAEMON_CACHE:-$root/.cache/globalboostd-$SRC_TAG-$arch}"
      if [ -x "$cache" ]; then
        install -m 0755 "$cache" "$out"; echo "globalboostd restored from cache"
      else
        brew list automake >/dev/null 2>&1 || brew install automake libtool pkg-config
        git clone --depth 1 --branch "$SRC_TAG" https://github.com/GlobalBoost/GlobalBoost-Y.git "$tmp/src"
        cd "$tmp/src"
        # the repository was committed without executable bits: restore them on scripts
        git ls-files -z | while IFS= read -r -d '' f; do [ -f "$f" ] && [ "$(head -c2 "$f")" = '#!' ] && chmod +x "$f"; done
        chmod +x depends/config.guess depends/config.sub depends/gen_id 2>/dev/null || true
        # depends' macOS packaging helpers need setuptools
        python3 -m pip install --quiet --user --break-system-packages setuptools 2>/dev/null || python3 -m pip install --quiet --user setuptools
        # Boost's old download host is gone; fetch the same tarball from its archive
        # (depends still checks the SHA-256 from depends/packages/boost.mk)
        bv="$(sed -n 's/^\$(package)_version=//p' depends/packages/boost.mk | head -1)"   # e.g. 1.81.0
        bf="boost_${bv//./_}.tar.bz2"
        mkdir -p depends/sources
        curl -fsSL --retry 3 -o "depends/sources/$bf" "https://archives.boost.io/release/$bv/source/$bf" || echo "boost mirror unavailable; depends will try its own"
        # native depends build (no HOST: building for this Mac with the system clang)
        make -C depends -j"$(sysctl -n hw.ncpu)" NO_QT=1 NO_BDB=1 NO_UPNP=1 NO_NATPMP=1 NO_ZMQ=1 NO_USDT=1 >/dev/null
        site="$(ls -d depends/*-apple-darwin*/share/config.site | head -1)"
        ./autogen.sh >/dev/null
        CONFIG_SITE="$PWD/$site" ./configure --prefix=/ \
          --without-gui --disable-tests --disable-bench --disable-fuzz-binary --without-bdb \
          --disable-man --without-miniupnpc --without-natpmp >/dev/null
        make -j"$(sysctl -n hw.ncpu)" -C src globalboostd >/dev/null
        strip src/globalboostd || true
        mkdir -p "$(dirname "$cache")"; install -m 0755 src/globalboostd "$cache"
        install -m 0755 src/globalboostd "$out"
        cd "$root"
      fi
    fi
    echo "linked libraries:"; otool -L "$out" | sed 's/^/  /'
    ;;
  *) echo "Unsupported OS $(uname -s); on Windows use scripts/fetch-vendor.ps1" >&2; exit 1 ;;
esac

# GlobalBoost Core's licence travels with the node
curl -fsSL --retry 3 -o "$lic/COPYING.txt" "https://raw.githubusercontent.com/GlobalBoost/GlobalBoost-Y/$SRC_TAG/COPYING" \
  || printf 'GlobalBoost Core is released under the MIT licence.\nSee https://github.com/GlobalBoost/GlobalBoost-Y/blob/%s/COPYING\n' "$SRC_TAG" > "$lic/COPYING.txt"

echo "vendor/ ready:"; ls -la "$dae" "$lic"
