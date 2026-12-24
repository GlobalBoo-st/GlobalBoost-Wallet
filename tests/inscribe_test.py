"""Inscribe wizard end to end against the browser simulator (ui/js/mock.js).

    python tests/inscribe_test.py http://127.0.0.1:8765/index.html [shots-dir]
"""
import os, sys
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html"
OUT = sys.argv[2] if len(sys.argv) > 2 else "inscribe-shots"
os.makedirs(OUT, exist_ok=True)
errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 1320, "height": 860})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.add_init_script("localStorage.setItem('gb-intro','off')")
        pg.goto(URL)
        pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
        pg.evaluate("window.__gb.mock.setSpeed(4)")
        pg.evaluate("location.hash = 'inscribe'")
        pg.wait_for_selector("#in-create", timeout=5000)
        pg.screenshot(path=f"{OUT}/1-wallet.png")
        pg.click("#in-create"); pg.wait_for_selector(".in-words li")
        words = pg.eval_on_selector_all(".in-words li span", "els => els.map(e => e.textContent)")
        assert len(words) == 12, words
        pg.screenshot(path=f"{OUT}/2-words.png")
        pg.check("#in-wrote"); pg.click("#in-verify")
        # wrong first, then right
        ids = pg.eval_on_selector_all(".in-verify input", "els => els.map(e => e.id)")
        for i in ids: pg.fill("#" + i, "wrong")
        pg.click("#in-ok"); assert pg.locator(".field.invalid").count() == 3
        pg.screenshot(path=f"{OUT}/3-verify.png")
        for i in ids: pg.fill("#" + i, words[int(i[4:])])
        pg.click("#in-ok")
        pg.wait_for_selector("#in-move", timeout=5000)
        pg.wait_for_function("document.querySelector('#in-addr') && document.querySelector('#in-addr').textContent.startsWith('gb1p')", timeout=5000)
        pg.screenshot(path=f"{OUT}/4-fund.png")
        pg.fill("#in-amt", "5"); pg.click("#in-move")
        pg.wait_for_selector(".modal button.primary, .modal [data-x='1'], .modal .btn.primary", timeout=3000)
        pg.locator(".modal .btn.primary").last.click()
        pg.wait_for_selector("#ul-pass", timeout=3000); pg.fill("#ul-pass", "secret"); pg.click("#ul-go")
        pg.wait_for_selector("#in-fs .gwait", timeout=4000)
        pg.screenshot(path=f"{OUT}/5-pending.png")
        pg.evaluate("window.__gb.mock.ord.confirmAt = 0")
        pg.locator("#in-ref").click()
        pg.wait_for_function("!document.querySelector('#in-next').disabled", timeout=6000)
        pg.screenshot(path=f"{OUT}/6-funded.png")
        pg.click("#in-next"); pg.wait_for_selector("#in-pick")
        pg.screenshot(path=f"{OUT}/7-choose.png")
        pg.click("#in-pick"); pg.wait_for_selector(".in-preview img")
        pg.screenshot(path=f"{OUT}/8-picked.png")
        pg.click("#in-next"); pg.wait_for_selector("#in-agree")
        pg.wait_for_selector(".in-costs", timeout=6000)
        assert pg.locator("#in-go").is_disabled()
        pg.check("#in-agree"); assert not pg.locator("#in-go").is_disabled()
        pg.screenshot(path=f"{OUT}/9-review.png")
        pg.click("#in-go"); pg.wait_for_selector(".in-done", timeout=8000)
        pg.wait_for_function("document.querySelectorAll('#in-list [data-send]').length === 1", timeout=6000)
        pg.screenshot(path=f"{OUT}/10-done.png", full_page=True)
        pg.click("#in-view")
        opened = pg.evaluate("window.__gbOpened || []")
        assert any("ordinals.globalboo.st/inscription/" in u for u in opened), opened
        # text path
        pg.click("#in-again"); pg.wait_for_selector("[data-src='text']")
        pg.click("[data-src='text']"); pg.fill("#in-text", '{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}')
        pg.click("#in-next"); pg.wait_for_selector(".in-costs", timeout=6000)
        pg.click("input[value='custom']"); pg.fill("#in-cfee", "0"); pg.wait_for_timeout(700)
        assert "between 1 and 1000" in pg.inner_text("#in-cost")
        pg.fill("#in-cfee", "3"); pg.wait_for_selector(".in-costs", timeout=6000)
        pg.check("#in-agree"); pg.click("#in-go"); pg.wait_for_selector(".in-done", timeout=8000)
        # send dialog
        pg.wait_for_function("document.querySelectorAll('#in-list [data-send]').length === 2", timeout=6000)
        pg.locator("#in-list [data-send]").first.click()
        pg.wait_for_selector("#xf-to")
        pg.fill("#xf-to", "Y123"); pg.click("#xf-next"); assert "gb1p" in pg.inner_text("#xf-err")
        pg.fill("#xf-to", "gb1p" + "z"*58); pg.click("#xf-next")
        pg.wait_for_selector("#xf-go", timeout=4000); pg.click("#xf-go")
        pg.wait_for_selector(".xfer-done", timeout=5000); pg.click(".modal [data-x='1']")
        pg.wait_for_function("document.querySelectorAll('#in-list [data-send]').length === 1", timeout=6000)
        # narrow window
        pg.set_viewport_size({"width": 960, "height": 700}); pg.wait_for_timeout(300)
        sw = pg.evaluate("document.querySelector('#main').scrollWidth - document.querySelector('#main').clientWidth")
        pg.screenshot(path=f"{OUT}/11-narrow.png")
        print("horizontal overflow px:", sw)
        # leaving and returning: picks up existing wallet, goes to Choose
        pg.evaluate("location.hash='overview'"); pg.wait_for_timeout(300); pg.evaluate("location.hash='inscribe'")
        pg.wait_for_selector("[data-src]", timeout=6000)
        print("resume step ok")
        assert sw <= 0, f"page scrolls sideways by {sw}px"
        b.close()
finally:
    pass
print("errors:", errs)
assert not errs, errs
print("PASS: inscribe wizard")
