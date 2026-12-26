"""A stand-in for the BSTY Ordinals server (light-wallet API, /api/ord, /content), for the
extension's browser test.

Usage: mock_server.py <port> <main address> <vault address>

The "abandon … about" wallet starts with 12.5 BSTY at its main address, one inscription
(an image) left in the payment wallet, and two in the vault (text and a BRC-20 mint), plus
1,000 bst available at the vault. Broadcasts are checked like a node would: known inputs,
inscriptions tracked sat by sat (first in, first out) and never burned as fee, BIP125
replacements evict what they replace. GET /mine confirms everything.
"""
import hashlib, json, re, struct, sys, threading, zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

A0, V0 = sys.argv[2], sys.argv[3]
CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def script_of(addr: str) -> str:
    data = [CHARSET.index(c) for c in addr[addr.rfind("1") + 1:-6]]
    ver, prog, acc, bits = data[0], [], 0, 0
    for d in data[1:]:
        acc = (acc << 5) | d; bits += 5
        if bits >= 8: bits -= 8; prog.append((acc >> bits) & 0xff)
    return bytes([0x51 if ver == 1 else 0, len(prog)] + prog).hex()


def make_png(rows):
    """A small paletted-colour PNG from rows of RGB tuples (no imaging library needed)."""
    h, w = len(rows), len(rows[0])
    raw = b"".join(b"\x00" + b"".join(bytes(px) for px in r) for r in rows)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


NAVY, RED, SKY, PAPER = (13, 30, 69), (225, 5, 29), (124, 196, 255), (243, 246, 252)
PNG = make_png([[[NAVY, RED, SKY, PAPER][(x * 7 + y * 3 + (x ^ y)) % 4] if 1 <= x <= 6 and 1 <= y <= 6 else NAVY for x in range(8)] for y in range(8)])
INS = {  # id -> {number, type, body}
    "33" * 32 + "i0": {"number": 1337, "type": "image/png", "body": PNG},
    "44" * 32 + "i0": {"number": 2001, "type": "text/plain;charset=utf-8", "body": b"gm from the BSTY chain"},
    "55" * 32 + "i0": {"number": 2002, "type": "text/plain;charset=utf-8", "body": b'{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}'},
}
U = lambda txid, value, addr, ins=(), conf=6: {"txid": txid, "vout": 0, "value": value, "address": addr, "script": script_of(addr), "confirmations": conf, "inscriptions": list(ins), "runes": {}}
STATE = {
    "utxos": [U("11" * 32, 1_250_000_000, A0), U("22" * 32, 10_000, A0, ["33" * 32 + "i0"]), U("66" * 32, 10_000, V0, ["44" * 32 + "i0"]), U("77" * 32, 10_000, V0, ["55" * 32 + "i0"])],
    "history": [{"txid": "11" * 32, "height": 600000, "confirmations": 6, "delta": 1_250_000_000, "time": 1766700000, "addresses": [A0]}],
    "broadcasts": [],
    "spent": {},  # "txid:vout" -> (spender txid, utxo)
    "brc20": {script_of(V0): {"bst": {"available": 1000.0, "transferable": 0.0}}},
    "transferable": {},  # inscription id -> {tick, amount, holder script}
    "next_number": 3000,
}
LOCK = threading.Lock()


def parse_tx(raw: bytes):
    assert raw[4:6] == b"\x00\x01", "expected a segwit transaction"
    def vi(o):
        f = raw[o]
        if f < 0xfd: return f, o + 1
        if f == 0xfd: return int.from_bytes(raw[o+1:o+3], "little"), o + 3
        return int.from_bytes(raw[o+1:o+5], "little"), o + 5
    o = start = 6
    n, o = vi(o)
    ins = []
    for _ in range(n):
        ins.append((raw[o:o+32][::-1].hex(), int.from_bytes(raw[o+32:o+36], "little")))
        o += 36; l, o = vi(o); o += l + 4
    n, o = vi(o)
    outs = []
    for _ in range(n):
        v = int.from_bytes(raw[o:o+8], "little"); o += 8; l, o = vi(o)
        outs.append((v, raw[o:o+l].hex())); o += l
    body_end = o
    wits = []
    for _ in ins:
        k, o = vi(o); items = []
        for _ in range(k):
            l, o = vi(o); items.append(raw[o:o+l]); o += l
        wits.append(items)
    assert len(raw) == o + 4, "bad length"
    stripped = raw[:4] + raw[start:body_end] + raw[-4:]
    return hashlib.sha256(hashlib.sha256(stripped).digest()).digest()[::-1].hex(), ins, outs, wits


def envelope(script: bytes):
    """(content type, body) of an ord envelope in a reveal script, or None."""
    i = script.find(bytes.fromhex("0063036f7264"))
    if i < 0: return None
    o, pushes = i + 6, []
    while o < len(script) and script[o] != 0x68:
        op = script[o]; o += 1
        if op == 0: pushes.append(b""); continue
        if op < 0x4c: n = op
        elif op == 0x4c: n = script[o]; o += 1
        elif op == 0x4d: n = int.from_bytes(script[o:o+2], "little"); o += 2
        else: return None
        pushes.append(script[o:o+n]); o += n
    if len(pushes) < 3 or pushes[0] != b"\x01": return None
    body_at = pushes.index(b"", 2)
    return pushes[1].decode(), b"".join(pushes[body_at + 1:])


def evict(txid):
    """Undo an unconfirmed transaction (it was replaced): drop its outputs, restore its inputs."""
    if any(u["txid"] == txid and u["confirmations"] for u in STATE["utxos"]): raise ValueError("can't replace a confirmed transaction")
    for k, (spender, u) in list(STATE["spent"].items()):
        if spender == txid:
            STATE["utxos"].append(u); del STATE["spent"][k]
    STATE["utxos"] = [u for u in STATE["utxos"] if u["txid"] != txid]
    STATE["history"] = [t for t in STATE["history"] if t["txid"] != txid]


def broadcast(hexs):
    txid, ins, outs, wits = parse_tx(bytes.fromhex(hexs))
    known = {(u["txid"], u["vout"]): u for u in STATE["utxos"]}
    conflicts = set()
    for i in ins:
        if i not in known:
            s = STATE["spent"].get(f"{i[0]}:{i[1]}")
            if not s: raise ValueError("unknown input")
            conflicts.add(s[0])
    for c in conflicts: evict(c)
    known = {(u["txid"], u["vout"]): u for u in STATE["utxos"]}
    spent = [known[i] for i in ins]
    fee = sum(u["value"] for u in spent) - sum(v for v, _ in outs)
    if fee < 0: raise ValueError("outputs exceed inputs")
    # inscriptions follow their sats: input offsets to output ranges
    placed = [[] for _ in outs]
    at = 0
    def place(offset, ins_id):
        start = 0
        for n, (v, _) in enumerate(outs):
            if start <= offset < start + v: placed[n].append(ins_id); return outs[n][1]
            start += v
        raise ValueError(f"inscription {ins_id} would be lost to the fee")
    for n, u in enumerate(spent):
        for iid in u["inscriptions"]:
            dest = place(at, iid)
            t = STATE["transferable"].pop(iid, None)
            if t:  # a BRC-20 transfer inscription moving on: the holder's transferable goes down
                STATE["brc20"][t["holder"]][t["tick"]]["transferable"] -= t["amount"]
        at += u["value"]
    # a reveal: input 0 carries an ord envelope, the new inscription lands on output 0
    if wits and len(wits[0]) == 3:
        env = envelope(wits[0][1])
        if env:
            ct, body = env
            iid = f"{txid}i0"
            INS[iid] = {"number": STATE["next_number"], "type": ct, "body": body}
            STATE["next_number"] += 1
            placed[0].insert(0, iid)
            try:
                j = json.loads(body)
                if j.get("p") == "brc-20" and j.get("op") == "transfer":
                    bal = STATE["brc20"].get(outs[0][1], {}).get(j["tick"])
                    amt = float(j["amt"])
                    if bal and bal["available"] >= amt:
                        bal["available"] -= amt; bal["transferable"] += amt
                        STATE["transferable"][iid] = {"tick": j["tick"], "amount": amt, "holder": outs[0][1]}
            except Exception:
                pass
    for i, u in zip(ins, spent):
        STATE["spent"][f"{i[0]}:{i[1]}"] = (txid, u)
    STATE["utxos"] = [u for u in STATE["utxos"] if (u["txid"], u["vout"]) not in ins]
    for n, (v, sc) in enumerate(outs):
        STATE["utxos"].append({"txid": txid, "vout": n, "value": v, "script": sc, "address": None, "confirmations": 0, "inscriptions": placed[n], "runes": {}})
    STATE["history"].insert(0, {"txid": txid, "height": None, "confirmations": 0, "delta": -sum(v for v, _ in outs[:1]), "time": 0, "addresses": [A0]})
    STATE["broadcasts"].append({"txid": txid, "hex": hexs, "inputs": ins, "outputs": outs, "fee": fee, "replaced": sorted(conflicts)})
    return txid


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, obj, ctype="application/json"):
        b = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b)))
        self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        p = self.path.split("?")[0]
        with LOCK:
            if p == "/api/wallet/info":
                return self.send(200, {"tip": 600005, "historyFrom": 590000, "indexed": 600005, "ready": True, "fees": {"economy": 1, "normal": 2, "fast": 4}, "postage": 10000, "maxInscriptionBytes": 389000})
            if p == "/api/site":
                return self.send(200, {"labels": {"bst": "BSTY"}, "hidden": []})
            if p == "/state":
                return self.send(200, {k: v for k, v in STATE.items() if k != "spent"})
            if p == "/mine":
                for u in STATE["utxos"]: u["confirmations"] = max(u["confirmations"], 1)
                for t in STATE["history"]:
                    if not t["confirmations"]: t["confirmations"] = 1; t["height"] = 600006; t["time"] = 1766800000
                STATE["spent"] = {k: v for k, v in STATE["spent"].items() if False}
                return self.send(200, {"ok": True})
            m = re.match(r"^/api/ord/inscription/([0-9a-f]{64}i\d+)$", p)
            if m and m.group(1) in INS:
                i = INS[m.group(1)]
                return self.send(200, {"id": m.group(1), "number": i["number"], "content_type": i["type"], "content_length": len(i["body"]), "timestamp": 1766700000})
            m = re.match(r"^/content/([0-9a-f]{64}i\d+)$", p)
            if m and m.group(1) in INS:
                return self.send(200, INS[m.group(1)]["body"], INS[m.group(1)]["type"])
            m = re.match(r"^/api/ord/brc20/address/(\w+)$", p)
            if m:
                bals = STATE["brc20"].get(script_of(m.group(1)), {})
                return self.send(200, [{"tick": t, "owner": m.group(1), "available": str(b["available"]), "transferable": str(b["transferable"]), "total": str(b["available"] + b["transferable"]), "available_units": "0", "transferable_units": "0"} for t, b in bals.items()])
            m = re.match(r"^/api/ord/brc20/transferable/([0-9a-f]{64}i\d+)$", p)
            if m and m.group(1) in STATE["transferable"]:
                t = STATE["transferable"][m.group(1)]
                return self.send(200, {"tick": t["tick"], "amount": str(t["amount"])})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        addrs = set(body.get("addresses", []))
        with LOCK:
            if self.path == "/api/wallet/utxos":
                by_script = {script_of(a): a for a in addrs}
                out = []
                for u in STATE["utxos"]:
                    if u["script"] in by_script: out.append({**u, "address": by_script[u["script"]]})
                return self.send(200, {"utxos": out})
            if self.path == "/api/wallet/history":
                return self.send(200, {"txs": [t for t in STATE["history"] if set(t["addresses"]) & addrs], "historyFrom": 590000})
            if self.path == "/api/wallet/broadcast":
                try:
                    return self.send(200, {"txid": broadcast(body["hex"])})
                except Exception as e:
                    return self.send(422, {"error": f"rejected: {e}"})
        self.send(404, {"error": "not found"})


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
