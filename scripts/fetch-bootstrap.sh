#!/usr/bin/env bash
# Download the blockchain snapshot from the rolling "bootstrap" pre-release into
# vendor/bootstrap/ and check it against its bootstrap.json. Prints "yes" on the
# last line when a verified snapshot is ready, "no" when there is none yet.
set -euo pipefail
repo="${GITHUB_REPOSITORY:-GlobalBoo-st/GlobalBoost-Wallet}"
dir=vendor/bootstrap
rm -rf "$dir"; mkdir -p "$dir"
if ! gh release download bootstrap --repo "$repo" --dir "$dir" --pattern bootstrap.json --pattern GlobalBoost-bootstrap.zip 2>/dev/null; then
  echo "::notice::No blockchain bootstrap published yet; skipping the with-bootstrap builds"; rm -rf "$dir"; echo no; exit 0
fi
want=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['sha256'])" "$dir/bootstrap.json" 2>/dev/null || jq -r .sha256 "$dir/bootstrap.json")
if command -v sha256sum >/dev/null; then got=$(sha256sum "$dir/GlobalBoost-bootstrap.zip" | cut -d' ' -f1); else got=$(shasum -a 256 "$dir/GlobalBoost-bootstrap.zip" | cut -d' ' -f1); fi
if [ "$got" != "$want" ]; then echo "::error::bootstrap zip sha256 $got does not match bootstrap.json ($want)"; exit 1; fi
echo "verified blockchain bootstrap: $(cat "$dir/bootstrap.json" | tr -d '\n ')"
echo yes
