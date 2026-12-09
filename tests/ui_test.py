"""End-to-end UI tests against the browser simulator (ui/js/mock.js).

   python -m http.server -d ui 8765 &   python tests/ui_test.py [url] [shots-dir]
"""
import os
import pathlib
import shutil
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "shots")
OUT.mkdir(exist_ok=True)
fails, passes = [], 0
ADDR = "YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo"


def check(cond, name):
    global passes
    if cond:
        passes += 1
    else:
        fails.append(name)
        print("FAIL", name)


with sync_playwright() as p:
    exe = os.environ.get("CHROME_PATH") or ("/usr/bin/google-chrome" if shutil.which("google-chrome") else None)
    b = p.chromium.launch(executable_path=exe, args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"]) if exe else p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = b.new_page(viewport={"width": 1440, "height": 960})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    # count bell rings: wrap AudioContext.createOscillator
    pg.add_init_script("""
      window.__osc = 0;
      const AC = window.AudioContext;
      if (AC) { const o = AC.prototype.createOscillator; AC.prototype.createOscillator = function () { window.__osc++; return o.call(this); }; }
    """)
    pg.goto(URL)
    pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
    pg.evaluate("window.__gb.mock.setSpeed(4)")
    st = lambda: pg.evaluate("window.__gb.store.get().miner")
    nav = lambda v: (pg.click(f"#nav a[data-view={v}]"), pg.wait_for_timeout(250))

    # ── shell: larger text, nav groups, links ─────────────────────────
    zoom = pg.evaluate("parseFloat(getComputedStyle(document.documentElement).zoom)")
    check(abs(zoom - 1.12) < 0.01, f"default text size 112% (zoom {zoom})")
    body_px = pg.evaluate("parseFloat(getComputedStyle(document.body).fontSize)")
    check(body_px >= 14.5, f"body font >= 14.5px ({body_px})")
    check(pg.locator("#nav .group").count() == 4, "nav groups")
    check(pg.locator("#nav a").count() == 14, "14 pages in nav")
    side = pg.locator("#side-links a").all_inner_texts()
    check(any("boostr.live" in s for s in side) and any("GlobalBoost website" in s for s in side), "sidebar boostr + website")
    check(sum(1 for s in side if "plorer" in s) == 4, "sidebar has 4 explorers")
    pg.click("#side-links a:has-text('boostr.live')")
    check("https://boostr.live/" in pg.evaluate("window.__gbOpened || []"), "boostr link opens")

    # ── v0.3 app chrome: title bar, ticker, rail, palette ────────────────
    check(pg.locator("#titlebar").is_visible() and pg.locator("#app.browser").count() == 1, "custom title bar (window buttons hidden in browser)")
    check(pg.locator("#titlebar #privacy").count() == 1, "privacy toggle lives in the title bar")
    side_w = pg.evaluate("document.querySelector('#sidebar').getBoundingClientRect().width")
    check(side_w <= 200 * 1.12 + 1, f"compact sidebar ({side_w:.0f}px)")
    item_h = pg.evaluate("document.querySelector('#nav a').getBoundingClientRect().height")
    check(item_h <= 33 * 1.12, f"compact nav rows ({item_h:.0f}px)")
    pg.wait_for_function("document.querySelector('#ticker')?.textContent.includes('24h vol')", timeout=6000)
    tk = pg.inner_text("#ticker")
    check("BSTY" in tk and "$0.0" in tk and "Biconomy" in tk and "Frei" in tk and "sat" in tk and "24h avg" in tk, f"ticker shows both exchanges, avg and volume: {tk!r}")
    pg.keyboard.press("Control+b"); pg.wait_for_timeout(350)
    rail_w = pg.evaluate("document.querySelector('#sidebar').getBoundingClientRect().width")
    check(pg.locator("#app.rail").count() == 1 and rail_w < 80 and not pg.locator("#nav a .lbl").first.is_visible(), f"Ctrl+B collapses to an icon rail ({rail_w:.0f}px)")
    check(pg.evaluate("window.__gb.store.get().settings.display.sidebarCollapsed") is True, "rail state saved")
    pg.screenshot(path=str(OUT / "00-rail.png"))
    pg.keyboard.press("Control+b"); pg.wait_for_timeout(350)
    check(pg.locator("#app.rail").count() == 0, "Ctrl+B expands again")
    pg.keyboard.press("Control+k"); pg.wait_for_selector(".palette input")
    pg.keyboard.type("marke"); pg.wait_for_timeout(100)
    check("Markets" in pg.inner_text(".palette li[aria-selected=true]"), "palette filters")
    pg.keyboard.press("Enter"); pg.wait_for_timeout(400)
    check(pg.evaluate("location.hash") == "#markets" and pg.locator(".palette").count() == 0, "palette jumps to Markets")

    # ── markets page ───────────────────────────────────────────────────
    pg.wait_for_selector("#mk-cards .mk-card")
    check(pg.locator("#mk-cards .mk-card").count() == 3, "3 markets (Biconomy USDT, Frei BTC, Frei LTC)")
    check(pg.inner_text("#mk-avg").startswith("$") and "BSTY" in pg.inner_text("#mk-vol"), "24h average and volume")
    check(pg.locator("#mk-share > div").count() == 3, "volume share bar")
    pg.locator("#mk-cards button:has-text('Biconomy')").click(); pg.wait_for_timeout(100)
    check(any("biconomy.com" in u for u in pg.evaluate("window.__gbOpened")), "exchange link opens")
    pg.wait_for_function("document.querySelector('#mk-worth')?.textContent.includes('$')", timeout=6000)
    check(pg.locator(".price-chart").count() == 1, "price chart")
    pg.evaluate("window.__gb.mock.price.fail = true"); pg.click("#mk-refresh"); pg.wait_for_timeout(500)
    check(pg.evaluate("!!window.__gb.store.get().priceError") and "$0.0" in pg.inner_text("#ticker"), "price failure keeps last price")
    pg.evaluate("window.__gb.mock.price.fail = false"); pg.click("#mk-refresh"); pg.wait_for_timeout(400)
    pg.screenshot(path=str(OUT / "11-markets.png"))
    pg.uncheck("#mk-show"); pg.wait_for_timeout(400)
    check(pg.inner_text("#ticker").strip() == "" and pg.evaluate("window.__gb.store.get().settings.display.showTicker") is False, "ticker can be turned off")
    pg.check("#mk-show"); pg.wait_for_function("document.querySelector('#ticker').textContent.includes('BSTY')", timeout=4000)
    check(True, "ticker turns back on")
    pg.keyboard.press("Alt+1"); pg.wait_for_timeout(300)

    # ── overview + privacy ─────────────────────────────────────────────
    pg.wait_for_function("document.querySelector('#ov-total')?.textContent.includes('1,313')", timeout=8000)
    check("BSTY" in pg.inner_text("#ov-total"), "overview total with unit")
    pg.wait_for_function("document.querySelector('#ov-fiat')?.textContent.includes('≈')", timeout=6000)
    check("$" in pg.inner_text("#ov-fiat"), "overview shows USD value")
    check("art/hero-chain.svg" in pg.evaluate("getComputedStyle(document.querySelector('.balance-hero')).backgroundImage"), "hero artwork")
    pg.screenshot(path=str(OUT / "01-overview.png"))
    pg.keyboard.press("Control+h"); pg.wait_for_timeout(400)
    check("••••" in pg.inner_text("#ov-total"), "Ctrl+H hides balances")
    pg.keyboard.press("Control+h"); pg.wait_for_timeout(400)
    check("1,313" in pg.inner_text("#ov-total"), "Ctrl+H shows balances again")
    pg.keyboard.press("Alt+5"); pg.wait_for_timeout(300)
    check(pg.evaluate("location.hash") == "#mining", "Alt+5 opens Mining")

    # ── mining: steps, explainer, tips, cycle, celebrations ──────────────
    pg.wait_for_selector("#steps")
    check(pg.locator(".step").count() == 4, "4 quick-start steps")
    check("Ready to mine" in pg.inner_text("#explain"), "idle explainer")
    check(pg.locator("#cfg .tip").count() >= 8 and pg.locator(".tile .tip").count() == 6, "help tips on fields and tiles")
    check(pg.locator("details.learn").count() == 1, "how-mining-works section")
    check(pg.locator(".step.now").first.get_attribute("data-s") == "2", "step 2 (address) is current")
    pg.click("#start"); pg.wait_for_timeout(400)
    check(pg.locator("[data-f=address].invalid").count() == 1, "address required")
    pg.fill("#address", ADDR); pg.wait_for_timeout(500)
    check(pg.locator(".step.now").first.get_attribute("data-s") == "4", "step 4 (start) is current")
    pg.screenshot(path=str(OUT / "05a-mining-idle.png"))
    pg.evaluate("window.__gb.mock.setSpeed(1)")
    pg.click("#start")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'dispatch'", timeout=4000)
    check("Work received" in pg.inner_text("#explain"), "dispatch explainer")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=6000)
    check("Mining." in pg.inner_text("#explain"), "mining explainer")
    pg.wait_for_timeout(300)
    check("solo, you" in pg.inner_text("#odds"), "odds line shows solo estimate")
    pg.evaluate("window.__gb.mock.forceShare('acc')")
    pg.wait_for_function("window.__gb.store.get().miner.state === 'accepted'", timeout=2000)
    check("Share accepted" in pg.inner_text("#explain"), "accepted explainer")
    pg.wait_for_selector(".unlock", timeout=3000)
    check("First share" in pg.inner_text(".unlock"), "achievement unlock popup")
    pg.screenshot(path=str(OUT / "05b-mining-share.png"))
    osc0 = pg.evaluate("window.__osc")
    pg.evaluate("window.__gb.mock.solveBlock()")
    pg.wait_for_selector(".celebrate", timeout=3000)
    check("Block found" in pg.inner_text(".celebrate"), "block solved celebration")
    check(pg.evaluate("window.__osc") > osc0, "bell rang on block")
    pg.wait_for_timeout(700); pg.screenshot(path=str(OUT / "05c-reward-celebration.png"))
    pg.click(".celebrate button"); pg.wait_for_timeout(200)
    check(pg.locator(".celebrate").count() == 0, "celebration dismisses")
    osc1 = pg.evaluate("window.__osc")
    pg.evaluate("window.__gb.mock.addMined(25)")
    pg.wait_for_selector(".celebrate", timeout=5000)
    check("Mining reward received" in pg.inner_text(".celebrate") and "25.00000000" in pg.inner_text(".celebrate"), "mined tx celebration with amount")
    check(pg.evaluate("window.__osc") > osc1, "bell rang on mined reward")
    pg.keyboard.press("Escape")
    pg.click("#pause"); pg.wait_for_function("window.__gb.store.get().miner.state === 'paused'")
    check("Paused" in pg.inner_text("#explain"), "paused explainer")
    pg.click("#pause"); pg.wait_for_function("window.__gb.store.get().miner.state === 'mining'", timeout=6000)
    pg.click("#stop"); pg.wait_for_function("window.__gb.store.get().miner.state === 'stopped'")
    pg.evaluate("window.__gb.mock.setSpeed(4)")
    pg.select_option("#preset", "custom"); pg.fill("#url", "stratum+tcp://bad.pool.invalid:3333"); pg.fill("#login", "me.rig"); pg.wait_for_timeout(400)
    pg.click("#start"); pg.wait_for_function("window.__gb.store.get().miner.state === 'error'", timeout=4000)
    check("Something needs attention" in pg.inner_text("#explain") and "Stratum connection failed" in pg.inner_text("#banner-msg"), "error explainer + banner")
    pg.click("#stop"); pg.select_option("#preset", "zpool"); pg.wait_for_timeout(300)
    pg.select_option("#preset", "solo"); pg.fill("#address", "x" + ADDR[1:]); pg.wait_for_timeout(500)
    check("P2SH" in pg.inner_text("[data-f=address] .err"), "solo rejects P2SH")
    pg.select_option("#preset", "zpool"); pg.fill("#address", ADDR)
    pg.click("#learn summary"); pg.wait_for_timeout(150)
    check("Pool vs solo" in pg.inner_text("#learn"), "learn section opens")
    pg.wait_for_timeout(300)
    check(pg.locator(".ach.got[data-ach=student]").count() == 1, "reading the guide unlocks an achievement")
    check(pg.locator(".ach.got[data-ach=first-share]").count() == 1, "first share achievement")
    check(pg.evaluate("window.__gb.store.get().progress.shares") >= 2 and pg.evaluate("window.__gb.store.get().progress.blocks") >= 1, "lifetime totals counted")
    check(pg.locator(".ach").count() == 8, "8 achievements")
    check("Guesses this session" in pg.inner_text("#hashlab-foot"), "hash lab footer")
    check(pg.locator("#chainfeed .blk").count() >= 6, "live chain feed shows recent blocks")
    f1 = pg.inner_text("#facts"); pg.click("#facts [data-next]"); f2 = pg.inner_text("#facts")
    check(f1 != f2, "did-you-know facts rotate")
    pg.locator("#hashlab").scroll_into_view_if_needed(); pg.screenshot(path=str(OUT / "05d-mining-play.png"))

    # ── send ─────────────────────────────────────────────────────────────
    nav("send")
    pg.click("#sd-go"); pg.wait_for_timeout(500)
    check(pg.locator(".recipient .field.invalid").count() == 2, "send required errors")
    pg.fill(".recipient input[data-k=address]", "globalboost:YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd?amount=2.5&label=Alice")
    pg.wait_for_timeout(300)
    check(pg.input_value(".recipient input[data-k=amount]") == "2.5" and pg.input_value(".recipient input[data-k=label]") == "Alice", "payment link fills recipient")
    pg.click("#sd-add"); pg.wait_for_timeout(100)
    pg.locator(".recipient").nth(1).locator("input[data-k=address]").fill(ADDR)
    pg.locator(".recipient").nth(1).locator("input[data-k=amount]").fill("1.123456789"); pg.wait_for_timeout(500)
    check("8 decimals" in pg.locator(".recipient").nth(1).inner_text(), "9 decimals rejected")
    pg.locator(".recipient").nth(1).locator("input[data-k=amount]").fill("1")
    pg.select_option("#sd-target", "2"); pg.wait_for_timeout(300)
    check("sat/vB" in pg.inner_text("#sd-fee-est"), "fee estimate shown")
    pg.click("#sd-go"); pg.wait_for_selector("#modal-back.show")
    check(pg.locator("#modal tbody tr").count() == 2, "review lists 2 recipients")
    pg.screenshot(path=str(OUT / "02-send-review.png"))
    pg.click("[data-x='1']"); pg.wait_for_selector("#ask-in")
    pg.fill("#ask-in", "wrong"); pg.click("[data-x='1']"); pg.wait_for_selector("#sd-banner.show")
    check("incorrect" in pg.inner_text("#sd-msg"), "wrong passphrase error")
    pg.click("#sd-go"); pg.wait_for_selector("#modal-back.show"); pg.click("[data-x='1']"); pg.wait_for_selector("#ask-in")
    pg.fill("#ask-in", "correct horse"); pg.click("[data-x='1']")
    pg.wait_for_function("document.querySelector('#sd-banner').dataset.kind === 'success'", timeout=5000)
    check("Explorer 1" in pg.inner_text("#sd-msg"), "success with explorer links")
    labels = pg.evaluate("window.__gb.mock.wallet.labels")
    check(labels.get("YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd", [""])[0] == "Alice", "recipient label saved to address book")

    # ── receive: request + QR ──────────────────────────────────────────
    nav("receive"); pg.wait_for_selector("#rc-new")
    pg.fill("#rc-label", "Bob"); pg.fill("#rc-amt", "3.25"); pg.fill("#rc-msg", "Invoice 7"); pg.click("#rc-new")
    pg.wait_for_selector("#rc-qr svg", timeout=3000)
    uri = pg.inner_text("#rc-uri")
    check(uri.startswith("globalboost:gb1") and "amount=3.25" in uri and "label=Bob" in uri and "message=Invoice%207" in uri, f"payment URI ({uri})")
    check(pg.locator("#rc-tab tbody tr.clickable").count() >= 1, "request saved in history")
    pg.screenshot(path=str(OUT / "03-receive-qr.png"))

    # ── transactions: filter, details, export ─────────────────────────────
    nav("transactions"); pg.wait_for_selector("#tx-body tr.clickable")
    pg.select_option("#tx-kind", "send"); pg.wait_for_timeout(150)
    check(all("Sent" in t for t in pg.locator("#tx-body tr td:nth-child(2)").all_inner_texts()), "type filter")
    pg.select_option("#tx-kind", ""); pg.locator("#tx-body tr.clickable").first.click(); pg.wait_for_selector("#modal-back.show")
    check("Transaction details" in pg.inner_text("#modal") and pg.locator("#modal [data-open]").count() == 2, "details with 2 explorer links")
    pg.screenshot(path=str(OUT / "04-tx-details.png"))
    pg.keyboard.press("Escape")
    pg.click("#tx-export"); pg.wait_for_timeout(200)
    saved = pg.evaluate("window.__gbSaved")
    check(saved and saved["fileName"].endswith(".csv") and saved["contents"].startswith("Confirmed,Date,Type"), "CSV export")

    # ── address book ─────────────────────────────────────────────────────
    nav("addressbook"); pg.wait_for_selector("#ab-body tr td")
    check("Alice" in pg.inner_text("#ab-body"), "address book lists contacts")
    pg.click("[data-p=receive]"); pg.wait_for_timeout(300)
    check("Mining payout" in pg.inner_text("#ab-body"), "receiving addresses tab")

    # ── sign / verify ────────────────────────────────────────────────────
    nav("signverify")
    pg.fill("#sg-addr", ADDR); pg.fill("#sg-msg", "hello"); pg.click("#sg-go"); pg.wait_for_selector("#ask-in")
    pg.fill("#ask-in", "pw"); pg.click("[data-x='1']"); pg.wait_for_timeout(400)
    sig = pg.input_value("#sg-out")
    check(sig.startswith("H"), "message signed")
    pg.fill("#vf-addr", ADDR); pg.fill("#vf-msg", "hello"); pg.fill("#vf-sig", sig); pg.click("#vf-go"); pg.wait_for_timeout(300)
    check("Valid" in pg.inner_text("#vf-status"), "signature verifies")

    # ── settings: PSBT controls, unit, text size, validation ──────────────
    nav("settings"); pg.click("[data-tab=wallet]"); pg.check("#o-psbt"); pg.check("#o-cc")
    pg.click("[data-tab=display]"); pg.select_option("#o-scale", "1.25"); pg.select_option("#o-unit", "mBSTY")
    pg.click("[data-tab=network]"); pg.fill("#o-proxy", "not a proxy"); pg.click("#st-save"); pg.wait_for_timeout(300)
    check(pg.locator("#st-banner.show").count() == 1 and "host:port" in pg.inner_text("#st-msg"), "settings validation")
    pg.fill("#o-proxy", "127.0.0.1:9050"); pg.click("#st-save"); pg.wait_for_timeout(500)
    s = pg.evaluate("window.__gb.store.get().settings")
    check(s["walletOpts"]["psbtControls"] and s["display"]["unit"] == "mBSTY" and s["node"]["proxy"] == "127.0.0.1:9050", "settings saved")
    check(abs(pg.evaluate("parseFloat(getComputedStyle(document.documentElement).zoom)") - 1.25) < 0.01, "text size applied")
    pg.screenshot(path=str(OUT / "07-settings.png"))
    nav("overview"); pg.wait_for_function("document.querySelector('#ov-total')?.textContent.includes('mBSTY')", timeout=6000)
    check("mBSTY" in pg.inner_text("#ov-total"), "unit applied on overview")

    # ── send: coin control + PSBT → PSBT page ─────────────────────────────
    nav("send"); pg.wait_for_selector("#sd-psbt")
    check(pg.locator("#sd-cc:not([hidden])").count() == 1, "coin control visible when enabled")
    pg.click("#sd-inputs"); pg.wait_for_selector("#modal input[data-k]")
    pg.locator("#modal input[data-k]").first.check(); pg.click("[data-x=ok]"); pg.wait_for_timeout(200)
    check("1 input(s) selected" in pg.inner_text("#sd-cc-sum"), "inputs selected")
    pg.fill(".recipient input[data-k=address]", "YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd"); pg.fill(".recipient input[data-k=amount]", "5")
    pg.click("#sd-psbt"); pg.wait_for_function("document.querySelector('#sd-banner').dataset.kind === 'success'", timeout=4000)
    pg.click("#sd-open"); pg.wait_for_selector("#ps-in"); pg.wait_for_timeout(200)
    check(pg.input_value("#ps-in").startswith("cHNidP8"), "PSBT carried to PSBT page")
    pg.click("#ps-inspect"); pg.wait_for_timeout(300)
    check("signer" in pg.inner_text("#ps-info"), "PSBT analysed")
    pg.click("#ps-sign"); pg.wait_for_selector("#ask-in"); pg.fill("#ask-in", "pw"); pg.click("[data-x='1']"); pg.wait_for_timeout(500)
    pg.click("#ps-send"); pg.wait_for_timeout(400)
    check("Broadcast" in pg.inner_text("#ps-info"), "PSBT signed and broadcast")

    # ── debug window ───────────────────────────────────────────────────────
    nav("debug"); pg.wait_for_timeout(400)
    check("Data directory" in pg.inner_text("#dbg"), "debug information")
    pg.click("[data-tab=console]"); pg.wait_for_selector("#con-on")
    pg.click("#con-on"); pg.wait_for_selector("#modal-back.show"); pg.click("[data-x='1']"); pg.wait_for_selector("#con-in")
    pg.fill("#con-in", "getblockcount"); pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
    check(pg.locator("#con-out").inner_text().strip().split("\n")[-1].strip().isdigit(), "console runs a command")
    pg.fill("#con-in", "dumpprivkey " + ADDR); pg.keyboard.press("Enter"); pg.wait_for_selector("#modal-back.show")
    check("Are you sure" in pg.inner_text("#modal"), "dangerous console command asks first")
    pg.click("[data-x='0']"); pg.wait_for_timeout(200)
    check("Cancelled" in pg.inner_text("#con-out"), "cancelled dangerous command")
    pg.screenshot(path=str(OUT / "08-debug-console.png"))
    pg.click("[data-tab=peers]"); pg.wait_for_selector("#dbg table")
    n0 = pg.locator("#dbg tbody tr").count()
    pg.locator("[data-ban]").first.click(); pg.wait_for_timeout(400)
    check("until" in pg.inner_text("#dbg"), "ban peer")
    pg.click("[data-tab=traffic]"); pg.wait_for_timeout(2300)
    check(pg.locator("#tr-c").count() == 1 and "total" in pg.inner_text("#tr-tot"), "traffic graph")

    # ── wallets ────────────────────────────────────────────────────────────
    nav("wallets"); pg.wait_for_selector("#wl-list table")
    pg.click("#wl-create"); pg.wait_for_selector("#cw-name")
    pg.fill("#cw-name", "savings"); pg.fill("#cw-p1", "long passphrase 1"); pg.fill("#cw-p2", "long passphrase 1"); pg.click("[data-x='1']")
    pg.wait_for_timeout(500)
    check("savings" in pg.inner_text("#wl-list") and pg.evaluate("window.__gb.store.get().settings.wallet") == "savings", "create wallet")
    pg.screenshot(path=str(OUT / "09-wallets.png"))

    # ── node warm-up (-28 "Loading block index…") shows as starting, not offline ──
    pg.evaluate("""async () => { const g = window.__gb; await g.invoke('node_stop'); g.mock.node.warmMs = 4500; await g.invoke('node_start'); g.mock.node.warmMs = 0; }""")
    pg.wait_for_function("document.querySelector('#sb-sync').textContent.includes('Loading block index')", timeout=6000)
    check("Node starting" in pg.inner_text("#node-label"), "warm-up shows 'Node starting' with the node's message")
    pg.wait_for_function("window.__gb.store.get().node.online", timeout=10000)
    check(True, "node comes online after warm-up")

    # ── wallet auto-load: last used → default → first on disk ─────────────
    pg.evaluate("""async () => { const g = window.__gb; await g.invoke('node_stop'); g.mock.wallet.wallets = []; g.mock.settings.wallet = 'cold'; await g.invoke('node_start'); }""")
    pg.wait_for_function("window.__gb.store.get().settings.wallet === 'cold'", timeout=8000)
    check(pg.evaluate("window.__gb.mock.wallet.wallets") == ["cold"], "auto-loads the last-used wallet after the node starts")
    check("cold" in pg.inner_text("#sb-wallet"), "status bar shows the auto-loaded wallet")
    pg.evaluate("""async () => { const g = window.__gb; await g.invoke('node_stop'); g.mock.wallet.wallets = []; g.mock.settings.wallet = 'gone'; await g.invoke('node_start'); }""")
    pg.wait_for_function("window.__gb.store.get().settings.wallet === 'main'", timeout=8000)
    check(pg.evaluate("window.__gb.mock.wallet.wallets") == ["main"], "falls back to the first wallet on disk")
    # no wallet at all → BSTY_Wallet is created, opened, and the user is offered encryption + backup
    pg.evaluate("""async () => { const g = window.__gb; await g.invoke('node_stop'); g.mock.wallet.wallets = []; g.mock.wallet.dir = []; await g.invoke('node_start'); }""")
    pg.wait_for_function("window.__gb.store.get().settings.wallet === 'BSTY_Wallet'", timeout=8000)
    check(pg.evaluate("window.__gb.mock.wallet.dir") == ["BSTY_Wallet"], "creates BSTY_Wallet when none exists")
    pg.wait_for_selector("#modal-back.show", timeout=5000)
    check("BSTY_Wallet" in pg.inner_text("#modal-back") and "back up" in pg.inner_text("#modal-back").lower(), "new-wallet prompt offers encrypt + backup")
    pg.screenshot(path=str(OUT / "13-wallet-created.png"))
    pg.click("[data-x=protect]"); pg.wait_for_timeout(400)
    check(pg.evaluate("location.hash") == "#wallets", "prompt opens the Wallets page")
    # rename it
    pg.wait_for_selector("[data-rename='BSTY_Wallet']"); pg.click("[data-rename='BSTY_Wallet']")
    pg.wait_for_selector("#ask-in"); pg.fill("#ask-in", "My BSTY"); pg.wait_for_timeout(450); pg.click("[data-x='1']")
    pg.wait_for_function("window.__gb.store.get().settings.wallet === 'My BSTY'", timeout=5000)
    pg.wait_for_timeout(300)
    check("My BSTY" in pg.inner_text("#wl-list") and "BSTY_Wallet" not in pg.inner_text("#wl-list"), "rename wallet")
    pg.click("#wl-create"); pg.wait_for_selector("#cw-name")
    check(pg.input_value("#cw-name") == "BSTY_Wallet", "create wallet suggests the default name")
    pg.click("[data-x='0']"); pg.wait_for_timeout(200)
    # auto-create off → just a clear message
    pg.evaluate("""async () => { const g = window.__gb; await g.invoke('node_stop'); g.mock.wallet.wallets = []; g.mock.wallet.dir = []; g.mock.settings.walletOpts.autoCreate = false; await g.invoke('node_start'); }""")
    pg.wait_for_function("document.querySelector('#sb-wallet').textContent.includes('no wallet open')", timeout=8000)
    nav("overview"); pg.wait_for_function("document.querySelector('#ov-banner.show') && document.querySelector('#ov-msg').textContent.includes('No wallet found')", timeout=8000)
    check(pg.locator("#ov-msg a[href='#wallets']").count() == 1, "no-wallet banner links to the Wallets page")
    pg.screenshot(path=str(OUT / "12-no-wallet.png"))
    pg.evaluate("""async () => { const g = window.__gb; g.mock.wallet.dir = ['main', 'cold']; g.mock.settings.walletOpts.autoCreate = true; await g.invoke('node_stop'); g.mock.settings.wallet = 'main'; await g.invoke('node_start'); }""")
    pg.wait_for_function("window.__gb.mock.wallet.wallets.includes('main')", timeout=8000)

    # ── a node is running but the app can't log in (cookie deleted) → no "start it", offer Restart ──
    pg.evaluate("Object.assign(window.__gb.mock.node, { online: false, managed: false, external: true })")
    nav("node"); pg.wait_for_function("!document.querySelector('#nd-restart').hidden", timeout=6000)
    check(pg.locator("#nd-start").is_hidden() and "already running" in pg.inner_text("#nd-msg"), "detects a running node it can't reach; no Start")
    check("can't connect" in pg.inner_text("#sb-sync"), "status bar explains the running node")
    pg.screenshot(path=str(OUT / "14-node-no-access.png"))
    pg.click("#nd-restart"); pg.wait_for_selector("#modal-back.show"); pg.click("[data-x='0']"); pg.wait_for_timeout(450)
    pg.click("#nd-restart"); pg.wait_for_selector("#modal-back.show"); pg.wait_for_timeout(450); pg.click("[data-x='1']")
    pg.wait_for_function("window.__gb.store.get().node.online", timeout=10000)
    check(pg.locator("#nd-restart").is_hidden(), "Restart node brings it back under the app's control")

    nav("node"); pg.wait_for_selector("#nd-diag")
    pg.evaluate("window.__copied = null; navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }")
    pg.click("#nd-diag"); pg.wait_for_timeout(300)
    check("GlobalBoost Desktop" in (pg.evaluate("window.__copied") or ""), "Copy diagnostics")

    # ── links page ───────────────────────────────────────────────────────
    nav("links")
    check(pg.locator(".link-card").count() == 13, "links page cards")
    pg.locator(".link-card:has-text('eIquidus')").click(); pg.wait_for_timeout(100)
    check("https://bstyexplorer.globalboost.info/" in pg.evaluate("window.__gbOpened"), "explorer link opens")
    pg.screenshot(path=str(OUT / "10-links.png"))

    # ── static animation fallback ─────────────────────────────────────────
    nav("mining"); pg.wait_for_selector("#anim"); pg.uncheck("#anim"); pg.wait_for_timeout(200)
    frames = pg.evaluate("""() => new Promise(r => { let n=0; const o=CanvasRenderingContext2D.prototype.clearRect; CanvasRenderingContext2D.prototype.clearRect=function(...a){n++;return o.apply(this,a)}; setTimeout(()=>{CanvasRenderingContext2D.prototype.clearRect=o; r(n)}, 800) })""")
    check(frames == 0, f"static mode draws no frames (got {frames})")

    check(not errors, f"no console errors: {errors[:3]}")
    b.close()

print(f"{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
