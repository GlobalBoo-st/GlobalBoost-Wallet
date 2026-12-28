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
    pg.click("[data-tab=home]"); pg.wait_for_function("document.querySelector('.extra .wait') && !document.querySelector('#h-ref .spin')")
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
    pg.click("[data-tab=inscriptions]"); pg.wait_for_selector(".empty")
    assert "No inscriptions" in pg.inner_text("#app")
    pg.evaluate("""window.__mock.spendable = 50000000; window.__mock.addInscriptions([{type:'image/png'},{type:'text/plain;charset=utf-8', text:'gm from BSTY'},{type:'application/json', text:'{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}'},{type:'audio/mpeg'},{type:'image/png', confirmations: 0}])""")
    pg.click("#i-ref"); pg.wait_for_function("document.querySelectorAll('.icard').length === 5")
    pg.wait_for_function("document.querySelectorAll('.icard img, .icard .ttext, .icard .ttype').length >= 4", timeout=8000)
    pg.wait_for_function("[...document.querySelectorAll('.imeta b')].some(b => b.textContent.startsWith('#2,00'))")
    assert "Confirming" in pg.inner_text(".igrid")
    shot("11-gallery")
    pg.locator(".icard:not(:has(.ibadge:not(.warn)))").first.click(); pg.wait_for_selector(".ibig"); shot("12-ins-detail")
    pg.click("#is-xfer"); pg.wait_for_selector("#x-to")
    pg.fill("#x-to", "Y" + "1"*33); pg.click("#x-next"); pg.wait_for_function("document.querySelector('#x-err').textContent.includes('GlobalBoost address')")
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
    # the border spark runs, and the switch under More turns it off and on (remembered)
    pg.click("[data-tab=settings]"); pg.wait_for_selector("#st-spark"); shot("14b-appearance")
    assert pg.evaluate("getComputedStyle(document.querySelector('.spark-run .spark-head')).animationName") == "spark-lap"
    pg.click("label[for=st-spark]"); pg.wait_for_function("document.body.classList.contains('no-spark') && localStorage.getItem('gb.spark') === '0'")
    pg.click("label[for=st-spark]"); pg.wait_for_function("!document.body.classList.contains('no-spark') && localStorage.getItem('gb.spark') === '1'")
    # Phones with animations off report reduced motion: the spark hides, the screen says so, and it can be shown anyway
    pg.emulate_media(reduced_motion="reduce"); pg.click("[data-tab=home]"); pg.click("[data-tab=settings]"); pg.wait_for_selector("#st-spark-force")
    assert pg.evaluate("getComputedStyle(document.querySelector('.spark-run')).display") == "none"
    shot("14d-spark-reduced")
    pg.click("label[for=st-spark-force]"); pg.wait_for_function("document.body.classList.contains('spark-force') && getComputedStyle(document.querySelector('.spark-run')).display !== 'none'")
    pg.click("label[for=st-spark-force]"); pg.wait_for_function("!document.body.classList.contains('spark-force')")
    pg.emulate_media(reduced_motion="no-preference"); pg.click("[data-tab=home]"); pg.click("[data-tab=settings]")
    assert pg.locator("#st-spark-force").count() == 0
    # Chain stats: supply, mining, activity, mempool, market, holders, blocks, coin facts; a touchable hash rate chart
    # Coins: what each holds; plain coins can be set aside (and payments then skip them)
    pg.evaluate("window.__mock.ins.push({ id: 'cd'.repeat(32) + 'i0', confirmations: 4, vault: false })")
    pg.click("#st-coins"); pg.wait_for_selector(".coinrow")
    assert pg.locator(".coinrow[data-k=stray]").count() >= 1 and pg.locator("[data-cvault]").count() >= 1, "stray inscription coin offers Move to vault"
    n_spend = pg.locator(".coinrow[data-k=spend]").count()
    pg.click(".coinrow[data-k=spend] [data-clock] >> nth=0"); pg.wait_for_selector(".coinrow[data-k=aside]")
    assert pg.locator(".coinrow[data-k=spend]").count() == n_spend - 1
    shot("14h-coins")
    pg.click(".coinrow[data-k=aside] [data-cunlock]"); pg.wait_for_function("!document.querySelector('.coinrow[data-k=aside]')")
    pg.evaluate("window.__mock.ins.pop()")
    pg.click("#co-back"); pg.wait_for_selector("#st-stats")
    pg.click("#st-stats"); pg.wait_for_selector(".net-plot svg"); pg.wait_for_selector(".distbar")
    txt = pg.inner_text("#app")
    for want in ["Market cap", "Next halving", "Block 630,000", "of about 30M BSTY mined", "Who holds BSTY", "Latest blocks", "Taproot", "Fees waiting", "24 hours"]:
        assert want in txt, want
    assert "latest" in pg.inner_text(".net-pick")
    pg.query_selector(".net-plot svg").scroll_into_view_if_needed()
    box = pg.query_selector(".net-plot svg").bounding_box(); pg.mouse.click(box["x"] + box["width"] * 0.3, box["y"] + 40)
    assert "latest" not in pg.inner_text(".net-pick")
    pg.evaluate("window.scrollTo(0, 0)"); shot("14c-stats")
    pg.screenshot(path=os.path.join(OUT, "14c-stats-full.png"), full_page=True)
    pg.click("#s-back"); pg.wait_for_selector("#st-net")
    # Network: node, software versions, the explorer's view, peers
    pg.click("#st-net"); pg.wait_for_selector(".peer")
    assert pg.locator(".peer").count() == 9 and pg.locator(".ver").count() == 3
    assert "Agrees with the explorer" in pg.inner_text("#app")
    pg.screenshot(path=os.path.join(OUT, "14e-network-full.png"), full_page=True)
    pg.click("#n-back"); pg.wait_for_selector("#st-net")
    # The wallet server can't give stats: both screens fall back to the public explorer
    pg.evaluate("window.__mock.fail.chain = true")
    pg.click("#st-stats"); pg.wait_for_selector(".distbar")
    txt = pg.inner_text("#app")
    for want in ["From the public GlobalBoost explorer (xplorer.globalboo.st)", "doesn\u2019t share network stats yet", "12.50 BSTY", "24,816,352 BSTY", "from difficulty", "Latest blocks", "614,366"]:
        assert want in txt, want
    assert "Counted from every unspent coin" not in txt and "Next halving" in txt
    pg.query_selector(".net-plot svg").scroll_into_view_if_needed(); assert "latest" in pg.inner_text(".net-pick")
    pg.evaluate("window.scrollTo(0, 0)"); shot("14f-stats-explorer")
    pg.click("#s-back"); pg.click("#st-net"); pg.wait_for_selector(".notice")
    assert pg.locator(".ver").count() == 2 and pg.locator(".peer").count() == 0
    shot("14g-network-explorer")
    pg.click("#n-back"); pg.wait_for_selector("#st-net")
    # neither source works: a clear message, no crash
    pg.evaluate("window.__mock.fail.explorer = true")
    pg.click("#st-stats"); pg.wait_for_selector(".distbar"); pg.click("#s-ref")
    pg.wait_for_function("document.getElementById('toast').textContent.includes('explorer')")
    assert pg.locator(".distbar").count() == 1  # keeps the last numbers it had
    pg.evaluate("window.__mock.fail.chain = false; window.__mock.fail.explorer = false")
    pg.click("#s-ref"); pg.wait_for_selector(".distbar")
    pg.click("#s-back"); pg.wait_for_selector("#st-net")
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

    # ---- 0.4 features
    GB2 = ("gb1q" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l" * 2)[:42]
    mock = lambda js: pg.evaluate(f"window.__mock.{js}")

    # hide balance (remembered), amounts masked in activity too
    pg.click("[data-tab=home]"); pg.wait_for_selector("#h-hide")
    pg.click("#h-hide"); pg.wait_for_selector("#h-hide[aria-pressed=true]")
    amt_txt = pg.inner_text(".balance .amount")
    assert "•" in amt_txt and not any(ch.isdigit() for ch in amt_txt), amt_txt
    assert all("•" in t for t in pg.eval_on_selector_all(".tx .amt", "els => els.map(e => e.textContent)"))
    shot("20-hidden-balance")
    assert pg.evaluate("localStorage.getItem('gb.hideBalance')") == "1"
    pg.click("[data-tab=receive]"); pg.click("[data-tab=home]"); pg.wait_for_selector("#h-hide[aria-pressed=true]")
    pg.click("#h-hide"); pg.wait_for_selector("#h-hide[aria-pressed=false]")
    assert any(ch.isdigit() for ch in pg.inner_text(".balance .amount"))

    # receive: ask for an amount
    pg.click("[data-tab=receive]"); pg.wait_for_selector("#r-qr svg")
    pg.click("#r-req"); pg.fill("#rq-amt", "abc"); pg.click("#rq-ok")
    assert "Enter an amount" in pg.inner_text("#rq-err")
    pg.fill("#rq-amt", "2.5"); pg.click("#rq-ok"); pg.wait_for_selector(".reqline")
    assert "Asking for" in pg.inner_text(".reqline") and "2.5" in pg.inner_text(".reqline")
    assert pg.inner_text("#r-req") == "Change amount"
    pg.wait_for_timeout(300); shot("21-request-amount")
    pg.click("#r-clear"); pg.wait_for_function("!document.querySelector('.reqline')")

    # send: scan a payment link (capital letters, as QR codes often are)
    pg.click("[data-tab=send]"); pg.wait_for_selector("#s-scan")
    mock(f"scan = 'globalboost:{GB.upper()}?amount=1.25'")
    pg.click("#s-scan"); pg.wait_for_function(f"document.querySelector('#s-to').value === '{GB}'")
    assert pg.input_value("#s-amt") == "1.25"
    # cancelled scan changes nothing and shows no error
    mock("scan = null"); pg.click("#s-scan"); pg.wait_for_timeout(300)
    assert pg.input_value("#s-to") == GB
    # camera refused: explain and offer settings
    mock("camera = 'denied'"); pg.click("#s-scan"); pg.wait_for_selector("#cam-set"); shot("22-camera-off")
    pg.click("#cam-set"); pg.wait_for_function("window.__mock.openedSettings === true"); mock("camera = 'granted'")
    # paste a payment link
    pg.fill("#s-to", ""); pg.fill("#s-amt", "")
    pg.evaluate(f"navigator.clipboard.writeText('bsty:{GB}?amount=0.25')")
    pg.click("#s-paste"); pg.wait_for_function(f"document.querySelector('#s-to').value === '{GB}'")
    assert pg.input_value("#s-amt") == "0.25"
    shot("23-send-tools")
    # send, then save the address as a contact
    pg.click("#s-review"); pg.wait_for_selector("#c-send"); pg.click("#c-send"); pg.wait_for_selector("#d-save")
    pg.click("#d-save"); pg.wait_for_selector("#ct-name")
    assert pg.input_value("#ct-addr") == GB
    pg.click("#ct-ok"); assert "Enter a name" in pg.inner_text("#ct-name-err")
    pg.fill("#ct-name", "  Alice  "); pg.click("#ct-ok"); pg.wait_for_selector("#d-save:disabled")
    assert "Saved" in pg.inner_text("#d-save")

    # pay a contact from the picker; the review names them
    pg.click("[data-tab=send]"); pg.fill("#s-to", ""); pg.click("#s-pick"); pg.wait_for_selector(".sheet [data-c]")
    shot("24-pick-contact")
    pg.click(f".sheet [data-c='{GB}']"); pg.wait_for_function(f"document.querySelector('#s-to').value === '{GB}'")
    assert "Alice" in pg.inner_text("#s-who")
    pg.fill("#s-amt", "0.05"); pg.click("#s-review"); pg.wait_for_selector("#c-send")
    assert "to Alice" in pg.inner_text(".sheet h2")
    pg.click(".sheet [data-x]"); pg.wait_for_timeout(300)

    # contacts screen: add (with checks), edit, delete, pay
    pg.click("[data-tab=settings]"); pg.click("#st-contacts"); pg.wait_for_selector("#c-add")
    assert pg.locator(".list.contacts [data-c]").count() == 1
    pg.click("#c-add"); pg.fill("#ct-name", "alice"); pg.fill("#ct-addr", GB2); pg.click("#ct-ok")
    pg.wait_for_function("document.querySelector('#ct-name-err').textContent.includes('already')")
    pg.fill("#ct-name", "Bob"); pg.fill("#ct-addr", "xyz"); pg.click("#ct-ok")
    pg.wait_for_function("document.querySelector('#ct-addr-err').textContent.length > 0")
    pg.fill("#ct-addr", GB2); pg.click("#ct-ok")
    pg.wait_for_function("document.querySelectorAll('.list.contacts [data-c]').length === 2")
    shot("25-contacts")
    pg.click(f"[data-c='{GB2}']"); pg.wait_for_selector("#cs-edit"); pg.wait_for_timeout(300); shot("26-contact")
    pg.click("#cs-edit"); pg.wait_for_selector("#ct-del"); pg.click("#ct-del")
    pg.wait_for_function("document.querySelectorAll('.list.contacts [data-c]').length === 1")
    pg.click(f"[data-c='{GB}']"); pg.click("#cs-pay"); pg.wait_for_selector("#s-to")
    assert pg.input_value("#s-to") == GB

    # ---- 0.5: inscription vault, gallery tools
    # inscriptions in the payment wallet: warned on Wallet, moved to the vault in one go
    pg.click("[data-tab=home]"); pg.wait_for_selector(".vaultnote [data-vault=move]")
    shot("30-stray-warning")
    pg.click(".vaultnote [data-vault=move]"); pg.wait_for_selector("#v-go"); pg.wait_for_timeout(300); shot("31-move-to-vault")
    assert "vault" in pg.inner_text(".sheet h2")
    pg.click("#v-go"); pg.wait_for_selector(".done .tick"); pg.click("#d-back")
    pg.wait_for_selector("#h-hide"); pg.wait_for_timeout(500)
    assert pg.locator("[data-vault=move]").count() == 0
    # BSTY sent to the vault by mistake: shown and moved back
    before = pg.evaluate("window.__mock.spendable")
    mock("inVault = 30000000"); pg.click("#h-ref"); pg.wait_for_selector("[data-vault=sweep]")
    pg.click("[data-vault=sweep]"); pg.wait_for_selector("#v-go"); assert "0.3" in pg.inner_text(".sheet h2")
    pg.click("#v-go"); pg.wait_for_selector(".done .tick"); pg.click("#d-back"); pg.wait_for_selector("#h-hide")
    pg.wait_for_timeout(500)
    assert pg.locator("[data-vault=sweep]").count() == 0 and pg.evaluate("window.__mock.spendable") > before

    # receive: BSTY or inscriptions (the vault address)
    pg.click("[data-tab=receive]"); pg.wait_for_selector("[data-rk=vault]")
    pg.click("[data-rk=vault]"); pg.wait_for_function("(document.querySelector('#r-addr').getAttribute('aria-label') || '').startsWith('gb1pvau')")
    assert "vault" in pg.inner_text("#r-copy").lower() and pg.locator("#r-req").count() == 0
    pg.wait_for_timeout(300); shot("32-receive-vault")
    pg.click("[data-rk=bsty]"); pg.wait_for_selector("#r-req")

    # gallery: filters, shared outputs, hiding, select and send several
    mock("addInscriptions([{type:'text/plain;charset=utf-8', text:'{\"p\":\"brc-20\",\"op\":\"transfer\",\"tick\":\"bst\",\"amt\":\"5\"}', vault:true}, {type:'image/png', vault:true, output:'ab'.repeat(32)}, {type:'image/png', vault:true, output:'ab'.repeat(32)}, {type:'application/pdf', vault:true}])")
    pg.click("[data-tab=inscriptions]"); pg.click("#i-ref"); pg.wait_for_selector("[data-f=other]")
    total = pg.locator(".icard").count()
    pg.click("[data-f=image]"); pg.wait_for_timeout(200)
    assert 0 < pg.locator(".icard").count() < total
    pg.click("[data-f=text]"); pg.wait_for_selector("[data-f=brc20]")
    pg.click("[data-f=brc20]"); pg.wait_for_function("document.querySelectorAll('.icard').length > 0 && document.querySelectorAll('.icard').length === Number(document.querySelector('[data-f=brc20] span').textContent)")
    assert pg.locator(".icard").count() < total
    shot("33-filter-brc20")
    ins = pg.evaluate("window.__mock.ins.map(i => ({id: i.id, type: i.type, output: i.output || '', conf: i.confirmations ?? 3}))")
    pdf = next(i["id"] for i in ins if i["type"] == "application/pdf")
    pair = [i["id"] for i in ins if i["output"] == "ab" * 32]
    pg.click("[data-f=other]"); pg.click(f"[data-ins='{pdf}']"); pg.wait_for_selector("#is-hide")
    assert "Your vault" in pg.inner_text(".sheet .kv")
    pg.click("#is-hide"); pg.wait_for_selector("[data-f=hidden]")
    assert pg.locator(f"[data-ins='{pdf}']").count() == 0 or pg.locator("[data-f=hidden][aria-pressed=true]").count() == 1
    pg.click("[data-f=all]"); pg.wait_for_timeout(200)
    assert pg.locator(f"[data-ins='{pdf}']").count() == 0
    pg.click("[data-f=hidden]"); pg.wait_for_selector(f"[data-ins='{pdf}']"); shot("34-hidden")
    pg.click("#i-sel"); pg.click(f"[data-ins='{pdf}']"); pg.click("#i-hide")
    pg.wait_for_function("!document.querySelector('[data-f=hidden]')")
    # a shared output is explained
    pg.click("[data-f=all]") if pg.locator("[data-f=all]").count() else None
    pg.click(f"[data-ins='{pair[0]}']"); pg.wait_for_selector("#is-xfer")
    assert "holds 2 inscriptions" in pg.inner_text(".sheet")
    pg.click(".scrim", position={"x": 10, "y": 10}); pg.wait_for_timeout(300)
    # select two and transfer them together; the partner on the shared output goes too
    count_before = pg.locator(".icard").count()
    pg.click("#i-sel"); pg.wait_for_selector(".igrid.selecting")
    pg.click(f"[data-ins='{pair[0]}']"); pg.click(f"[data-ins='{pdf}']")
    assert "2 selected" in pg.inner_text(".top h1") and "Transfer 2" in pg.inner_text("#i-send")
    shot("35-select")
    pg.click("#i-send"); pg.wait_for_selector("#x-to"); pg.fill("#x-to", GB); pg.click("#x-next"); pg.wait_for_selector("#x-go")
    pg.wait_for_timeout(300); shot("36-batch-review")
    assert "One more inscription moves too" in pg.inner_text(".sheet") and "2 inscriptions" in pg.inner_text(".sheet h2")
    pg.click("#x-go"); pg.wait_for_selector(".done .tick"); assert "inscriptions leave" in pg.inner_text(".done")
    pg.click("#d-back"); pg.wait_for_function(f"document.querySelectorAll('.icard').length === {count_before - 3}")
    # a non-taproot recipient gets a warning
    first = pg.locator(".icard:not(:has(.ibadge:not(.warn)))").first; first.click(); pg.click("#is-xfer"); pg.wait_for_selector("#x-to")
    pg.fill("#x-to", "gb1q" + ("qpzry9x8gf2tvdw0s3jn54khce6mua7l" * 2)[:38]); pg.click("#x-next"); pg.wait_for_selector("#x-go")
    assert "isn\u2019t a gb1p address" in pg.inner_text(".sheet")
    pg.click(".sheet [data-x]")

    # no sideways scrolling on a small phone
    pg.set_viewport_size({"width": 320, "height": 640})
    for tab in ["home", "send", "receive", "inscriptions", "settings", "contacts"]:
        if tab == "contacts": pg.click("#st-contacts")
        else: pg.click(f"[data-tab={tab}]")
        pg.wait_for_timeout(250)
        sw = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert sw <= 0, f"{tab} scrolls sideways by {sw}px at 320px"
    shot("19-small-phone")

    # remove wallet
    pg.click("[data-tab=settings]"); pg.click("#st-del"); pg.fill("#pw", "correct horse"); pg.click("#pw-ok")
    pg.wait_for_selector("#w-new")
    pg.set_viewport_size({"width": 390, "height": 844})

    # restore from 12 words: suggestions, paste-spread, bad word, bad checksum, success
    RW = "legal winner thank year wave sausage worth useful legal winner thank yellow".split()
    pg.click("#w-restore"); pg.wait_for_selector("#rw0")
    pg.fill("#rw0", "leg"); pg.wait_for_selector("#rs-sug [data-w=legal]")
    shot("27-restore-suggest")
    pg.click("#rs-sug [data-w=legal]"); pg.wait_for_function("document.activeElement.id === 'rw1'")
    assert pg.input_value("#rw0") == "legal"
    pg.fill("#rw1", " ".join(RW[1:])); pg.wait_for_function("document.querySelector('#rw11').value === 'yellow'")
    assert not pg.locator("#rs-go").is_disabled()
    pg.fill("#rw5", "zzzz"); pg.click("#rw6"); pg.wait_for_selector(".wordin li.bad")
    assert pg.locator("#rs-go").is_disabled()
    pg.fill("#rw5", RW[5]); pg.click("#rw6")
    pg.fill("#rw11", "legal"); pg.click("#rs-go")
    pg.wait_for_function("document.querySelector('#rs-err').textContent.includes('valid recovery phrase')")
    shot("28-restore-checksum")
    pg.fill("#rw11", "yellow"); pg.click("#rs-go"); pg.wait_for_selector("#p1")
    assert pg.inner_text("#p-ok") == "Restore wallet"
    pg.fill("#p1", "correct horse"); pg.fill("#p2", "correct horse"); pg.click("#p-ok")
    pg.wait_for_function("document.querySelector('.balance .amount') && document.querySelector('.balance .amount').textContent.startsWith('3')")
    shot("29-restored")
    b.close()

print("errors:", errs)
assert not errs, errs
print("PASS: Android wallet UI")
