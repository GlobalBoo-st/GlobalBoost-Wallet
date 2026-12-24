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
# Fallback when the official downloads are unavailable: GlobalBoost Wallet 0.6.0, whose
# packages carry the same node (taken from the verified official release / source build).
MIRROR="https://github.com/GlobalBoo-st/GlobalBoost-Wallet/releases/download/v0.6.0"
MIRROR_DEB="GlobalBoost_0.6.0_amd64.deb";    MIRROR_DEB_SHA="e0daa848fa119624bb6586fb76a2cf21175c5941fa4b8510e77ed9c19b6e50c1"
MIRROR_DMG_ARM="GlobalBoost_0.6.0_aarch64.dmg"; MIRROR_DMG_ARM_SHA="3bc30cd01231b7975bb99a6ed5762f0db2ffc368d2b6827b98b5b4d8ba4a0218"
MIRROR_DMG_X64="GlobalBoost_0.6.0_x64.dmg";    MIRROR_DMG_X64_SHA="d517b4375d4af0ed22da735702e71c0694b70c623a4a491bb1344ad489cca8d8"
# SHA-256 of the official Linux globalboostd binary inside the tarball
LINUX_BIN_SHA="d75efe8f5831ea2377bf79ce17f4406b665bd19f0516cf1c95d8d557594d0f2d"

triple="$(rustc -vV | sed -n 's/^host: //p')"
out="$dae/globalboostd-$triple"

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
fetch() { # url file sha
  curl -fsSL --retry 3 -o "$2" "$1" || return 1
  local got; got="$(sha "$2")"
  [ "$got" = "$3" ] || { echo "SHA-256 mismatch for $(basename "$2"): $got" >&2; exit 1; }
  echo "$(basename "$2") verified ($got)"
}

case "$(uname -s)" in
  Linux)
    [ "$triple" = "x86_64-unknown-linux-gnu" ] || { echo "Only x86_64 Linux has an official globalboostd build (host is $triple)." >&2; exit 1; }
    if fetch "$REL/$LINUX_TGZ" "$tmp/core.tgz" "$LINUX_SHA"; then
      tar -xzf "$tmp/core.tgz" -C "$tmp"
      install -m 0755 "$tmp/x86_64-pc-linux-gnu/globalboostd" "$out"
    else
      echo "::warning::Official GlobalBoost Core download unavailable; using globalboostd from GlobalBoost Wallet 0.6.0"
      fetch "$MIRROR/$MIRROR_DEB" "$tmp/gb.deb" "$MIRROR_DEB_SHA"
      dpkg-deb -x "$tmp/gb.deb" "$tmp/deb"
      install -m 0755 "$tmp/deb/usr/bin/globalboostd" "$out"
    fi
    got="$(sha "$out")"
    [ "$got" = "$LINUX_BIN_SHA" ] && echo "globalboostd matches the official binary ($got)" || { echo "globalboostd SHA-256 $got is not the official binary" >&2; exit 1; }
    ;;
  Darwin)
    arch="$(uname -m)"   # arm64 | x86_64
    cache="${GB_DAEMON_CACHE:-$root/.cache/globalboostd-$SRC_TAG-$arch}"
    from_dmg() { # dmg-file: copy a globalboostd for this CPU out of it, if there is one
      local mnt="$tmp/mnt-$RANDOM"; mkdir -p "$mnt"
      hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$1" >/dev/null || return 1
      local found; found="$(find "$mnt" -type f -name 'globalboostd' 2>/dev/null | head -1 || true)"
      if [ -n "$found" ] && lipo -archs "$found" | tr ' ' '\n' | grep -qx "$arch"; then install -m 0755 "$found" "$out"; fi
      hdiutil detach "$mnt" >/dev/null || true
      [ -x "$out" ]
    }
    if [ -x "$cache" ]; then
      install -m 0755 "$cache" "$out"; echo "globalboostd restored from the CI cache"
    else
      if [ "$arch" = arm64 ]; then md="$MIRROR_DMG_ARM"; ms="$MIRROR_DMG_ARM_SHA"; else md="$MIRROR_DMG_X64"; ms="$MIRROR_DMG_X64_SHA"; fi
      if fetch "$MIRROR/$md" "$tmp/gb.dmg" "$ms" && from_dmg "$tmp/gb.dmg"; then
        echo "globalboostd taken from GlobalBoost Wallet 0.6.0 ($md)"
      elif fetch "$REL/$MAC_DMG" "$tmp/core.dmg" "$MAC_SHA" && from_dmg "$tmp/core.dmg"; then
        echo "globalboostd taken from the official DMG"
      fi
    fi
    if [ ! -x "$out" ]; then
      echo "No ready-made $arch globalboostd; building it from source ($SRC_TAG)…"
      if true; then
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
    [ -x "$cache" ] || { mkdir -p "$(dirname "$cache")"; install -m 0755 "$out" "$cache"; }
    echo "linked libraries:"; otool -L "$out" | sed 's/^/  /'
    ;;
  *) echo "Unsupported OS $(uname -s); on Windows use scripts/fetch-vendor.ps1" >&2; exit 1 ;;
esac

# bsty-ord (BSTY Ordinals) for the Inscribe page, from its GitHub release (SHA-256 pinned).
ORD_TAG="v0.3.1"
ORD_REL="https://github.com/globaltoshi/BSTY-Ordinals/releases/download/$ORD_TAG"
case "$triple" in
  x86_64-unknown-linux-gnu) ord_name=linux-x86_64; ord_sha="54f0b174825bac08d484cdf37ccc24e09600ed48d244d3ecdd8851b3033d9f94" ;;
  aarch64-apple-darwin)     ord_name=macos-arm64;  ord_sha="2755d27f2f66d1607e3991a7288784043a0740c7c43a75ef48dfcd3ea65943f8" ;;
  x86_64-apple-darwin)      ord_name=macos-x86_64; ord_sha="87a34de05b9fe630d1d164aeba755fb246c1b8c3a12f92ccefe8b1d1deef0997" ;;
  *) echo "No bsty-ord build for $triple" >&2; exit 1 ;;
esac
ord_dir="bsty-ordinals-$ORD_TAG-$ord_name"
fetch "$ORD_REL/$ord_dir.tar.gz" "$tmp/ord.tgz" "$ord_sha"
tar -xzf "$tmp/ord.tgz" -C "$tmp"
install -m 0755 "$tmp/$ord_dir/bsty-ord" "$dae/bsty-ord-$triple"
cp "$tmp/$ord_dir/LICENSE" "$lic/BSTY-ORDINALS-LICENSE.txt"
"$dae/bsty-ord-$triple" --version || echo "::warning::bsty-ord did not run on this runner"
echo "bsty-ord $ORD_TAG staged as bsty-ord-$triple"

# GlobalBoost Core's licence travels with the node
curl -fsSL --retry 3 -o "$lic/COPYING.txt" "https://raw.githubusercontent.com/GlobalBoost/GlobalBoost-Y/$SRC_TAG/COPYING" \
  || printf 'GlobalBoost Core is released under the MIT licence.\nSee https://github.com/GlobalBoost/GlobalBoost-Y/blob/%s/COPYING\n' "$SRC_TAG" > "$lic/COPYING.txt"

echo "vendor/ ready:"; ls -la "$dae" "$lic"
