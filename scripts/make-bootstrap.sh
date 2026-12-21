#!/usr/bin/env bash
# Sync a GlobalBoost mainnet node and package its blocks/ + chainstate/ as a
# bootstrap the wallet can ship, so new installs only sync the newer blocks.
#
#   scripts/make-bootstrap.sh <globalboostd> [out-dir]
#
# Env: GB_CHAIN_DIR  data directory to sync in (kept between runs by CI cache)
#      GB_SYNC_BUDGET_MIN  stop after this many minutes even if not synced (exit 3)
# Writes <out>/GlobalBoost-bootstrap.zip and <out>/bootstrap.json.
set -euo pipefail

bin="$1"; out="${2:-bootstrap-out}"
data="${GB_CHAIN_DIR:-$HOME/.gbchain}"
budget="${GB_SYNC_BUDGET_MIN:-300}"
mkdir -p "$data" "$out"
user=bootstrap; pass="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
port=8225

rpc() { # method [params-json]
  curl -s --max-time 60 -u "$user:$pass" -H 'content-type: text/plain' \
    --data-binary "{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"$1\",\"params\":${2:-[]}}" "http://127.0.0.1:$port/"
}

"$bin" -datadir="$data" -server=1 -rpcuser="$user" -rpcpassword="$pass" -rpcport=$port -rpcbind=127.0.0.1 -rpcallowip=127.0.0.1 \
  -disablewallet=1 -listen=0 -blocksonly=1 -dbcache=4000 -maxconnections=40 -printtoconsole=0 -txindex=0 -prune=0 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT

start=$(date +%s); synced=0; last=""
while kill -0 $pid 2>/dev/null; do
  sleep 60
  bc="$(rpc getblockchaininfo || true)"; net="$(rpc getnetworkinfo || true)"
  blocks=$(jq -r '.result.blocks // empty' <<<"$bc" 2>/dev/null || true)
  headers=$(jq -r '.result.headers // empty' <<<"$bc" 2>/dev/null || true)
  ibd=$(jq -r '.result.initialblockdownload | tostring' <<<"$bc" 2>/dev/null || true)
  prog=$(jq -r '.result.verificationprogress // empty' <<<"$bc" 2>/dev/null || true)
  peers=$(jq -r '.result.connections // empty' <<<"$net" 2>/dev/null || true)
  mins=$(( ($(date +%s) - start) / 60 ))
  line="[$mins min] blocks=${blocks:-?} headers=${headers:-?} progress=${prog:-?} peers=${peers:-?} ibd=${ibd:-?}"
  [ "$line" != "$last" ] && echo "$line"; last="$line"
  if [ -n "$blocks" ] && [ -n "$headers" ] && [ "$headers" -gt 100000 ] && [ "$blocks" = "$headers" ] && [ "$ibd" = "false" ] && [ "${peers:-0}" -gt 0 ]; then
    synced=1; break
  fi
  if [ "$mins" -ge "$budget" ]; then echo "::warning::not synced within $budget minutes; the CI cache keeps the progress for the next run"; break; fi
done

tip_hash=$(jq -r '.result.bestblockhash' <<<"$(rpc getblockchaininfo)")
tip_height=$(jq -r '.result.blocks' <<<"$(rpc getblockchaininfo)")
tip_time=$(jq -r '.result.time' <<<"$(rpc getblockheader "[\"$tip_hash\"]")")
echo "stopping the node at block $tip_height ($tip_hash)"
rpc stop >/dev/null || true
for _ in $(seq 1 180); do kill -0 $pid 2>/dev/null || break; sleep 1; done
trap - EXIT
[ "$synced" = 1 ] || exit 3

python3 - "$data" "$out" "$tip_height" "$tip_hash" "$tip_time" <<'PY'
import hashlib, json, os, sys, time, zipfile
data, out, height, bhash, btime = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], int(sys.argv[5])
name = "GlobalBoost-bootstrap.zip"
path = os.path.join(out, name)
n = 0
with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as z:
    for top in ("blocks", "chainstate"):
        for root, _, files in os.walk(os.path.join(data, top)):
            for f in sorted(files):
                if f in ("LOCK", ".lock"):
                    continue
                full = os.path.join(root, f)
                z.write(full, os.path.relpath(full, data).replace(os.sep, "/")); n += 1
size = os.path.getsize(path)
if size > 1_900_000_000:
    sys.exit(f"bootstrap is {size} bytes: too big for a release file")
h = hashlib.sha256()
with open(path, "rb") as f:
    for chunk in iter(lambda: f.read(1 << 20), b""):
        h.update(chunk)
m = {"chain": "main", "height": height, "hash": bhash, "time": btime,
     "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "file": name, "size": size, "sha256": h.hexdigest()}
json.dump(m, open(os.path.join(out, "bootstrap.json"), "w"), indent=2)
print(f"{n} files, {size/1e6:.0f} MB, block {height}, sha256 {m['sha256']}")
PY
