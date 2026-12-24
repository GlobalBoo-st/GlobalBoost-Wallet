"""Inscriptions gallery and wallet-to-wallet transfer, against the browser simulator.

    python tests/inscriptions_test.py http://127.0.0.1:8765/index.html [shots-dir]
"""
import os, sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html"
OUT = sys.argv[2] if len(sys.argv) > 2 else "inscriptions-shots"
os.makedirs(OUT, exist_ok=True)
errs = []

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1320, "height": 900})
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.add_init_script("localStorage.setItem('gb-intro','off')")
    pg.goto(URL)
    pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
    pg.evaluate("window.__gb.mock.setSpeed(4)")

    # empty state before the wallet exists
    pg.evaluate("location.hash = 'inscriptions'")
    pg.wait_for_selector("#ins-go", timeout=5000)

    # seed an inscriptions wallet with 7 inscriptions of different kinds
    pg.evaluate("""() => {
      const o = window.__gb.mock.ord; o.exists = true; o.sats = 5e8;
      const hex = (n) => Array.from({length: n}, () => '0123456789abcdef'[Math.random()*16|0]).join('');
      const kinds = ['image/png','image/png','text/plain;charset=utf-8','application/json','image/webp','audio/mpeg','image/png'];
      kinds.forEach((t, i) => { const id = hex(64) + 'i0'; o.items.push(id); o.meta[id] = { type: t, number: 1000 + i, text: t.includes('json') ? '{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}' : 'gm from BSTY' }; });
    }""")
    pg.evaluate("location.hash = 'overview'"); pg.wait_for_timeout(200); pg.evaluate("location.hash = 'inscriptions'")
    pg.wait_for_function("document.querySelectorAll('.ins-card').length === 7", timeout=8000)
    pg.evaluate("document.querySelector('#main').scrollTo(0, 99999)")
    pg.wait_for_function("document.querySelectorAll('.ins-card img, .ins-card .ins-text, .ins-card .ins-type').length === 7", timeout=8000)
    pg.evaluate("document.querySelector('#main').scrollTo(0, 0)")
    pg.wait_for_function("document.querySelector('#ins-addr') && document.querySelector('#ins-addr').textContent.startsWith('gb1p')", timeout=5000)
    assert pg.inner_text(".ins-count").strip() == "7"
    pg.screenshot(path=f"{OUT}/1-gallery.png")

    # filters and search
    pg.click("[data-f='image']"); assert pg.locator(".ins-card").count() == 4
    pg.click("[data-f='text']"); assert pg.locator(".ins-card").count() == 2
    pg.click("[data-f='other']"); assert pg.locator(".ins-card").count() == 1
    pg.click("[data-f='all']"); pg.fill("#ins-q", "#1,003"); assert pg.locator(".ins-card").count() == 1
    pg.fill("#ins-q", "")

    # detail
    pg.locator(".ins-card [data-open]").first.click()
    pg.wait_for_selector(".ins-detail")
    pg.screenshot(path=f"{OUT}/2-detail.png")
    pg.click("#ind-xfer")

    # transfer: validation, everyday-wallet guard, address book, review, send
    pg.wait_for_selector("#xf-to")
    pg.fill("#xf-to", "Y" + "1" * 33); pg.click("#xf-next")
    assert "gb1p" in pg.inner_text("#xf-err")
    pg.wait_for_selector("#xf-book", timeout=4000)
    pg.select_option("#xf-book", index=1)
    assert pg.input_value("#xf-to").startswith("gb1p")
    pg.screenshot(path=f"{OUT}/3-transfer.png")
    pg.click("#xf-next"); pg.wait_for_selector("#xf-go", timeout=4000)
    pg.screenshot(path=f"{OUT}/4-review.png")
    pg.click("#xf-go"); pg.wait_for_selector(".xfer-done", timeout=5000)
    pg.screenshot(path=f"{OUT}/5-sent.png")
    pg.click(".modal [data-x='1']")
    pg.wait_for_function("document.querySelectorAll('.ins-card').length === 6", timeout=40000)

    # transfer from the card button, to our own receive address (allowed, with a note)
    own = pg.inner_text("#ins-addr").strip()
    pg.locator(".ins-card [data-xfer]").first.click()
    pg.wait_for_selector("#xf-to"); pg.fill("#xf-to", own); pg.click("#xf-next")
    pg.wait_for_selector("#xf-go", timeout=4000)
    assert "own receive address" in pg.inner_text(".modal")
    pg.click("#xf-back"); pg.click(".modal [data-x='0']")

    # narrow window
    pg.set_viewport_size({"width": 960, "height": 760}); pg.wait_for_timeout(300)
    sw = pg.evaluate("document.querySelector('#main').scrollWidth - document.querySelector('#main').clientWidth")
    pg.screenshot(path=f"{OUT}/6-narrow.png")
    assert sw <= 0, f"page scrolls sideways by {sw}px"

    # the Inscribe page links to the gallery
    pg.evaluate("location.hash = 'inscribe'")
    pg.wait_for_selector("a[href='#inscriptions']", timeout=8000)
    b.close()

print("errors:", errs)
assert not errs, errs
print("PASS: inscriptions gallery and transfer")
