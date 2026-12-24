"""Android wallet UI end to end against the browser stand-in (ui/mock.js), at phone size.

    python mobile/app/tests/ui_test.py http://127.0.0.1:8766/index.html [shots-dir]
"""
import os, sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8766/index.html"
OUT = sys.argv[2] if len(sys.argv) > 2 else "mobile-shots"
os.makedirs(OUT, exist_ok=True)
errs = []
GB = "gb1p" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l" * 2
GB = GB[:62]

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                        permissions=["clipboard-read", "clipboard-write"])
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.goto(URL)
    shot = lambda n: pg.screenshot(path=f"{OUT}/{n}.png")

    # welcome -> words -> verify -> password
    pg.wait_for_selector("#w-new"); shot("01-welcome")
    pg.click("#w-new"); pg.wait_for_selector(".words li")
    words = pg.eval_on_selector_all(".words li", "els => els.map(e => e.textContent)")
    assert len(words) == 12
    assert pg.locator("#w-next").is_disabled()
    shot("02-words")
    pg.check("#w-ok"); pg.click("#w-next")
    ids = pg.eval_on_selector_all("input[id^=v]", "els => els.map(e => e.id)")
    for i in ids: pg.fill("#" + i, "nope")
    pg.click("#v-ok"); assert pg.locator(".field.invalid").count() == 3
    for i in ids: pg.fill("#" + i, words[int(i[1:])])
    pg.click("#v-ok"); pg.wait_for_selector("#p1")
    pg.fill("#p1", "short"); pg.fill("#p2", "short"); pg.click("#p-ok")
    assert "8 characters" in pg.inner_text("#p-err")
    pg.fill("#p1", "correct horse"); pg.fill("#p2", "correct horsx"); pg.click("#p-ok")
    assert "match" in pg.inner_text("#p-err")
    pg.fill("#p2", "correct horse"); shot("03-password"); pg.click("#p-ok")

    # home
    pg.wait_for_selector(".balance .amount")
    pg.wait_for_function("!document.querySelector('#h-ref .spin')")
    assert not pg.locator("#tabs").is_hidden()
    assert "No activity" in pg.inner_text("#app")
    shot("04-home-empty")

    # receive
    pg.click("[data-tab=receive]"); pg.wait_for_function("document.querySelector('#r-addr').textContent.startsWith('gb1p')")
    a1 = pg.inner_text("#r-addr")
    assert pg.locator("#r-qr svg").count() == 1
    shot("05-receive")
    pg.click("#r-new"); pg.wait_for_function(f"document.querySelector('#r-addr').textContent.startsWith('gb1p') && document.querySelector('#r-addr').textContent !== '{a1}'")
    pg.click("#r-copy")

    # money arrives (pending), then confirms
    pg.evaluate("window.__mock.receive(250000000)")
    pg.click("[data-tab=home]"); pg.wait_for_function("document.querySelector('.pill.warn') && !document.querySelector('#h-ref .spin')")
    assert "confirming" in pg.inner_text(".balance")
    pg.evaluate("window.__mock.confirmNow = true"); pg.click("#h-ref")
    pg.wait_for_function("document.querySelector('.balance .amount').textContent.includes('2.5')")
    pg.wait_for_selector(".tx")
    shot("06-home-funded")
    pg.locator("[data-tx]").first.click(); pg.wait_for_selector(".sheet"); shot("07-tx"); pg.click("#t-open")
    assert any("xxplorer.globalboo.st/tx/" in u for u in pg.evaluate("window.__opened || []"))

    # send: validation, review, confirm
    pg.click("[data-tab=send]"); pg.wait_for_selector("#s-to")
    pg.wait_for_function("document.querySelector('[data-fee=normal] small').textContent.includes('sat/vB')")
    pg.click("#s-review"); assert "Enter the address" in pg.inner_text("#s-to-err")
    pg.fill("#s-to", "hello"); pg.click("#s-review"); assert "GlobalBoost address" in pg.inner_text("#s-to-err")
    pg.fill("#s-to", GB); pg.fill("#s-amt", "5"); pg.click("#s-review")
    pg.wait_for_function("document.querySelector('#s-amt-err').textContent.includes('Not enough')")
    pg.fill("#s-amt", "1.25"); pg.click("[data-fee=fast]"); shot("08-send"); pg.click("#s-review")
    pg.wait_for_selector("#c-send"); shot("09-confirm")
    assert "1.25" in pg.inner_text(".sheet")
    pg.click("#c-send"); pg.wait_for_selector(".done .tick"); shot("10-sent")
    pg.click("#d-home"); pg.wait_for_function("document.querySelectorAll('.tx').length === 2")

    # send max
    pg.click("[data-tab=send]"); pg.fill("#s-to", GB); pg.click("#s-max"); pg.click("#s-review")
    pg.wait_for_selector("#c-send"); pg.click("#c-send"); pg.wait_for_selector(".done .tick")
    assert pg.evaluate("window.__mock.spendable") == 0

    # inscriptions: empty, then a gallery, details, transfer
    pg.click("[data-tab=inscriptions]"); pg.wait_for_selector(".card.empty")
    assert "No inscriptions" in pg.inner_text("#app")
    pg.evaluate("""window.__mock.spendable = 50000000; window.__mock.addInscriptions([{type:'image/png'},{type:'text/plain;charset=utf-8', text:'gm from BSTY'},{type:'application/json', text:'{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}'},{type:'audio/mpeg'},{type:'image/png', confirmations: 0}])""")
    pg.click("#i-ref"); pg.wait_for_function("document.querySelectorAll('.icard').length === 5")
    pg.wait_for_function("document.querySelectorAll('.icard img, .icard .ttext, .icard .ttype').length >= 4", timeout=8000)
    pg.wait_for_function("[...document.querySelectorAll('.imeta b')].some(b => b.textContent.startsWith('#2,00'))")
    assert "Confirming" in pg.inner_text(".igrid")
    shot("11-gallery")
    pg.locator(".icard:not(:has(.ibadge))").first.click(); pg.wait_for_selector(".ibig"); shot("12-ins-detail")
    pg.click("#is-xfer"); pg.wait_for_selector("#x-to")
    pg.fill("#x-to", "Y" + "1"*33); pg.click("#x-next"); assert "gb1p" in pg.inner_text("#x-err")
    pg.fill("#x-to", GB); pg.click("[data-xfee=fast]"); shot("13-ins-transfer"); pg.click("#x-next")
    pg.wait_for_selector("#x-go"); shot("14-ins-confirm"); pg.click("#x-go")
    pg.wait_for_selector(".done .tick"); pg.click("#d-back")
    pg.wait_for_function("document.querySelectorAll('.icard').length === 4")
    # a confirming inscription can't be transferred yet
    pg.locator(".icard", has_text="Confirming").first.click(); pg.wait_for_selector("#is-xfer")
    assert pg.locator("#is-xfer").is_disabled(); pg.click(".scrim", position={"x": 10, "y": 10})

    # inscribe: text (BRC-20 mint) and a file; then a failed reveal and Finish
    pg.click("#i-new"); pg.wait_for_selector("[data-src=text]")
    pg.click("#n-review"); assert "Choose a file" in pg.inner_text("#n-err")
    pg.click("[data-src=text]"); pg.fill("#n-text", '{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}')
    shot("15-inscribe"); pg.click("#n-review"); pg.wait_for_selector("#n-agree")
    assert pg.locator("#n-go").is_disabled()
    shot("16-inscribe-review")
    pg.check("#n-agree"); pg.click("#n-go"); pg.wait_for_selector(".done .tick")
    shot("17-inscribed"); pg.click("#d-done")
    pg.wait_for_function("document.querySelectorAll('.icard').length === 5")
    pg.click("#i-new"); pg.click("[data-src=file]"); pg.wait_for_selector("#n-pick")
    pg.set_input_files("#n-file", files=[{"name": "rocket.png", "mimeType": "image/png", "buffer": bytes.fromhex("89504e470d0a1a0a") + bytes(500)}])
    pg.wait_for_selector(".ismall img"); pg.click("#n-review"); pg.wait_for_selector("#n-agree"); pg.check("#n-agree"); pg.click("#n-go")
    pg.wait_for_selector(".done .tick"); pg.click("#d-done"); pg.wait_for_function("document.querySelectorAll('.icard').length === 6")
    pg.click("#i-new"); pg.wait_for_selector("#n-pick")
    pg.set_input_files("#n-file", files=[{"name": "huge.png", "mimeType": "image/png", "buffer": bytes(390000)}])
    pg.wait_for_function("document.querySelector('#n-err').textContent.includes('389 KB')")
    pg.evaluate("window.__mock.fail.reveal = true")
    pg.click("[data-src=text]"); pg.fill("#n-text", "gm"); pg.click("#n-review"); pg.wait_for_selector("#n-agree"); pg.check("#n-agree"); pg.click("#n-go")
    pg.wait_for_selector("#i-finish"); shot("18-finish")
    pg.click("#i-finish"); pg.wait_for_selector(".done .tick"); pg.click("#d-done")
    pg.wait_for_function("!document.querySelector('#i-finish')")

    # markets (under More)
    pg.click("[data-tab=settings]"); pg.click("#st-mkt"); pg.wait_for_selector(".mkt"); shot("15-markets")
    assert pg.locator(".mkt").count() == 2
    pg.click("#m-back"); pg.wait_for_selector("#st-words")

    # settings: reveal words (wrong then right password), server, lock + unlock
    pg.click("[data-tab=settings]"); pg.click("#st-words"); pg.fill("#pw", "wrong"); pg.click("#pw-ok")
    pg.wait_for_selector("#toast.show")
    pg.click("#st-words"); pg.fill("#pw", "correct horse"); pg.click("#pw-ok"); pg.wait_for_selector(".sheet .words li")
    assert pg.locator(".sheet .words li").count() == 12
    shot("12-words-again"); pg.click(".sheet [data-x]")
    pg.click("#st-server"); pg.fill("#sv", "http://evil.example"); pg.click("#sv-ok"); pg.wait_for_function("document.querySelector('#sv-err').textContent.includes('https')")
    pg.click("#sv-reset")
    shot("13-settings")
    pg.click("#st-lock"); pg.wait_for_selector("#u-pw"); assert pg.locator("#tabs").is_hidden()
    pg.fill("#u-pw", "nope"); pg.click("#u-go"); pg.wait_for_function("document.querySelector('#u-err').textContent.length > 0")
    shot("14-locked")
    pg.fill("#u-pw", "correct horse"); pg.click("#u-go"); pg.wait_for_selector(".balance")

    # no sideways scrolling on a small phone
    pg.set_viewport_size({"width": 320, "height": 640})
    for tab in ["home", "send", "receive", "inscriptions", "settings"]:
        pg.click(f"[data-tab={tab}]"); pg.wait_for_timeout(250)
        sw = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert sw <= 0, f"{tab} scrolls sideways by {sw}px at 320px"
    shot("19-small-phone")

    # remove wallet
    pg.click("[data-tab=settings]"); pg.click("#st-del"); pg.fill("#pw", "correct horse"); pg.click("#pw-ok")
    pg.wait_for_selector("#w-new")
    b.close()

print("errors:", errs)
assert not errs, errs
print("PASS: Android wallet UI")
