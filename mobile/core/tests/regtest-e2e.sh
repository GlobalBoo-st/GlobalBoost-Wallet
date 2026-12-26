#!/usr/bin/env bash
# Light wallet end to end on a private GlobalBoost Core regtest chain:
#   globalboostd -regtest  +  bsty-ord server  +  BSTY Ordinals site (light-wallet API)
#   + gbwallet-cli (the Android wallet's core)
#
#   mobile/core/tests/regtest-e2e.sh <gbwallet-cli> <bsty-ord> <globalboostd> <BSTY-Ordinals checkout>
set -euo pipefail

CLI=$(realpath "$1"); ORD=$(realpath "$2"); GBD=$(realpath "$3"); BO=$(realpath "$4")
WORK=$(mktemp -d)
RPC_PORT=18325; ORD_PORT=18180; SITE_PORT=18190
USER=e2e; PASS=e2e-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
SERVER="http://127.0.0.1:$SITE_PORT"
W1="abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"

cleanup() {
  kill "${ORD_PID:-}" "${SITE_PID:-}" 2>/dev/null || true
  rpc stop >/dev/null 2>&1 || true
  sleep 2
  [ "${KEEP:-}" = 1 ] && echo "kept $WORK" || rm -rf "$WORK"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAIL: $*"; tail -30 "$WORK/site.log" 2>/dev/null || true; exit 1; }

rpc() {
  local method=$1; shift
  local params='[]'
  [ $# -gt 0 ] && params=$(printf '%s\n' "$@" | jq -sc '.')
  curl -s --user "$USER:$PASS" -H 'content-type: application/json' \
    --data "{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"$method\",\"params\":$params}" \
    "http://127.0.0.1:$RPC_PORT/${WALLET_PATH:-}" | jq -e -c '.result'
}
ord() { "$ORD" --regtest --data-dir "$WORK/ord" --bitcoin-rpc-url "http://127.0.0.1:$RPC_PORT" --bitcoin-rpc-username "$USER" --bitcoin-rpc-password "$PASS" "$@"; }
ordw() { ord wallet --server-url "http://127.0.0.1:$ORD_PORT" "$@"; }
w1() { GBW_WORDS="$W1" "$CLI" "$SERVER" regtest "$@"; }
w2() { GBW_WORDS="$W2" "$CLI" "$SERVER" regtest "$@"; }

wait_all() {
  local tip; tip=$(rpc getblockcount)
  for _ in $(seq 1 120); do
    local o s
    o=$(curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/blockcount" 2>/dev/null || echo 0)
    s=$(curl -fsS "$SERVER/api/wallet/info" 2>/dev/null | jq -r .indexed 2>/dev/null || echo 0)
    [ "$o" = "$((tip + 1))" ] && [ "$s" = "$tip" ] && return 0
    sleep 1
  done
  fail "indexers stuck (ord $o, wallet api $s, tip $tip)"
}
mine() { WALLET_PATH=wallet/miner rpc generatetoaddress "$1" "\"$MINER\"" >/dev/null; wait_all; }

step "start globalboostd -regtest, bsty-ord and the wallet API"
mkdir -p "$WORK/node" "$WORK/ord" "$WORK/site"
cat > "$WORK/node/globalboost.conf" <<EOF
regtest=1
server=1
txindex=1
fallbackfee=0.0001
[regtest]
rpcport=$RPC_PORT
rpcuser=$USER
rpcpassword=$PASS
rpcbind=127.0.0.1
rpcallowip=127.0.0.1
listen=0
EOF
"$GBD" -datadir="$WORK/node" -conf="$WORK/node/globalboost.conf" -daemon
for _ in $(seq 1 60); do rpc getblockcount >/dev/null 2>&1 && break; sleep 1; done
rpc createwallet '"miner"' >/dev/null
MINER=$(WALLET_PATH=wallet/miner rpc getnewaddress '""' '"bech32"' | jq -r .)
WALLET_PATH=wallet/miner rpc generatetoaddress 1 "\"$MINER\"" >/dev/null
ord --index-addresses --index-runes server --http-port "$ORD_PORT" > "$WORK/ord.log" 2>&1 & ORD_PID=$!
ORD_URL="http://127.0.0.1:$ORD_PORT" NODE_RPC_URL="http://127.0.0.1:$RPC_PORT" RPC_USER="$USER" RPC_PASSWORD="$PASS" \
  WALLET_API_START=1 WALLET_API_RATE=100000 SITE_PORT=$SITE_PORT DATA_DIR="$WORK/site" SYNC_SECONDS=5 python3 "$BO/site/server.py" > "$WORK/site.log" 2>&1 & SITE_PID=$!
wait_all

step "phone wallet addresses (BIP86, gbrt1p…)"
A1=$(w1 address); A1B=$(w1 address receive 1)
W2=$("$CLI" new-words); A2=$(w2 address)
V1=$(w1 address vault); V2=$(w2 address vault)
echo "W1 $A1 (vault $V1)"; echo "W2 $A2 (vault $V2)"
[[ "$A1" == gbrt1p* && "$A2" == gbrt1p* && "$V1" == gbrt1p* ]] || fail "not taproot regtest addresses"
[ "$V1" != "$A1" ] && [ "$V1" != "$A1B" ] || fail "the vault address must be separate from payment addresses"

step "fund W1 by mining to it"
WALLET_PATH=wallet/miner rpc generatetoaddress 3 "\"$A1\"" >/dev/null
mine 101
w1 sync | tee "$WORK/s1.json"
jq -e '.spendable > 0 and .usedReceive == 0' "$WORK/s1.json" >/dev/null || fail "W1 has no spendable balance"

step "W1 sends 1.5 BSTY to W2"
w1 send "$A2" 1.5 2 | tee "$WORK/send1.json"
w2 sync | jq -e '.pending == 150000000' >/dev/null || fail "W2 doesn't see the pending payment"
mine 1
w2 sync | tee "$WORK/s2.json"
jq -e '.spendable == 150000000 and .history >= 1' "$WORK/s2.json" >/dev/null || fail "W2 didn't receive 1.5 BSTY"
w1 sync | tee "$WORK/s1b.json"
jq -e '.usedChange == 0' "$WORK/s1b.json" >/dev/null || fail "W1 change address not seen as used"

step "an inscription arrives in W1 (made with bsty-ord, sent to W1)"
ordw create >/dev/null
OA=$(ordw receive | jq -r '.addresses[0]')
WALLET_PATH=wallet/miner rpc generatetoaddress 3 "\"$OA\"" >/dev/null
mine 101
echo "gm from the phone wallet test" > "$WORK/gm.txt"
ID=$(ordw inscribe --fee-rate 2 --file "$WORK/gm.txt" --destination "$A1B" | jq -r '.inscriptions[0].id')
mine 1
w1 sync | tee "$WORK/s1c.json"
jq -e --arg id "$ID" '(.inscriptions | index($id)) != null and .inAssets >= 10000 and .strayAssets == 1 and (.vaultInscriptions | index($id)) == null' "$WORK/s1c.json" >/dev/null \
  || fail "W1 doesn't see inscription $ID as outside the vault"

step "W1 moves the inscription into its vault (fees from the payment wallet)"
w1 move-to-vault 2 | tee "$WORK/move.json"
mine 1
w1 sync | tee "$WORK/s1v.json"
jq -e --arg id "$ID" '(.vaultInscriptions | index($id)) != null and .strayAssets == 0' "$WORK/s1v.json" >/dev/null || fail "the inscription didn't land in the vault"
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/inscription/$ID" | jq -e --arg a "$V1" '.address == $a' >/dev/null \
  || fail "the indexer doesn't show the inscription at the vault address"

step "W1 sends everything spendable: the vault and its inscription must stay"
w1 send "$A2" max 2 | tee "$WORK/sendmax.json"
mine 1
w1 sync | tee "$WORK/s1d.json"
jq -e --arg id "$ID" '(.vaultInscriptions | index($id)) != null and .spendable == 0' "$WORK/s1d.json" >/dev/null \
  || fail "sending max spent the inscription (or left BSTY behind)"

step "W1 transfers the inscription from its vault to W2's vault (fees paid by W1, so fund it a little)"
w2 send "$A1" 0.5 2 >/dev/null
mine 1
w1 send-inscription "$ID" "$V2" 2 | tee "$WORK/sendins.json"
mine 1
w2 sync | tee "$WORK/s2b.json"
jq -e --arg id "$ID" '(.vaultInscriptions | index($id)) != null' "$WORK/s2b.json" >/dev/null || fail "W2 didn't receive the inscription in its vault"
w1 sync | jq -e --arg id "$ID" '(.inscriptions | index($id)) == null' >/dev/null || fail "W1 still holds the inscription"
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/inscription/$ID" | jq -e --arg a "$V2" '.address == $a' >/dev/null \
  || fail "the indexer doesn't show the inscription at W2's vault"

step "W2 inscribes from the phone wallet core (commit + reveal signed on the device)"
printf '{"p":"brc-20","op":"deploy","tick":"phon","max":"21000","lim":"1000"}' > "$WORK/deploy.txt"
w2 inscribe "$WORK/deploy.txt" "text/plain;charset=utf-8" 2 0 | tee "$WORK/ins.json"
PID=$(jq -r .id "$WORK/ins.json"); PDEST=$(jq -r .destination "$WORK/ins.json")
mine 1
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/inscription/$PID" | tee "$WORK/pins.json" | jq -c '{id, number, content_type, address}'
[ "$PDEST" = "$V2" ] || fail "new inscriptions must go to the vault ($PDEST)"
jq -e --arg a "$PDEST" '.address == $a' "$WORK/pins.json" >/dev/null || fail "the phone's inscription isn't at its destination"
curl -fsS "http://127.0.0.1:$ORD_PORT/content/$PID" | grep -q '"tick":"phon"' || fail "inscription content doesn't match"
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/brc20/ticker/phon" | jq -e '.tick == "phon"' >/dev/null || fail "BRC-20 deploy from the phone not indexed"
w2 sync | jq -e --arg id "$PID" '(.vaultInscriptions | index($id)) != null' >/dev/null || fail "W2 doesn't see its own new inscription in the vault"
echo "an image too (1,200 bytes, three body pushes)"
head -c 1200 /dev/urandom > "$WORK/img.bin"; printf '\x89PNG' | dd of="$WORK/img.bin" conv=notrunc 2>/dev/null
w2 inscribe "$WORK/img.bin" image/png 2 1 | tee "$WORK/ins2.json"
mine 1
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$ORD_PORT/inscription/$(jq -r .id "$WORK/ins2.json")" | jq -e '.content_length == 1200 and .content_type == "image/png"' >/dev/null \
  || fail "the image inscription isn't indexed correctly"
IMG=$(jq -r .id "$WORK/ins2.json")

step "W2 sends two inscriptions to W1's vault in one transaction"
w2 send-inscriptions "$V1" 2 "$PID" "$IMG" | tee "$WORK/batch.json"
mine 1
w1 sync | tee "$WORK/s1e.json"
jq -e --arg a "$PID" --arg b "$IMG" '(.vaultInscriptions | index($a)) != null and (.vaultInscriptions | index($b)) != null' "$WORK/s1e.json" >/dev/null \
  || fail "the batch transfer didn't deliver both inscriptions"
[ "$(curl -fsS "$SERVER/api/wallet/tx/$(jq -r .txid "$WORK/batch.json")" | jq -r .confirmations)" -ge 1 ] || fail "batch transaction not confirmed"

step "BSTY sent to W1's vault by mistake is moved back to the payment wallet"
w2 send "$V1" 0.3 2 >/dev/null
mine 1
w1 sync | tee "$WORK/s1f.json"
jq -e '.inVault == 30000000' "$WORK/s1f.json" >/dev/null || fail "plain BSTY in the vault not reported"
before=$(jq -r .spendable "$WORK/s1f.json")
w1 vault-sweep 2 | tee "$WORK/sweep.json"
mine 1
w1 sync | tee "$WORK/s1g.json"
jq -e --argjson b "$before" '.inVault == 0 and .spendable > $b and (.vaultInscriptions | length) == 2' "$WORK/s1g.json" >/dev/null \
  || fail "vault sweep didn't move only the plain BSTY"

if [ -n "${EXT_DRIVER:-}" ]; then
  # The browser extension's wallet code (extension/lib, run in Node) on the same chain and words.
  x1() { GBW_WORDS="$W1" node "$EXT_DRIVER" "$SERVER" "$@"; }
  step "extension: same addresses as the phone wallet for the same words"
  x1 addresses | tee "$WORK/xa.json"
  jq -e --arg a "$A1" --arg b "$A1B" --arg v "$V1" '.receive0 == $a and .receive1 == $b and .vault0 == $v' "$WORK/xa.json" >/dev/null \
    || fail "extension addresses differ from the phone wallet's"
  step "extension: same balance as the phone wallet"
  x1 sync | tee "$WORK/xs.json"
  w1 sync > "$WORK/s1h.json"
  jq -e --slurpfile p "$WORK/s1h.json" '.spendable == $p[0].spendable and .usedChange == $p[0].usedChange and (.vaultInscriptions | length) == 2' "$WORK/xs.json" >/dev/null \
    || fail "extension balance differs from the phone wallet's"
  step "extension: sends 0.7 BSTY to W2"
  b2=$(w2 sync | jq -r .spendable)
  x1 send "$A2" 0.7 2 | tee "$WORK/xsend.json"
  mine 1
  w2 sync | jq -e --argjson b "$b2" '.spendable == $b + 70000000' >/dev/null || fail "W2 didn't receive the extension's 0.7 BSTY"
  step "extension: inscribes text (commit, then a script-path reveal) into the vault"
  x1 inscribe "hello from the GlobalBoost browser extension" 2 | tee "$WORK/xins.json"
  XID=$(jq -r .id "$WORK/xins.json")
  jq -e --arg v "$V1" '.destination == $v' "$WORK/xins.json" >/dev/null || fail "the extension's inscription isn't headed for the vault"
  mine 1
  w1 sync | tee "$WORK/s1x.json"
  jq -e --arg id "$XID" '(.vaultInscriptions | length) == 3 and (.vaultInscriptions | index($id)) != null' "$WORK/s1x.json" >/dev/null \
    || fail "the phone wallet doesn't see the extension's inscription in the vault"
  step "extension: speeds up a payment (BIP125 replacement at 5 sat/vB)"
  b2=$(w2 sync | jq -r .spendable)
  x1 speedup "$A2" 0.02 | tee "$WORK/xrbf.json"
  jq -e '.fee > .oldFee' "$WORK/xrbf.json" >/dev/null || fail "the replacement didn't raise the fee"
  mine 1
  w2 sync | jq -e --argjson b "$b2" '.spendable == $b + 2000000' >/dev/null || fail "W2 didn't receive the sped-up 0.02 BSTY exactly once"
  step "extension: signs a PSBT and broadcasts it"
  b2=$(w2 sync | jq -r .spendable)
  x1 psbt "$A2" 0.01 | tee "$WORK/xpsbt.json"
  mine 1
  w2 sync | jq -e --argjson b "$b2" '.spendable == $b + 1000000' >/dev/null || fail "W2 didn't receive the PSBT's 0.01 BSTY"
  step "extension: sends everything; the vault and all three inscriptions stay"
  x1 send "$A2" max 2 | tee "$WORK/xmax.json"
  mine 1
  w1 sync | tee "$WORK/s1i.json"
  jq -e '.spendable == 0 and (.vaultInscriptions | length) == 3' "$WORK/s1i.json" >/dev/null || fail "the extension's send max touched the vault"
  x1 sync | jq -e '.spendable == 0 and .pending == 0' >/dev/null || fail "extension still shows BSTY after sending everything"
  EXT_PASS=", browser extension"
fi

printf '\nPASS: light wallet end to end (receive, send, inscription vault, send max keeps inscriptions, transfers, batch transfer, vault sweep, inscribing%s)\n' "${EXT_PASS:-}"
