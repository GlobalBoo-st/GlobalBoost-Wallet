"""Loads the real extension in Chromium and drives it end to end: restore, balance, receive,
send, lock, and a website using window.globalboost (connect, balance, approve and reject a
payment, disconnect). A stand-in server plays the BSTY Ordinals wallet API.

Run: python3 extension/tests/ui_test.py [screenshot dir]
"""
import json, os, shutil, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.dirname(HERE)
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
ABANDON = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
A0 = "gb1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqjyrlsq"
TO = "gb1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wq27jt7a"
API, SITE = 8770, 8771

work = tempfile.mkdtemp()
ext = os.path.join(work, "ext")
shutil.copytree(EXT, ext, ignore=shutil.ignore_patterns("tests"))
m = json.load(open(os.path.join(ext, "manifest.json")))
m["host_permissions"].append("http://127.0.0.1/*")  # reach the stand-in server
json.dump(m, open(os.path.join(ext, "manifest.json"), "w"))
procs = [
    subprocess.Popen([sys.executable, os.path.join(HERE, "mock_server.py"), str(API), A0], stdout=subprocess.DEVNULL),
    subprocess.Popen([sys.executable, "-m", "http.server", str(SITE), "-d", HERE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
]
time.sleep(1.2)
state = lambda: json.load(urllib.request.urlopen(f"http://127.0.0.1:{API}/state"))
errors = []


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
        page.wait_for_timeout(250)
        page.screenshot(path=os.path.join(SHOTS, name + ".png"))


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
        pg.goto(popup_url)
        pg.evaluate(f"chrome.storage.local.set({{ server: 'http://127.0.0.1:{API}' }})")
        pg.reload(); pg.wait_for_selector("#w-new"); shot(pg, "01-welcome")

        print('step:', 'restore the', flush=True)
        # restore the "abandon … about" wallet (same wallet as on the phone)
        pg.click("#w-restore"); pg.fill("#r-words", ABANDON.replace("about", "abandon")); pg.click("#r-go")
        until(pg, "document.querySelector('#r-err').textContent.includes('valid recovery phrase')")
        pg.fill("#r-words", "  " + ABANDON.upper() + " "); pg.click("#r-go"); pg.wait_for_selector("#p1")
        pg.fill("#p1", "short"); pg.fill("#p2", "short"); pg.click("#p-ok"); assert "8 characters" in pg.inner_text("#p-err")
        pg.fill("#p1", "correct horse"); pg.fill("#p2", "correct horse"); pg.click("#p-ok")
        until(pg, "document.querySelector('.balance .amount') && document.querySelector('.balance .amount').textContent.startsWith('12.5')")
        assert "inscriptions" in pg.inner_text(".balance")  # the inscription's 10,000 sats are shown apart
        shot(pg, "02-wallet")

        print('step:', 'receive: the main', flush=True)
        # receive: the main address
        pg.click("[data-tab=receive]"); until(pg, f"document.querySelector('#r-addr').getAttribute('aria-label') === '{A0}'")
        shot(pg, "03-receive")
        pg.click("#r-new"); until(pg, f"(document.querySelector('#r-addr').getAttribute('aria-label') || '').startsWith('gb1p') && document.querySelector('#r-addr').getAttribute('aria-label') !== '{A0}'")

        print('step:', 'send: checks', flush=True)
        # send: checks, review, send; the inscription output must not be spent
        pg.click("[data-tab=send]"); pg.click("#s-review"); assert "Enter an amount" in pg.inner_text("#s-amt-err")
        pg.fill("#s-amt", "1"); pg.fill("#s-to", "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr"); pg.click("#s-review")
        until(pg, "document.querySelector('#s-to-err').textContent.includes('Bitcoin address')")
        pg.fill("#s-to", TO); pg.fill("#s-amt", "99"); pg.click("#s-review")
        until(pg, "document.querySelector('#s-amt-err').textContent.includes('Not enough')")
        pg.fill("#s-amt", "1.25"); pg.click("[data-fee=fast]"); shot(pg, "04-send"); pg.click("#s-review")
        pg.wait_for_selector("#c-send"); assert "1.25" in pg.inner_text(".sheet h2"); shot(pg, "05-confirm")
        pg.click("#c-send"); pg.wait_for_selector(".done .tick"); shot(pg, "06-sent")
        b = state()["broadcasts"]
        assert len(b) == 1 and ["22" * 32, 0] not in [list(i) for i in b[0]["inputs"]], b

        print('step:', 'lock and unlock', flush=True)
        # lock and unlock
        pg.click("#d-home"); pg.wait_for_selector("#h-lock"); pg.click("#h-lock"); pg.wait_for_selector("#u-pw"); shot(pg, "07-unlock")
        pg.fill("#u-pw", "nope"); pg.click("#u-go"); until(pg, "document.querySelector('#u-err').textContent.includes('isn')")
        pg.fill("#u-pw", "correct horse"); pg.click("#u-go"); pg.wait_for_selector(".balance")

        print('step:', 'a website:', flush=True)
        # a website: window.globalboost
        site = ctx.new_page(); site.set_viewport_size({"width": 900, "height": 700})
        site.on("pageerror", lambda e: errors.append(f"site: {e}"))
        site.goto(f"http://127.0.0.1:{SITE}/dapp.html"); until(site, "document.getElementById('out').textContent === 'provider ready'")
        assert site.evaluate("window.globalboost.isGlobalBoost") is True
        assert site.evaluate("window.globalboost.getAccounts()") == []
        assert site.evaluate("window.globalboost.getNetwork()") == "mainnet"
        assert "Connect" in site.evaluate("window.globalboost.getBalance().then(() => 'ok', e => e.code + ' ' + e.message)")
        print('step:', 'connect: approval', flush=True)
        # connect: approval window
        site.evaluate("void (window.r1 = window.globalboost.requestAccounts())")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes"); ap.on("pageerror", lambda e: errors.append(f"approval: {e}"))
        assert "127.0.0.1" in ap.inner_text(".site"); shot(ap, "08-connect")
        ap.click("#a-yes")
        assert site.evaluate("window.r1") == [A0]
        assert site.evaluate("window.globalboost.getAccounts()") == [A0]
        bal = site.evaluate("window.globalboost.getBalance()")
        assert bal["confirmed"] > 0 and bal["total"] >= bal["confirmed"], bal
        print('step:', 'a payment the user', flush=True)
        # a payment the user approves
        site.evaluate(f"void (window.r2 = window.globalboost.sendBSTY('{TO}', 25000000))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-yes", timeout=20000)
        assert "0.25" in ap.inner_text(".big-amt"); shot(ap, "09-approve-send")
        ap.click("#a-yes"); ap.wait_for_selector(".done .tick"); shot(ap, "10-approved")
        txid = site.evaluate("window.r2")
        assert txid == state()["broadcasts"][-1]["txid"], txid
        ap.close()
        print('step:', 'one the user rejects', flush=True)
        # one the user rejects, and a second request while one is waiting
        site.evaluate(f"void (window.r3 = window.globalboost.sendBSTY('{TO}', 1000000).then(() => 'sent', e => e.code))")
        ap = ctx.wait_for_event("page", timeout=10000); ap.wait_for_selector("#a-no", timeout=20000)
        assert site.evaluate(f"window.globalboost.sendBSTY('{TO}', 1000000).then(() => 'sent', e => e.code)") == -32002
        ap.click("#a-no")
        assert site.evaluate("window.r3") == 4001
        assert site.evaluate("window.globalboost.sendBSTY('nope', 10).then(() => 'sent', e => e.code)") == -32602
        assert len(state()["broadcasts"]) == 2

        print('step:', 'disconnect from', flush=True)
        # disconnect from the wallet's settings
        pg.bring_to_front(); pg.click("[data-tab=settings]"); pg.wait_for_selector("[data-dis]"); shot(pg, "11-settings")
        pg.click("[data-dis]"); until(pg, "!document.querySelector('[data-dis]')")
        until(site, "window.events.some(a => a.length === 0)")
        assert site.evaluate("window.globalboost.getAccounts()") == []

        print('step:', 'remove the wallet', flush=True)
        # remove the wallet
        pg.click("#st-del"); pg.fill("#ap-pw", "correct horse"); pg.click("#ap-ok"); pg.wait_for_selector("#w-new")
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
