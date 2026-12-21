#!/usr/bin/env bash
# tauri build on a macOS runner, retried: hdiutil (used to make the DMG) is often
# busy on GitHub's macOS machines. Extra arguments go to `tauri build`.
set -uo pipefail
for try in 1 2 3; do
  npx tauri build "$@" && exit 0
  echo "::warning::macOS bundle attempt $try failed; cleaning up and retrying"
  hdiutil info | awk '/^\/dev\/disk/ {print $1}' | xargs -n1 hdiutil detach -force 2>/dev/null
  rm -f target/release/bundle/macos/rw.*.dmg target/release/bundle/dmg/rw.*.dmg
  sleep $((try * 20))
done
exit 1
