"""Loads the real extension in Chromium and drives it end to end against a stand-in server:
restore, balance, receive, send, speed up, move to vault, inscribe, send an inscription,
BRC-20 transfer, accounts, message signing, contacts, coins, lock, and a website using
window.globalboost (connect, public key, balance, inscriptions, a payment approved and one
rejected, message signing, PSBT signing and broadcast, sending an inscription, disconnect).

Run: python3 extension/tests/ui_test.py [screenshot dir]
"""
import json, os, shutil, struct, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.dirname(HERE)
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
ABANDON = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
A0 = "gb1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqjyrlsq"
V0 = "gb1pkq6ayylfpe5hn05550ry25pkakuf72x9qkjc2sl06dfcet8sg25qpelwe8"
ACCT2 = "gb1peavy6car78ysn6yq6f0e8h0t3thc4she8t8efaylwqfju078rr5qxxccmy"
TO = ACCT2  # outside account 1 (the first account's change address would count as its own)
API, SITE = 8770, 8771

work = tempfile.mkdtemp()
ext = os.path.join(work, "ext")
shutil.copytree(EXT, ext, ignore=shutil.ignore_patterns("tests", "release-notes"))
m = json.load(open(os.path.join(ext, "manifest.json")))
m["host_permissions"].append("http://127.0.0.1/*")  # reach the stand-in server
json.dump(m, open(os.path.join(ext, "manifest.json"), "w"))
procs = [
    subprocess.Popen([sys.executable, os.path.join(HERE, "mock_server.py"), str(API), A0, V0], stdout=subprocess.DEVNULL),
    subprocess.Popen([sys.executable, "-m", "http.server", str(SITE), "-d", HERE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
]
time.sleep(1.2)
get = lambda path: json.load(urllib.request.urlopen(f"http://127.0.0.1:{API}{path}"))
state = lambda: get("/state")
mine = lambda: get("/mine")
errors = []
CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def script_of(addr):
    """Output script (hex) of a gb1 address, as the stand-in server works it out."""
    data = [CHARSET.index(c) for c in addr[addr.rfind("1") + 1:-6]]
    ver, prog, acc, bits = data[0], [], 0, 0
    for d in data[1:]:
        acc = (acc << 5) | d; bits += 5
        if bits >= 8: bits -= 8; prog.append((acc >> bits) & 0xff)
    return bytes([0x51 if ver == 1 else 0, len(prog)] + prog).hex()


def until(page, js, timeout=25):
    """Poll a JS expression (the extension's CSP blocks Playwright's wait_for_function)."""
    end = time.time() + timeout
    while time.time() < end:
        try:
            if page.evaluate(js): return
        except Exception:
            pass
        time.sleep(0.15)
    raise AssertionError("timed out waiting for: " + js)


def shot(page, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(SHOTS, name + ".png"))


def step(name):
    print("step:", name, flush=True)


def varint(n):
    return bytes([n]) if n < 0xfd else b"\xfd" + struct.pack("<H", n)


def psbt_for(utxo, to_script_hex, amount=100_000, fee=500, sighash=None):
    """A one-input PSBT spending one of the wallet's coins: `amount` to the recipient, the
    rest back to the coin's own address (witness UTXO included)."""
    spk = bytes.fromhex(utxo["script"])
    out_spk = bytes.fromhex(to_script_hex)
    outs = struct.pack("<Q", amount) + varint(len(out_spk)) + out_spk + struct.pack("<Q", utxo["value"] - amount - fee) + varint(len(spk)) + spk
    tx = (struct.pack("<I", 2) + b"\x01" + bytes.fromhex(utxo["txid"])[::-1] + struct.pack("<I", utxo["vout"]) + b"\x00" + struct.pack("<I", 0xfffffffd)
          + b"\x02" + outs + struct.pack("<I", 0))
    kv = lambda k, v: varint(len(k)) + k + varint(len(v)) + v
    extra = kv(b"\x03", struct.pack("<I", sighash)) if sighash is not None else b""
    return (b"psbt\xff" + kv(b"\x00", tx) + b"\x00" + kv(b"\x01", struct.pack("<Q", utxo["value"]) + varint(len(spk)) + spk) + extra + b"\x00" + b"\x00" + b"\x00").hex()


try:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(os.path.join(work, "profile"), headless=True, channel="chromium",
                                                   args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"],
                                                   viewport={"width": 360, "height": 600}, device_scale_factor=2)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        ext_id = sw.url.split("/")[2]
        popup_url = f"chrome-extension://{ext_id}/popup.html"
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errors.append(f"popup: {e}"))
        ctx.on("page", lambda pp: pp.on("pageerror", lambda e: errors.append(f"window: {e}")))
        pg.goto(popup_url)
        pg.evaluate(f"chrome.storage.local.set({{ server: 'http://127.0.0.1:{API}' }})")
        pg.reload(); pg.wait_for_selector("#w-new"); shot(pg, "01-welcome")

        step("restore")
        pg.click("#w-restore"); pg.fill("#r-words", ABANDON.replace("about", "abandon")); pg.click("#r-go")
        until(pg, "document.querySelector('#r-err').textContent.includes('valid recovery phrase')")
        pg.fill("#r-words", "  " + ABANDON.upper() + " "); pg.click("#r-go"); pg.wait_for_selector("#p1")
        pg.fill("#p1", "short"); pg.fill("#p2", "short"); pg.click("#p-ok"); assert "8 characters" in pg.inner_text("#p-err")
        pg.fill("#p1", "correct horse"); pg.fill("#p2", "correct horse"); pg.click("#p-ok")
        until(pg, "document.querySelector('.balance .amount') && document.querySelector('.balance .amount').textContent.startsWith('12.5')")
        assert "inscriptions" in pg.inner_text(".balance")
        assert "isn\u2019t in your vault" in pg.inner_text("#app")  # the stray image inscription
        assert "Account 1" in pg.inner_text("#h-acct")
        shot(pg, "02-wallet")

        step("receive")
        pg.click("[data-go=receive]"); until(pg, f"document.querySelector('#r-addr').getAttribute('aria-label') === '{A0}'")
        shot(pg, "03-receive")
        pg.click("[data-rk=vault]"); until(pg, f"document.querySelector('#r-addr').getAttribute('aria-label') === '{V0}'")
        pg.click("[data-rk=bsty]"); until(pg, f"document.querySelector('#r-addr').getAttribute('aria-label') === '{A0}'")
        pg.click("#r-new"); until(pg, f"(document.querySelector('#r-addr').getAttribute('aria-label') || '').startsWith('gb1p') && document.querySelector('#r-addr').getAttribute('aria-label') !== '{A0}'")

        step("send")
        pg.click("#r-back"); pg.click("[data-go=send]"); pg.click("#s-review"); assert "Enter an amount" in pg.inner_text("#s-amt-err")
        pg.fill("#s-amt", "1"); pg.fill("#s-to", "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr"); pg.click("#s-review")
        until(pg, "document.querySelector('#s-to-err').textContent.includes('Bitcoin address')")
        pg.fill("#s-to", TO); pg.fill("#s-amt", "99"); pg.click("#s-review")
        until(pg, "document.querySelector('#s-amt-err').textContent.includes('Not enough')")
        pg.fill("#s-amt", "1.25"); pg.click("[data-fee=economy]"); shot(pg, "04-send"); pg.click("#s-review")
        pg.wait_for_selector("#c-send"); assert "1.25" in pg.inner_text(".sheet h2"); shot(pg, "05-confirm")
        pg.click("#c-send"); pg.wait_for_selector(".done .tick")
        b = state()["broadcasts"]
        assert len(b) == 1 and ["22" * 32, 0] not in [list(i) for i in b[0]["inputs"]], b
        first = b[0]
        step("save contact")
        pg.click("#d-save"); pg.fill("#ct-name", "Satoshi"); pg.click("#ct-ok"); until(pg, "!document.querySelector('#d-save')")

        step("speed up")
        pg.click("#d-home"); until(pg, f"!!document.querySelector('[data-tx=\"{first['txid']}\"]')")
        pg.click(f"[data-tx='{first['txid']}']"); pg.wait_for_selector("#tx-speed"); shot(pg, "06-tx")
        pg.click("#tx-speed"); pg.fill("#rp-rate", "6"); until(pg, "document.querySelector('#rp-sum').textContent.includes('Fee goes')")
        shot(pg, "07-speedup")
        pg.click("#rp-ok"); until(pg, "!document.querySelector('.scrim')")
        b = state()["broadcasts"]
        assert len(b) == 2 and b[1]["replaced"] == [first["txid"]] and b[1]["fee"] > first["fee"], b[1]
        assert b[1]["outputs"][0] == first["outputs"][0]  # same payment
        mine()

        step("move to vault")
        pg.click("#h-ref"); until(pg, "!!document.querySelector('[data-vault=in]')")
        pg.click("[data-vault=in]"); pg.wait_for_selector("#vf-ok:not([disabled])"); shot(pg, "08-vault")
        pg.click("#vf-ok"); until(pg, "!document.querySelector('.scrim')")
        st = state()
        assert any(u["script"] == script_of(V0) and "33" * 32 + "i0" in u["inscriptions"] for u in st["utxos"]), "image should be in the vault"
        mine()

        step("inscriptions gallery")
        pg.click("[data-tab=ins]"); until(pg, "document.querySelectorAll('.icard').length === 3")
        until(pg, "document.querySelector('#app').textContent.includes('3 inscriptions, all in your vault')")
        until(pg, "document.querySelectorAll('.icard img').length === 1 && document.querySelector('.icard pre')")
        shot(pg, "09-gallery")
        pg.click(f"[data-ins='{'44' * 32}i0']"); pg.wait_for_selector("#is-send"); assert "gm from the BSTY chain" in pg.inner_text(".sheet"); shot(pg, "10-inscription")
        pg.click("#is-send"); pg.wait_for_selector("#si-to")
        pg.click("#si-to-book"); pg.wait_for_selector("[data-c]"); pg.click("[data-c]")  # pick Satoshi from contacts
        assert pg.input_value("#si-to") == TO
        pg.click("#si-review"); pg.wait_for_selector("#ci-send"); assert "Satoshi" in pg.inner_text(".sheet")
        pg.click("#ci-send"); pg.wait_for_selector(".done .tick")
        st = state()
        assert any(u["script"] == script_of(TO) and "44" * 32 + "i0" in u["inscriptions"] for u in st["utxos"]), "inscription should be at TO"
        assert all(u["value"] == 10_000 for u in st["utxos"] if "44" * 32 + "i0" in u["inscriptions"])
        mine()

        step("inscribe")
        pg.click("#d-home"); pg.click("#i-new"); pg.fill("#n-text", "hello from the GlobalBoost browser extension"); shot(pg, "11-inscribe")
        pg.click("#n-review"); pg.wait_for_selector("#cn-go"); assert "Inscribe for" in pg.inner_text(".sheet h2"); shot(pg, "12-inscribe-cost")
        pg.click("#cn-go"); pg.wait_for_selector(".done .tick", timeout=30000)
        st = state(); new = [i for i in st["broadcasts"] if any(True for _ in [0])][-1]
        new_id = new["txid"] + "i0"
        assert any(u["script"] == script_of(V0) and new_id in u["inscriptions"] for u in st["utxos"]), "new inscription should be in the vault"
        mine()
        pg.click("#d-home"); until(pg, "document.querySelectorAll('.icard').length === 3")

        step("BRC-20 transfer")
        pg.click("[data-tab=tokens]"); until(pg, "!!document.querySelector('[data-tick=bst]')", 30)
        assert "BSTY" in pg.inner_text("[data-tick=bst]") and "1,000" in pg.inner_text("[data-tick=bst]")
        shot(pg, "13-tokens")
        pg.click("[data-tick=bst]"); pg.click("#tk-tr"); pg.fill("#tr-amt", "250"); pg.click("#tr-review")
        pg.wait_for_selector("#ctr-go"); pg.click("#ctr-go"); pg.wait_for_selector(".done .tick", timeout=30000)
        st = state()
        assert st["brc20"][script_of(V0)]["bst"] == {"available": 750.0, "transferable": 250.0}, st["brc20"]
        mine()
        pg.click("#d-home"); pg.click("[data-tab=tokens]"); pg.click("#t-ref")
        until(pg, "document.querySelector('[data-tick=bst]') && document.querySelector('[data-tick=bst]').textContent.includes('250 ready')", 30)
        pg.click("[data-tick=bst]"); pg.wait_for_selector("[data-send]:not([disabled])"); shot(pg, "14-token")
        pg.click("[data-send]"); pg.fill("#si-to", TO); pg.click("#si-review"); pg.wait_for_selector("#ci-send"); pg.click("#ci-send"); pg.wait_for_selector(".done .tick")
        assert state()["brc20"][script_of(V0)]["bst"]["transferable"] == 0.0
        mine()

        step("accounts")
        pg.click("#d-home"); pg.click("[data-tab=home]"); pg.click("#h-acct"); pg.wait_for_selector("[data-addacct]"); shot(pg, "15-accounts")
        pg.click("[data-addacct]"); until(pg, "document.querySelector('#h-acct') && document.querySelector('#h-acct').textContent.includes('Account 2')")
        pg.click("[data-go=receive]"); until(pg, f"document.querySelector('#r-addr').getAttribute('aria-label') === '{ACCT2}'")
        pg.click("#r-back"); pg.click("#h-acct"); pg.click("[data-acct='w1:0']"); until(pg, "document.querySelector('#h-acct').textContent.includes('Account 1')")

        step("sign and verify")
        pg.click("[data-tab=settings]"); pg.click("#st-sign"); pg.fill("#sg-msg", "I own this address"); pg.click("#sg-go"); pg.wait_for_selector("#sg-sig")
        sig = pg.inner_text("#sg-sig"); assert len(sig) == 88, sig; shot(pg, "16-sign")
        pg.click("#sg-back"); pg.click("#st-verify"); pg.fill("#vf-addr", A0); pg.fill("#vf-msg", "I own this address"); pg.fill("#vf-sig", sig); pg.click("#vf-go")
        until(pg, "document.querySelector('#vf-out').textContent.includes('Valid ECDSA')")
        pg.fill("#vf-msg", "I own this addresss"); pg.click("#vf-go"); until(pg, "document.querySelector('#vf-out').textContent.includes('doesn')")

        step("coins")
        pg.click("#vf-back"); pg.click("#st-coins"); pg.wait_for_selector("[data-lockc]"); pg.wait_for_selector(".coin-tiles"); shot(pg, "17-coins")
        pg.click("[data-lockc]"); until(pg, "!!document.querySelector('[data-lockc][data-on=\"0\"]')")
        pg.click("[data-lockc][data-on='0']"); until(pg, "!document.querySelector('[data-lockc][data-on=\"0\"]')")

        step("lock and unlock")
        pg.click("#co-back"); pg.click("#st-lock"); pg.wait_for_selector("#u-pw"); shot(pg, "18-unlock")
        pg.fill("#u-pw", "nope"); pg.click("#u-go"); until(pg, "document.querySelector('#u-err').textContent.includes('isn')")
        pg.fill("#u-pw", "correct horse"); pg.click("#u-go"); pg.wait_for_selector(".balance")
        until(pg, "document.querySelector('.balance .amount') && !document.querySelector('.balance .skel')")

        step("website")
        site = ctx.new_page(); site.set_viewport_size({"width": 900, "height": 700})
        site.on("pageerror", lambda e: errors.append(f"site: {e}"))
        site.goto(f"http://127.0.0.1:{SITE}/dapp.html"); until(site, "document.getElementById('out').textContent === 'provider ready'")
        gb = "window.globalboost"
        assert site.evaluate(f"{gb}.isGlobalBoost") is True
        assert site.evaluate(f"{gb}.getAccounts()") == []
        assert site.evaluate(f"{gb}.getNetwork()") == "livenet"
        assert site.evaluate(f"{gb}.getChain()")["enum"] == "GLOBALBOOST_MAINNET"
        assert "4100" in site.evaluate(f"{gb}.getBalance().then(() => 'ok', e => e.code + ' ' + e.message)")
        site.evaluate(f"void (window.r1 = {gb}.requestAccounts())")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes"); ap.on("pageerror", lambda e: errors.append(f"approval: {e}"))
        assert "127.0.0.1" in ap.inner_text(".site"); shot(ap, "19-connect")
        ap.click("#a-yes")
        assert site.evaluate("window.r1") == [A0]
        pub = site.evaluate(f"{gb}.getPublicKey()"); assert len(pub) == 66 and pub[:2] in ("02", "03")
        bal = site.evaluate(f"{gb}.getBalance()"); assert bal["total"] >= bal["confirmed"] > 0, bal
        ins = site.evaluate(f"{gb}.getInscriptions(0, 10)")
        assert ins["total"] == 3 and all(x["contentType"] for x in ins["list"]), ins

        step("website: payment approved, rejected, busy")
        site.evaluate(f"void (window.r2 = {gb}.sendBitcoin('{TO}', 25000000))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes", timeout=20000)
        assert "0.25" in ap.inner_text(".big-amt"); shot(ap, "20-approve-send")
        ap.click("#a-yes"); ap.wait_for_selector(".done .tick")
        assert site.evaluate("window.r2") == state()["broadcasts"][-1]["txid"]
        ap.close()
        site.evaluate(f"void (window.r3 = {gb}.sendBSTY('{TO}', 1000000).then(() => 'sent', e => e.code))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-no", timeout=20000)
        assert site.evaluate(f"{gb}.sendBSTY('{TO}', 1000000).then(() => 'sent', e => e.code)") == -32002
        ap.click("#a-no")
        assert site.evaluate("window.r3") == 4001
        assert site.evaluate(f"{gb}.sendBSTY('nope', 10).then(() => 'sent', e => e.code)") == -32602
        n_before = len(state()["broadcasts"])

        step("website: sign message")
        site.evaluate(f"void (window.r4 = {gb}.signMessage('Sign in to the test dApp', 'bip322-simple'))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes", timeout=20000)
        assert "Sign in to the test dApp" in ap.inner_text(".msgbox"); shot(ap, "21-approve-sign")
        ap.click("#a-yes")
        sig4 = site.evaluate("window.r4"); assert isinstance(sig4, str) and len(sig4) > 80, sig4

        step("website: PSBT")
        mine()
        coin = max((u for u in state()["utxos"] if u["script"] not in (script_of(V0), script_of(TO)) and not u["inscriptions"]), key=lambda u: u["value"])  # a change coin of account 1
        ph = psbt_for(coin, script_of(TO))
        site.evaluate(f"void (window.r5 = {gb}.signPsbt('{ph}'))")
        ap = ctx.wait_for_event("page", timeout=10000)
        try: ap.wait_for_selector("#a-yes", timeout=20000)
        except Exception: raise AssertionError("PSBT approval: " + ap.inner_text("#app"))
        body = ap.inner_text("#a-body"); assert "You sign" in body and "0.001005" in body, body; shot(ap, "22-approve-psbt")
        ap.click("#a-yes")
        signed = site.evaluate("window.r5"); assert signed.startswith("70736274ff") and signed != ph
        txid5 = site.evaluate(f"{gb}.pushPsbt('{signed}')")
        assert state()["broadcasts"][-1]["txid"] == txid5 and len(state()["broadcasts"]) == n_before + 1

        step("website: a signature that would let anyone redirect the coin is refused")
        for bad in (0x82, 0x02):
            site.evaluate(f"void (window.rbad = {gb}.signPsbt('{psbt_for(coin, script_of(TO), sighash=bad)}').then(() => 'signed', e => [e.code, e.message]))")
            ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-x", timeout=20000)
            assert "won\u2019t sign it" in ap.inner_text("#app"), ap.inner_text("#app")
            ap.click("#a-x")
            r = site.evaluate("window.rbad"); assert r != "signed" and r[0] == -32603 and "won" in r[1], r
        site.evaluate(f"void (window.rbad = {gb}.signPsbt('{psbt_for(coin, script_of(TO))}', {{ toSignInputs: [{{ index: 0, sighashTypes: [130] }}] }}).then(() => 'signed', e => e.code))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-x", timeout=20000); ap.click("#a-x")
        assert site.evaluate("window.rbad") == -32603
        assert site.evaluate(f"{gb}.sendBitcoin('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 100000).then(() => 'sent', e => e.code)") == -32602  # checked before any window

        step("website: an approval survives Chrome restarting the background worker")
        site.evaluate(f"void (window.r7 = {gb}.sendBitcoin('{TO}', 20000))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes", timeout=20000)
        cdp2 = ctx.new_cdp_session(pg); cdp2.send("ServiceWorker.enable"); cdp2.send("ServiceWorker.stopAllWorkers"); time.sleep(1)
        ap.click("#a-yes"); ap.wait_for_selector(".done .tick", timeout=30000)
        assert site.evaluate("window.r7") == state()["broadcasts"][-1]["txid"]
        ap.close()

        step("website: send inscription")
        mine()
        target = "33" * 32 + "i0"
        site.evaluate(f"void (window.r6 = {gb}.sendInscription('{TO}', '{target}'))")
        ap = ctx.wait_for_event("page", timeout=10000)
        try: ap.wait_for_selector("#a-yes", timeout=20000)
        except Exception: raise AssertionError("send inscription approval: " + ap.inner_text("#app"))
        ap.click("#a-yes"); ap.wait_for_selector(".done .tick")
        r6 = site.evaluate("window.r6"); assert r6["txid"] == state()["broadcasts"][-1]["txid"]
        assert any(u["script"] == script_of(TO) and target in u["inscriptions"] for u in state()["utxos"])
        ap.close()

        step("disconnect")
        pg.bring_to_front(); pg.click("[data-tab=settings]"); pg.wait_for_selector("[data-dis]"); shot(pg, "23-settings")
        pg.click("[data-dis]"); until(pg, "!document.querySelector('[data-dis]')")
        step("spark")
        assert pg.evaluate("getComputedStyle(document.querySelector('.spark-run .spark-head')).animationName") == "spark-lap"
        assert pg.evaluate("!document.body.classList.contains('no-spark')")
        pg.click("label[for=st-spark]"); until(pg, "document.body.classList.contains('no-spark')")
        pg.reload(); pg.wait_for_selector(".balance"); until(pg, "document.body.classList.contains('no-spark')")  # remembered
        pg.click("[data-tab=settings]"); pg.click("label[for=st-spark]"); until(pg, "!document.body.classList.contains('no-spark')")
        until(site, "window.events.some(a => a.length === 0)")
        assert site.evaluate(f"{gb}.getAccounts()") == []

        step("remove")
        pg.click("#st-del"); pg.fill("#ap-pw", "correct horse"); pg.click("#ap-ok"); pg.wait_for_selector("#w-new")

        step("create a new wallet while Chrome stops the background worker")
        pg.click("#w-new"); pg.wait_for_selector("ol.words li")
        words = [li.inner_text().strip() for li in pg.query_selector_all("ol.words li")]
        assert len(words) == 12
        cdp = ctx.new_cdp_session(pg)
        cdp.send("ServiceWorker.enable"); cdp.send("ServiceWorker.stopAllWorkers")  # what Chrome does after ~30 s idle
        time.sleep(1)
        pg.check("#w-ok"); pg.click("#w-next")
        for el in pg.query_selector_all("input[id^=v]"):
            el.fill(words[int(el.get_attribute("id")[1:])])
        pg.click("#v-ok"); pg.wait_for_selector("#p1")
        pg.fill("#p1", "another horse"); pg.fill("#p2", "another horse"); pg.click("#p-ok")
        until(pg, "!!document.querySelector('.balance')", 30)
        assert pg.inner_text("#p-err") == "" if pg.query_selector("#p-err") else True
        pg.click("[data-tab=settings]"); pg.click("#st-words"); pg.fill("#ap-pw", "another horse"); pg.click("#ap-ok")
        pg.wait_for_selector(".sheet ol.words li")
        assert [li.inner_text().strip() for li in pg.query_selector_all(".sheet ol.words li")] == words, "saved words differ from the ones shown"
        ctx.close()
except Exception:
    print('page errors so far:', errors, flush=True)
    raise
finally:
    for pr in procs: pr.terminate()
    shutil.rmtree(work, ignore_errors=True)

print("errors:", errors)
assert not errors, errors
print("PASS: browser extension")
