"""Regression tests for the QA pass (UI team findings), run against the simulator.

   python -m http.server -d ui 8765 &   python tests/qa_test.py [url]
"""
import os
import shutil
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html"
fails, passes = [], 0


def check(cond, name):
    global passes
    if cond:
        passes += 1
    else:
        fails.append(name)
        print("FAIL", name)


with sync_playwright() as p:
    exe = os.environ.get("CHROME_PATH") or ("/usr/bin/google-chrome" if shutil.which("google-chrome") else None)
    b = p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else p.chromium.launch()
    pg = b.new_page(viewport={"width": 1440, "height": 960})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL)
    pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
    pg.evaluate("window.__gb.mock.setSpeed(4)")
    pg.evaluate("window.__gb.mock.node.blocks = window.__gb.mock.node.headers")
    pg.evaluate("window.__gb.sync.suppress(true)")
    # close the first-run welcome if it is up
    pg.wait_for_timeout(600)
    while pg.locator("#modal-back.show").count():
        pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
    go = lambda v: (pg.evaluate(f"location.hash = '{v}'"), pg.wait_for_timeout(300))
    util = "await import('./js/util.js')"

    # ── pure helpers ──────────────────────────────────────────────────
    r = pg.evaluate(f"(async () => {{ const u = {util}; return u.parseUri('globalboost:YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo?amount=1.5&message=a%3Db=c'); }})()")
    check(r.get("message") == "a=b=c" and r.get("amount") == "1.5", f"payment link: value may contain '=' ({r})")
    r = pg.evaluate(f"(async () => {{ const u = {util}; return u.parseUri('globalboost:YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo?label=%E0%A4%A'); }})()")
    check(bool(r.get("error")), "payment link: malformed %-escape reports an error instead of throwing")
    csv = pg.evaluate(f"(async () => {{ const u = {util}; return u.csv([['=HYPERLINK(1)', '-5.00000000', '@x', 'plain']], ['a','b','c','d']); }})()")
    row = csv.split("\r\n")[1]
    check(row.startswith("\"'=HYPERLINK(1)\"") and ",-5.00000000," in row and "\"'@x\"" in row and row.endswith(",plain"), f"CSV: formulas neutralised, numbers kept ({row!r})")

    # ── stacked dialogs ───────────────────────────────────────────────
    pg.evaluate(f"""(async () => {{ const u = {util};
      window.__m1 = u.modal('<h2>First</h2><button data-x=1>a</button>');
      window.__m2 = u.modal('<h2>Second</h2><button data-x=1>b</button>'); }})()""")
    pg.wait_for_timeout(100)
    check(pg.locator("#modal-back .modal").count() == 2 and pg.locator("#modal-back .modal:not([hidden]) h2").inner_text() == "Second", "a second dialog stacks on the first")
    check(pg.evaluate("document.getElementById('main').inert"), "page behind a dialog is inert")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(100)
    check(pg.locator("#modal-back .modal:not([hidden]) h2").inner_text() == "First", "Esc closes only the top dialog")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(100)
    check(pg.evaluate("(async () => [await window.__m1, await window.__m2])()") == [None, None], "both dialogs resolve")
    check(not pg.evaluate("document.getElementById('main').inert"), "page usable again after dialogs close")

    # ── toasts are capped ─────────────────────────────────────────────
    pg.evaluate(f"(async () => {{ const u = {util}; for (let i = 0; i < 12; i++) u.toast('note ' + i); }})()")
    check(pg.locator("#toasts .toast").count() <= 4, "at most 4 toasts on screen")
    pg.evaluate(f"(async () => {{ const u = {util}; for (let i = 0; i < 5; i++) u.toast('same'); }})()")
    check(pg.locator("#toasts .toast:has-text('same')").count() == 1, "identical toasts merge")

    # ── Settings: Ctrl+H keeps edits, validation, unsaved guard, patch save ──
    go("settings")
    pg.fill("#o-dbcache", "999")
    pg.keyboard.press("Control+h"); pg.wait_for_timeout(400)
    check(pg.input_value("#o-dbcache") == "999", "Ctrl+H doesn't wipe a half-filled form")
    pg.keyboard.press("Control+h"); pg.wait_for_timeout(300)
    pg.fill("#o-par", "-99"); pg.click("#st-save"); pg.wait_for_timeout(300)
    check("verification threads" in pg.inner_text("#st-banner"), "out-of-range script threads refused")
    pg.fill("#o-par", "0"); pg.fill("#o-dbcache", "4.5"); pg.click("#st-save"); pg.wait_for_timeout(300)
    check("Database cache" in pg.inner_text("#st-banner"), "fractional DB cache refused")
    pg.fill("#o-dbcache", "512")
    pg.evaluate("location.hash = 'send'"); pg.wait_for_timeout(300)
    check(pg.locator("#modal h2:has-text('Leave without saving')").count() == 1, "leaving Settings with edits asks first")
    pg.click("#modal [data-x='0']"); pg.wait_for_timeout(300)
    check(pg.evaluate("location.hash") == "#settings" and pg.input_value("#o-dbcache") == "512", "Cancel keeps the page and the edits")
    pg.keyboard.press("Control+b"); pg.wait_for_timeout(300)  # sidebar collapsed elsewhere
    pg.click("#st-save"); pg.wait_for_timeout(400)
    s = pg.evaluate("window.__gb.store.get().settings")
    check(s["node"]["dbcacheMb"] == 512 and s["display"]["sidebarCollapsed"] is True, "Save writes the edits without undoing the sidebar change")
    pg.keyboard.press("Control+b"); pg.wait_for_timeout(300)
    go("overview")
    check(pg.evaluate("location.hash") == "#overview", "no prompt once saved")

    # ── shortcuts don't fire while typing ────────────────────────────
    go("receive")
    pg.click("#rc-label"); pg.keyboard.press("Alt+2"); pg.wait_for_timeout(200)
    check(pg.evaluate("location.hash") == "#receive", "Alt+2 while typing stays on the page")

    # ── Send review can't be confirmed by a double Enter ─────────────
    go("send")
    pg.fill(".recipient input[data-k=address]", "YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd"); pg.fill(".recipient input[data-k=amount]", "1")
    pg.click("#sd-go"); pg.wait_for_selector("#modal h2:has-text('Review payment')")
    check(pg.evaluate("document.activeElement?.dataset?.x") == "0", "review dialog focuses Cancel")
    check(pg.locator("#modal [data-x='1']").is_disabled(), "Send button starts disabled")
    pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
    check(pg.locator("#modal-back.show").count() == 0 and pg.evaluate("document.querySelector('#sd-banner').dataset.kind") != "success", "Enter cancels instead of paying")
    pg.evaluate("const f = document.querySelector('#sd-form'); f.requestSubmit(); f.requestSubmit();"); pg.wait_for_timeout(600)
    check(pg.locator("#modal-back .modal").count() == 1, "double click opens one review dialog")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(200)

    # ── Transactions: keyboard opens details ─────────────────────────
    go("transactions")
    pg.wait_for_selector("#tx-body tr[data-i]")
    pg.focus("#tx-body tr[data-i]"); pg.keyboard.press("Enter")
    pg.wait_for_selector("#modal h2:has-text('Transaction details')", timeout=3000)
    check(True, "Enter on a transaction row opens details")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(200)

    # ── synced but offline is not "Ready" ─────────────────────────────
    pg.evaluate("window.__gb.mock.node.netOff = true")
    pg.wait_for_function("document.querySelector('#node-label').textContent.includes('Network off')", timeout=8000)
    check("network off" in pg.inner_text("#sb-sync"), "status bar says synced · network off")
    pg.evaluate("window.__gb.mock.node.netOff = false")

    # ── palette ranking ───────────────────────────────────────────────
    pg.keyboard.press("Control+k"); pg.keyboard.type("wal"); pg.wait_for_timeout(150)
    first = pg.locator(".palette li").first.inner_text()
    check("Wallets" in first, f"palette: 'wal' lists Wallets first ({first!r})")
    pg.keyboard.press("Tab"); pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
    check(pg.locator(".palette").count() == 0, "palette: Esc works after Tab")

    # ── rocket intro ──────────────────────────────────────────────────
    check(pg.locator(".intro").count() == 0, "intro is skipped under automation")
    pg2 = b.new_page(viewport={"width": 1100, "height": 720})
    pg2.goto(URL + ("&" if "?" in URL else "?") + "intro=1"); pg2.wait_for_timeout(1200)
    check(pg2.locator(".intro .coin3d .face").count() == 2 and pg2.locator(".intro-rocket svg").count() == 1, "intro shows the G coin on the rocket")
    pg2.keyboard.press("Space"); pg2.wait_for_timeout(600)
    check(pg2.locator(".intro").count() == 0, "any key skips the intro")
    pg2.close()

    # ── miner package ─────────────────────────────────────────────────
    pg.evaluate("window.__gb.mock.pack.installed = false; window.__gb.mock.pack.quarantine = true")
    go("overview"); go("mining"); pg.wait_for_timeout(300)
    check(pg.locator("#mpk").is_visible() and pg.locator("#start").is_disabled(), "no miner: install card shown, Start disabled")
    pg.click("#mpk-dl"); pg.wait_for_timeout(1600)
    check("antivirus removed" in pg.inner_text("#mpk-ptext") and pg.evaluate("document.querySelector('#mpk-av').open"), "quarantine explained with antivirus help open")
    pg.click("#mpk-sec"); pg.wait_for_timeout(100)
    check("windowsdefender://threat/" in pg.evaluate("window.__gbOpened || []"), "opens Windows Security")
    pg.evaluate("window.__gb.mock.pack.quarantine = false")
    pg.click("#mpk-dl"); pg.wait_for_timeout(1600)
    check(pg.locator("#mpk").is_hidden() and pg.locator("#mpk-ok").is_visible() and not pg.locator("#start").is_disabled(), "after install: card hidden, Start enabled")
    check(pg.locator("#binary option").count() > 2, "installed builds listed")
    pg.click("#mpk-rm"); pg.wait_for_selector("#modal h2:has-text('Remove the miner')"); pg.click("#modal [data-x='1']"); pg.wait_for_timeout(400)
    check(pg.locator("#mpk").is_visible(), "remove brings the install card back")
    pg.evaluate("window.__gb.mock.pack.installed = true")

    check(not errors, f"no page errors: {errors[:3]}")
    b.close()

print(f"{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
