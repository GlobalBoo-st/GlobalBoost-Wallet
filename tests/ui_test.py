"""UI tests against the browser simulator (ui/js/mock.js). Run:
   python -m http.server -d ui 8765 &   python tests/ui_test.py
"""
import sys, time, json, pathlib
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "shots"); OUT.mkdir(exist_ok=True)
fails, passes = [], 0
def check(cond, name):
    global passes
    if cond: passes += 1
    else: fails.append(name); print("FAIL", name)

with sync_playwright() as p:
    import os, shutil
    exe = os.environ.get("CHROME_PATH") or ("/usr/bin/google-chrome" if shutil.which("google-chrome") else None)
    b = p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else p.chromium.launch()
    pg = b.new_page(viewport={"width": 1320, "height": 880})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.goto(URL); pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
    pg.evaluate("window.__gb.mock.setSpeed(4)")
    st = lambda: pg.evaluate("window.__gb.store.get().miner")

    # overview
    pg.wait_for_function("document.querySelector('#ov-total').textContent.includes('1,313')", timeout=8000)
    check("1,313.03071210" in pg.inner_text("#ov-total"), "overview total")
    check(pg.locator("#ov-tx tr").count() == 8, "overview recent tx rows")
    pg.screenshot(path=str(OUT / "1-overview.png"))

    # transactions
    pg.click("#nav a[data-view=transactions]"); pg.wait_for_selector("#tx-body tr td.num")
    pg.select_option("#tx-kind", "send"); check(all("Sent" in t for t in pg.locator("#tx-body tr td:nth-child(2)").all_inner_texts()), "tx filter")
    pg.select_option("#tx-kind", ""); pg.screenshot(path=str(OUT / "4-transactions.png"))

    # receive
    pg.click("#nav a[data-view=receive]"); pg.wait_for_selector("#rc-list tr td.addr")
    pg.fill("#rc-label", "Test"); pg.click("#rc-new"); pg.wait_for_selector("#rc-out:not([hidden])")
    check(pg.inner_text("#rc-addr").startswith("gb1"), "receive new bech32")
    pg.screenshot(path=str(OUT / "3-receive.png"))

    # send: validation + encrypted wallet passphrase + success
    pg.click("#nav a[data-view=send]"); pg.wait_for_selector("#sd-form")
    pg.click("#sd-go"); pg.wait_for_timeout(300)
    check(pg.locator("[data-f=address].invalid").count() == 1 and pg.locator("[data-f=amount].invalid").count() == 1, "send required errors")
    pg.fill("#sd-addr", "YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo"); pg.fill("#sd-amt", "1.123456789"); pg.wait_for_timeout(500)
    check("8 decimals" in pg.inner_text("[data-f=amount] .err"), "send 9 decimals rejected")
    pg.fill("#sd-amt", "12.5"); pg.fill("#sd-note", "rent"); pg.wait_for_timeout(400)
    pg.click("#sd-go"); pg.wait_for_selector("#modal-back.show #pp")
    pg.screenshot(path=str(OUT / "2-send-review.png"))
    pg.fill("#pp", "wrong"); pg.click("[data-x='1']"); pg.wait_for_selector("#sd-banner.show")
    check("incorrect" in pg.inner_text("#sd-msg"), "send wrong passphrase error")
    pg.click("#sd-go"); pg.wait_for_selector("#modal-back.show #pp"); pg.fill("#pp", "correct horse"); pg.click("[data-x='1']")
    pg.wait_for_function("document.querySelector('#sd-banner').dataset.kind === 'success'", timeout=5000)
    check("Sent. Transaction" in pg.inner_text("#sd-msg"), "send success")

    # node page
    pg.click("#nav a[data-view=node]"); pg.wait_for_function("document.querySelector('#nd-pill')?.textContent === 'SYNCING' || document.querySelector('#nd-pill')?.textContent === 'ONLINE'")
    pg.wait_for_timeout(500); pg.screenshot(path=str(OUT / "6-node.png"))

    # mining: validation
    pg.click("#nav a[data-view=mining]"); pg.wait_for_selector("#stage-canvas")
    pg.click("#start"); pg.wait_for_timeout(400)
    check(pg.locator("[data-f=address].invalid").count() == 1, "mining requires address (zpool)")
    check(pg.locator("#banner.show").count() == 1, "mining banner on invalid start")
    pg.fill("#extra", "--url=stratum+tcp://evil:1"); pg.fill("#address", "YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo"); pg.wait_for_timeout(500)
    check("set by the app" in pg.inner_text("[data-f=extra] .err"), "extra args blocked")
    pg.fill("#extra", "--retry-pause=10"); pg.fill("#threads", "99"); pg.wait_for_timeout(500)
    check(pg.locator("[data-f=threads].invalid").count() == 1, "threads bound")
    pg.fill("#threads", "7"); pg.select_option("#binary", "cpuminer-avx2-sha"); pg.wait_for_timeout(500)
    check(pg.locator(".field.invalid").count() == 0, "form valid")
    check(pg.locator("#binary option[value='cpuminer-avx512']").get_attribute("disabled") is not None, "unsupported build disabled")
    pg.screenshot(path=str(OUT / "5a-mining-idle.png"))

    # start -> starting -> dispatch -> mining -> accepted (real-time speed so each state is observable)
    pg.evaluate("window.__gb.mock.setSpeed(1)")
    pg.click("#start")
    pg.wait_for_function("['starting','dispatch'].includes(window.__gb.store.get().miner.state)", timeout=3000)
    check(pg.locator("#address").is_disabled(), "form locked while running")
    pg.click("#log-toggle")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'dispatch'", timeout=4000)
    pg.wait_for_timeout(150); pg.screenshot(path=str(OUT / "5b-mining-dispatch.png"))
    pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=6000)
    check(pg.inner_text("#t-rate").endswith("kH/s"), "hashrate tile")
    check(pg.inner_text("#pill") == "● MINING", "pill mining")
    pg.evaluate("window.__gb.mock.forceShare('acc')")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'accepted'", timeout=2000)
    pg.wait_for_timeout(250); pg.screenshot(path=str(OUT / "5c-mining-share-accepted.png"))
    acc1 = st()["accepted"]; check(acc1 >= 1, "accepted counted")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=4000)
    check("l-share" in pg.inner_html("#log"), "log colors share lines")

    # pause keeps totals, resume continues, stop
    pg.click("#pause"); pg.wait_for_function("window.__gb.store.get().miner.state === 'paused'")
    check(pg.inner_text("#pause") == "Resume" and pg.locator("#start").is_disabled(), "paused controls")
    up_paused = st()["uptimeSecs"]; pg.wait_for_timeout(1200); check(st()["uptimeSecs"] == up_paused, "uptime frozen while paused")
    pg.screenshot(path=str(OUT / "5d-mining-paused.png"))
    pg.click("#pause"); pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=6000)
    pg.evaluate("window.__gb.mock.forceShare('acc')"); pg.wait_for_timeout(200)
    check(st()["accepted"] >= acc1 + 1, "totals carried across resume")
    pg.click("#stop"); pg.wait_for_function("window.__gb.store.get().miner.state === 'stopped'")
    check(not st()["running"] and not pg.locator("#start").is_disabled() and not pg.locator("#address").is_disabled(), "stopped unlocks")

    # error path: unreachable pool
    pg.select_option("#preset", "custom"); pg.fill("#url", "stratum+tcp://bad.pool.invalid:3333"); pg.fill("#login", "me.rig"); pg.wait_for_timeout(400)
    pg.click("#start"); pg.wait_for_function("window.__gb.store.get().miner.state === 'error'", timeout=4000)
    check("Stratum connection failed" in pg.inner_text("#banner-msg"), "error banner")
    pg.wait_for_timeout(200); pg.screenshot(path=str(OUT / "5e-mining-error.png"))
    pg.click("#stop"); pg.wait_for_function("window.__gb.store.get().miner.state === 'stopped'")

    # crash path
    pg.select_option("#preset", "zpool"); pg.wait_for_timeout(300); pg.fill("#address", "YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo"); pg.wait_for_timeout(300)
    pg.click("#start"); pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=6000)
    pg.evaluate("window.__gb.mock.crash()"); pg.wait_for_function("window.__gb.store.get().miner.state === 'error'")
    check(not st()["running"] and pg.inner_text("#start") == "Retry", "crash -> error + retry")
    pg.click("#stop")

    # solo: P2SH rejected
    pg.select_option("#preset", "solo"); pg.fill("#address", "xQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo"); pg.wait_for_timeout(500)
    check("P2SH" in pg.inner_text("[data-f=address] .err"), "solo rejects P2SH")
    check(pg.locator("#url").is_disabled(), "solo url locked to node")

    # static fallback: animations off -> no rAF loop
    pg.uncheck("#anim"); pg.wait_for_timeout(200)
    frames = pg.evaluate("""() => new Promise(r => { let n=0; const o=CanvasRenderingContext2D.prototype.clearRect; CanvasRenderingContext2D.prototype.clearRect=function(...a){n++;return o.apply(this,a)}; setTimeout(()=>{CanvasRenderingContext2D.prototype.clearRect=o; r(n)}, 800) })""")
    check(frames == 0, f"static mode draws no frames (got {frames})")
    pg.check("#anim")

    # persistence: settings saved
    pg.wait_for_timeout(900)
    s = pg.evaluate("window.__gb.store.get().settings")
    check(s["miner"]["preset"] == "solo" and s["animations"] is True and s["consoleVisible"] is True, "settings persisted")

    check(not errors, f"no console errors: {errors[:3]}")
    b.close()

print(f"{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
