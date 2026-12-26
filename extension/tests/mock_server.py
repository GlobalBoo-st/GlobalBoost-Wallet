"""A stand-in for the BSTY Ordinals light-wallet API, for the extension's browser test.

The "abandon … about" wallet's first address holds 12.5 BSTY (confirmed) plus an inscription
output that must never be spent. Broadcasts are checked to be well-formed segwit transactions
whose inputs are known outputs, then recorded.
"""
import hashlib, json, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

A0 = sys.argv[2]
STATE = {
    "utxos": [
        {"txid": "11" * 32, "vout": 0, "value": 1_250_000_000, "address": A0, "confirmations": 6, "inscriptions": [], "runes": {}},
        {"txid": "22" * 32, "vout": 0, "value": 10_000, "address": A0, "confirmations": 6, "inscriptions": ["33" * 32 + "i0"], "runes": {}},
    ],
    "history": [{"txid": "11" * 32, "height": 600000, "confirmations": 6, "delta": 1_250_000_000, "time": 1766700000, "addresses": [A0]}],
    "broadcasts": [],
}
LOCK = threading.Lock()


def txid_of(raw: bytes) -> str:
    """txid of a segwit transaction: hash of the serialisation without marker, flag and witness."""
    o = 4
    assert raw[4:6] == b"\x00\x01", "expected a segwit transaction"
    def vi(o):
        f = raw[o]
        if f < 0xfd: return f, o + 1
        if f == 0xfd: return int.from_bytes(raw[o+1:o+3], "little"), o + 3
        return int.from_bytes(raw[o+1:o+5], "little"), o + 5
    o = 6
    start = o
    n, o = vi(o)
    ins = []
    for _ in range(n):
        ins.append((raw[o:o+32][::-1].hex(), int.from_bytes(raw[o+32:o+36], "little")))
        o += 36
        l, o = vi(o); o += l + 4
    n, o = vi(o)
    outs = []
    for _ in range(n):
        v = int.from_bytes(raw[o:o+8], "little"); o += 8; l, o = vi(o)
        outs.append((v, raw[o:o+l].hex())); o += l
    body_end = o
    for _ in ins:
        k, o = vi(o)
        for _ in range(k):
            l, o = vi(o); o += l
    assert len(raw) == o + 4, "bad length"
    stripped = raw[:4] + raw[start:body_end] + raw[-4:]
    return hashlib.sha256(hashlib.sha256(stripped).digest()).digest()[::-1].hex(), ins, outs


CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def script_of(addr: str) -> str:
    """Output script of a gb1q/gb1p address (enough to credit change back to the wallet)."""
    data = [CHARSET.index(c) for c in addr[addr.rfind("1") + 1:-6]]
    ver, prog, acc, bits = data[0], [], 0, 0
    for d in data[1:]:
        acc = (acc << 5) | d; bits += 5
        if bits >= 8: bits -= 8; prog.append((acc >> bits) & 0xff)
    op = 0x51 if ver == 1 else 0
    return bytes([op, len(prog)] + prog).hex()


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        if self.path == "/api/wallet/info":
            return self.send(200, {"tip": 600005, "historyFrom": 590000, "indexed": 600005, "ready": True, "fees": {"economy": 1, "normal": 2, "fast": 4}, "postage": 10000, "maxInscriptionBytes": 389000})
        if self.path == "/state":
            with LOCK: return self.send(200, STATE)
        self.send(404, {"error": "not found"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        addrs = set(body.get("addresses", []))
        with LOCK:
            if self.path == "/api/wallet/utxos":
                by_script = {script_of(a): a for a in addrs}
                for u in STATE["utxos"]:
                    if u.get("address") is None and u["script"] in by_script: u["address"] = by_script[u["script"]]
                return self.send(200, {"utxos": [u for u in STATE["utxos"] if u.get("address") in addrs]})
            if self.path == "/api/wallet/history":
                return self.send(200, {"txs": [t for t in STATE["history"] if set(t["addresses"]) & addrs], "historyFrom": 590000})
            if self.path == "/api/wallet/broadcast":
                try:
                    txid, ins, outs = txid_of(bytes.fromhex(body["hex"]))
                except Exception as e:
                    return self.send(422, {"error": f"rejected: {e}"})
                known = {(u["txid"], u["vout"]): u for u in STATE["utxos"]}
                for i in ins:
                    if i not in known: return self.send(422, {"error": "rejected: unknown input"})
                    if known[i]["inscriptions"]: return self.send(422, {"error": "rejected: spends an inscription"})
                STATE["broadcasts"].append({"txid": txid, "hex": body["hex"], "inputs": ins})
                STATE["utxos"] = [u for u in STATE["utxos"] if (u["txid"], u["vout"]) not in ins]
                for n, (v, sc) in enumerate(outs):  # every output; the wallet claims its own by address
                    STATE["utxos"].append({"txid": txid, "vout": n, "value": v, "script": sc, "address": None, "confirmations": 0, "inscriptions": [], "runes": {}})
                STATE["history"].insert(0, {"txid": txid, "height": None, "confirmations": 0, "delta": -1, "time": 0, "addresses": [A0]})
                return self.send(200, {"txid": txid})
        self.send(404, {"error": "not found"})


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
