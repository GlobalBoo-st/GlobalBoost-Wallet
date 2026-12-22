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
    first = pg.locator(".palette li[role=option]").first.inner_text()
    check("Wallets" in first, f"palette: 'wal' lists Wallets first ({first!r})")
    pg.keyboard.press("Tab"); pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
    check(pg.locator(".palette").count() == 0, "palette: Esc works after Tab")

    # ── rocket intro ──────────────────────────────────────────────────
    check(pg.locator(".intro").count() == 0, "intro is skipped under automation")
    # run the intro under the app's real Content-Security-Policy (as in the Tauri build)
    import json as _json, pathlib as _pl
    csp = _json.loads((_pl.Path(__file__).resolve().parent.parent / "src-tauri/tauri.conf.json").read_text())["app"]["security"]["csp"]
    pg2 = b.new_page(viewport={"width": 1100, "height": 720})
    csp_errors = []
    pg2.on("console", lambda m: ("Content Security Policy" in m.text or "Refused to" in m.text) and csp_errors.append(m.text))
    pg2.on("requestfailed", lambda r: csp_errors.append("failed " + r.url))
    pg2.on("response", lambda r: r.status >= 400 and csp_errors.append(f"{r.status} {r.url}"))
    def _with_csp(route):
        resp = route.fetch()
        route.fulfill(response=resp, headers={**resp.headers, "content-security-policy": csp})
    pg2.route("**/index.html*", _with_csp)
    pg2.goto(URL + ("&" if "?" in URL else "?") + "intro=1"); pg2.wait_for_timeout(1500)
    check(pg2.locator(".intro .coin3d .face").count() == 2 and pg2.locator(".intro-rocket svg").count() == 1, "intro shows the G coin on the rocket")
    imgs = pg2.evaluate("[...document.querySelectorAll('.intro .coin-logo')].map(i => [i.complete, i.naturalWidth])")
    check(len(imgs) == 2 and all(c and w > 0 for c, w in imgs), f"coin logo image loads under the app CSP ({imgs})")
    check(not [e for e in csp_errors if "intro" in e or "logo" in e or "Refused" in e], f"no CSP or missing-file errors in the intro ({csp_errors[:3]})")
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

    # ── mining schedule ───────────────────────────────────────────────
    pg.evaluate("window.__gb.mock.pack.installed = true")
    pg.evaluate("window.__gb.invoke('miner_stop')")
    go("schedule")
    check(pg.locator("#sch-week li.sch-row").count() == 7 and pg.inner_text("#sch-week").count("No windows yet") == 0 and "No windows yet" in pg.inner_text("#sch-editor"), "schedule: week grid plus one empty-state message")
    pg.click("[data-tpl=work]"); pg.wait_for_timeout(200)
    check(pg.locator(".sch-bar").count() == 5, "Work hours template draws Mon–Fri bars")
    check(pg.input_value("#se-name") == "Work hours, light", "new window opens in the editor")
    # keyboard on the start thumb: Right = +15 min, Shift+Right = +1 h
    pg.focus("#se-t0"); pg.keyboard.press("ArrowRight"); pg.keyboard.press("Shift+ArrowRight")
    check(pg.get_attribute("#se-t0", "aria-valuetext") in ("10:15 AM", "10:15"), f"start slider keyboard steps ({pg.get_attribute('#se-t0','aria-valuetext')})")
    check("10:15 → 17:00" in pg.inner_text("#se-readout"), "readout follows the slider")
    pg.focus("#se-t1"); pg.keyboard.press("Home")
    check("next day" in pg.inner_text("#se-readout"), "end before start crosses midnight")
    pg.focus("#se-t1"); pg.keyboard.press("End"); pg.wait_for_timeout(100)
    # days: clear all → error, Weekdays preset fixes it
    for d in ["1","2","3","4","5"]: pg.click(f".sch-day[data-d='{d}']")
    check("Pick at least one day" in pg.inner_text("#sch-editor"), f"no days: inline error ({[pg.get_attribute(f'.sch-day[data-d=\'{d}\']','aria-pressed') for d in '12345']} {pg.inner_text('#se-days-err')!r} {pg.evaluate('window.__gb.store.get().settings.schedule.windows.length')})")
    pg.click("[data-days='1,2,3,4,5']"); pg.wait_for_timeout(100)
    check("Pick at least one day" not in pg.inner_text("#sch-editor"), "Weekdays preset fills the days")
    pg.fill("#se-thr", "8"); pg.dispatch_event("#se-thr", "input")
    check("Uses every thread" in pg.inner_text("#se-cpu"), "all threads warns")
    pg.fill("#se-thr", "3"); pg.dispatch_event("#se-thr", "input")
    # without a payout address the switch refuses (mining isn't set up yet)
    pg.click("#sch-on"); pg.wait_for_timeout(400)
    check(pg.evaluate("window.__gb.store.get().settings.schedule.enabled") is False and "Finish mining setup" in pg.inner_text(".toasts"), "schedule won't turn on before mining is set up")
    pg.evaluate("(async () => { const st = window.__gb.store.get().settings; const n = { ...st, miner: { ...st.miner, payoutAddress: 'YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo' } }; await window.__gb.invoke('settings_set', { settings: n }); window.__gb.store.set({ settings: n }); })()")
    pg.wait_for_timeout(200)
    pg.click("#sch-on"); pg.wait_for_timeout(900)
    s = pg.evaluate("window.__gb.store.get().settings.schedule")
    check(s["enabled"] and s["windows"][0]["threads"] == 3 and s["windows"][0]["start"] == "10:15", f"auto-saved ({s['windows'][0]})")
    # the simulator runs the schedule: Monday 12:00 is inside the window
    # (an earlier tick may have failed before the address was set: retry now)
    pg.evaluate("window.__gb.mock.sched.clock = 1*1440 + 12*60; window.__gb.invoke('schedule_resume')")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=6000)
    check(pg.evaluate("window.__gb.mock.sched.byScheduler"), "schedule starts the miner")
    pg.evaluate("window.__gb.mock.sched.clock = 1*1440 + 8*60; window.__gb.mock.schedTick()")  # window is 10:15–24:00
    pg.wait_for_function("!window.__gb.store.get().miner.running", timeout=6000)
    check(True, "schedule stops the miner outside its windows")
    # a manual start overrides until the next change
    pg.evaluate("window.__gb.mock.sched.clock = 1*1440 + 12*60; window.__gb.mock.schedTick()")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=6000)
    pg.evaluate("window.__gb.invoke('miner_stop')"); pg.wait_for_timeout(300)
    pg.evaluate("window.__gb.mock.schedTick()"); pg.wait_for_timeout(300)
    check(not pg.evaluate("window.__gb.store.get().miner.running"), "manual stop isn't undone by the schedule")
    go("overview"); go("schedule"); pg.wait_for_timeout(500)
    check("Manual override" in pg.inner_text("#sch-status") and pg.locator("#sch-resume").is_visible(), "override shown with Resume schedule now")
    pg.click("#sch-resume"); pg.wait_for_function("window.__gb.store.get().miner.running", timeout=6000)
    check(True, "Resume schedule now restarts per schedule")
    pg.evaluate("window.__gb.invoke('miner_stop')")
    # duplicate gets its own id and stays editable
    pg.click("#se-dup"); pg.wait_for_timeout(200)
    pg.wait_for_timeout(800)
    ids = pg.evaluate("window.__gb.store.get().settings.schedule.windows.map(w => w.id)")
    check(len(ids) == 2 and all(ids) and ids[0] != ids[1], f"duplicate gets a new id ({ids})")
    check(pg.input_value("#se-name").endswith("(copy)"), "duplicate opens in the editor")
    check(pg.locator("#se-thr").bounding_box()["y"] - pg.locator("label[for=se-thr]").bounding_box()["y"] < 60, "threads slider sits right under its label")
    pg.click("#se-del"); pg.wait_for_selector("#modal h2:has-text('Delete')"); pg.click("#modal [data-x='1']"); pg.wait_for_timeout(200)
    pg.evaluate("document.querySelector('#sch-undo').hidden = true")
    pg.click(".sch-bar >> nth=0"); pg.wait_for_timeout(100)
    # delete + undo
    pg.click("#se-del"); pg.wait_for_selector("#modal h2:has-text('Delete')"); pg.click("#modal [data-x='1']"); pg.wait_for_timeout(200)
    check(pg.locator(".sch-bar").count() == 0 and pg.locator("#sch-undo").is_visible(), "delete leaves an Undo")
    pg.click("#sch-undo-btn"); pg.wait_for_timeout(200)
    check(pg.locator(".sch-bar").count() == 5, "Undo restores the window")
    # overlap is flagged
    pg.click("[data-tpl=night]"); pg.click(".sch-bar >> nth=0"); pg.wait_for_timeout(100)
    pg.click("[data-tpl=weekend]"); pg.wait_for_timeout(200)
    check(pg.locator(".sch-ov").count() > 0 and pg.locator("#se-ov").is_visible(), "overlaps are hatched and explained")
    pg.click("#sch-on"); pg.wait_for_timeout(900)
    pg.evaluate("window.__gb.mock.sched.clock = null")

    # ── quick setup: two questions, then download + address + start ──
    pg.evaluate("window.__gb.invoke('miner_stop')"); pg.wait_for_timeout(300)
    pg.evaluate("(async () => { const st = window.__gb.store.get().settings; const n = { ...st, miner: { ...st.miner, payoutAddress: '' } }; await window.__gb.invoke('settings_set', { settings: n }); window.__gb.store.set({ settings: n }); })()"); pg.wait_for_timeout(200)
    pg.evaluate("window.__gb.mock.pack.installed = false; window.__gb.quickSetup(); 0"); pg.wait_for_timeout(300)
    top = "#modal-back .modal:not([hidden])"
    check("Mine BSTY automatically?" in pg.inner_text(top), "quick setup asks about mining first")
    pg.click(f"{top} [data-x='0']"); pg.wait_for_timeout(400)
    s = pg.evaluate("window.__gb.store.get().settings")
    check(s["quickSetupDone"] and not s["autoMine"] and not pg.evaluate("window.__gb.store.get().miner.running"), "'Not now' changes nothing and isn't asked again")
    pg.evaluate("window.__gb.quickSetup(); 0"); pg.wait_for_timeout(300)
    pg.click(f"{top} [data-x='1']"); pg.wait_for_timeout(300)
    check("How many CPU threads" in pg.inner_text(top), "second question: threads")
    pg.click(f"{top} [data-x='back']"); pg.wait_for_timeout(300)
    check("Mine BSTY automatically?" in pg.inner_text(top), "Back returns to the first question")
    pg.click(f"{top} [data-x='1']"); pg.wait_for_timeout(300)
    pg.fill(f"{top} #qs-thr", "3"); pg.dispatch_event(f"{top} #qs-thr", "input")
    check("3 of 8 threads" in pg.inner_text(f"{top} #qs-hint"), "threads slider shows the CPU share")
    pg.evaluate("window.__gb.mock.wallet.keypoolEmpty = true")  # an older locked wallet that needs its passphrase
    pg.click(f"{top} [data-x='go']")
    # the rolling-coin wait shows while a step is busy
    pg.wait_for_selector("#qs-wait .gwait-coin", state="attached", timeout=8000)
    check(pg.locator("#qs-wait .gwait-hole").count() == 3, "progress dialog shows the rolling G coin while waiting")
    # existing wallets are found and offered
    pg.wait_for_function("document.querySelector('#modal-back .modal:not([hidden]) .qs-wallets')", timeout=15000)
    txt = pg.inner_text(top)
    check("We found existing wallets" in txt and "main" in txt and "cold" in txt and "Create a new wallet" in txt, "setup lists the existing wallets and a 'new wallet' choice")
    check("locked" in txt and "BSTY" in txt, "each open wallet shows its lock state and balance")
    check(pg.is_checked(f"{top} input[value='w:main']"), "the open, active wallet is picked by default")
    pg.check(f"{top} input[value='w:cold']"); pg.click(f"{top} [data-x='1']")
    # it's locked and out of keys: the unlock dialog asks for the passphrase
    pg.wait_for_selector(f"{top} #ul-pass", timeout=10000)
    check("Unlock “cold”" in pg.inner_text(f"{top} h2"), "a locked wallet asks for its passphrase to make the address")
    check(pg.locator(f"{top} #qs-exist-sel option").count() > 0, "offers an existing address instead (no passphrase)")
    pg.click(f"{top} #ul-show"); check(pg.get_attribute(f"{top} #ul-pass", "type") == "text", "Show reveals the passphrase")
    pg.fill(f"{top} #ul-pass", "wrong"); pg.press(f"{top} #ul-pass", "Enter")
    pg.wait_for_function("(document.querySelector('#ul-err')?.textContent || '').includes('isn')", timeout=5000)
    check(True, "a wrong passphrase says so and keeps the dialog open")
    pg.fill(f"{top} #ul-pass", "correct horse"); pg.click(f"{top} #ul-go")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=15000); pg.wait_for_timeout(500)
    check(pg.evaluate("window.__gb.store.get().settings.wallet") == "cold", "the chosen wallet becomes the active one")
    check(pg.evaluate("window.__gb.mock.wallet.unlockedUntil") == 0, "the wallet is locked again right after")
    pg.evaluate("window.__gb.mock.wallet.keypoolEmpty = false")
    s = pg.evaluate("window.__gb.store.get().settings")
    check(s["autoMine"] and s["miner"]["threads"] == 3 and s["miner"]["payoutAddress"] and s["miner"]["preset"] == "zpool", f"answers saved, address created ({s['miner']['payoutAddress']})")
    check(pg.evaluate("window.__gb.mock.pack.installed"), "miner downloaded automatically")
    check(pg.locator(f"{top} .qs-s.done").count() == 4 and "mining BSTY" in pg.inner_text(f"{top} h2"), "all four setup steps done")
    check(pg.evaluate("window.__gb.store.get().miner.config?.threads ?? 3") == 3, "miner started with the chosen threads")
    pg.click(f"{top} [data-x='1']"); pg.wait_for_timeout(200)
    # next launch: mining resumes on its own, keeping the same address
    addr = s["miner"]["payoutAddress"]
    pg.evaluate("window.__gb.invoke('miner_stop')"); pg.wait_for_timeout(400)
    pg.evaluate("window.__gb.autoMine({ ui: false }); 0")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=15000)
    check(pg.evaluate("window.__gb.store.get().settings.miner.payoutAddress") == addr, "auto-mine reuses the reward address")
    pg.evaluate("window.__gb.invoke('miner_stop')"); pg.wait_for_timeout(300)

    # ── bundled blockchain snapshot being unpacked before the first start ──
    pg.evaluate("window.__gb.mock.node.bootstrap = { stage: 'unpack', done: 420, total: 1000, height: 612345, percent: 42 }")
    pg.wait_for_function("document.querySelector('#sb-sync').textContent.includes('Unpacking')", timeout=8000)
    pg.evaluate("document.querySelectorAll('.modal-back.show, #modal-back.show').forEach(m => m.querySelector('[data-x]')?.click())")
    pg.evaluate("window.__gb.sync.suppress(false)"); pg.click("#sb-sync", force=True)
    try: pg.wait_for_function("(document.querySelector('#sy-title')?.textContent || '').includes('Preparing')", timeout=6000)
    except Exception: print("   sync box hidden:", pg.evaluate("document.querySelector('#sync-screen, .sync-screen')?.hidden"))
    t = pg.evaluate("[document.querySelector('#sy-title')?.textContent || '', document.querySelector('#sy-stage')?.textContent || '', document.querySelector('#sy-steps')?.textContent || '']")
    print("   sync screen:", t)
    check("Preparing the blockchain" in t[0] and "Unpacking" in pg.inner_text("#sb-sync"), "status shows the snapshot being unpacked")
    check("612,345" in t[1] and "Unpack the bundled blockchain snapshot" in t[2], "sync screen names the snapshot's block height")
    pg.evaluate("window.__gb.sync.suppress(true); delete window.__gb.mock.node.bootstrap")
    pg.wait_for_function("!document.querySelector('#sb-sync').textContent.includes('Unpacking')", timeout=8000)
    check(True, "back to normal once unpacked")

    # ── an older wallet.dat from GlobalBoost-Qt is offered (copied, never auto-replaced) ──
    pg.evaluate("window.__gb.mock.wallet.orphan = true")
    pg.evaluate("(async () => { const st = window.__gb.store.get().settings; const n = { ...st, miner: { ...st.miner, payoutAddress: '' } }; await window.__gb.invoke('settings_set', { settings: n }); window.__gb.store.set({ settings: n }); })()"); pg.wait_for_timeout(200)
    pg.evaluate("window.__gb.autoMine({ ui: true }); 0")
    pg.wait_for_function("document.querySelector('#modal-back .modal:not([hidden]) .qs-wallets')", timeout=15000)
    check("Older wallet from GlobalBoost-Qt" in pg.inner_text(top) and "wallet.dat" in pg.inner_text(top), "an older wallet.dat in the data folder is offered")
    pg.check(f"{top} input[value='orphan']"); pg.click(f"{top} [data-x='1']")
    pg.wait_for_function("window.__gb.store.get().settings.wallet === 'BSTY_Wallet_Qt'", timeout=15000)
    pg.wait_for_function("window.__gb.store.get().settings.miner.payoutAddress", timeout=15000)
    check(True, "the older wallet is copied in as BSTY_Wallet_Qt and used")
    pg.wait_for_timeout(600)
    if pg.locator(f"{top} [data-x='1']").count(): pg.click(f"{top} [data-x='1']")
    pg.evaluate("window.__gb.invoke('miner_stop'); window.__gb.mock.wallet.orphan = false"); pg.wait_for_timeout(300)

    # ── the status-bar lock: click to unlock (with a time), click again to lock ──
    pg.evaluate("window.__gb.mock.wallet.unlockedUntil = 0")
    pg.wait_for_function("document.querySelector('#sb-lock').dataset.state === 'locked'", timeout=8000)
    check("Click to unlock" in (pg.get_attribute("#sb-lock", "title") or ""), "locked status says it can be clicked to unlock")
    pg.click("#sb-lock"); pg.wait_for_selector(f"{top} #ul-time")
    check(pg.locator(f"{top} #ul-time option").count() == 5, "unlock offers how long to stay unlocked")
    pg.select_option(f"{top} #ul-time", "900"); pg.fill(f"{top} #ul-pass", "secret"); pg.press(f"{top} #ul-pass", "Enter")
    pg.wait_for_function("document.querySelector('#sb-lock').dataset.state === 'unlocked'", timeout=8000)
    check("unlocked" in pg.inner_text("#sb-lock") and "m" in pg.inner_text("#sb-lock"), f"status bar shows the time left ({pg.inner_text('#sb-lock')})")
    pg.click("#sb-lock")
    pg.wait_for_function("document.querySelector('#sb-lock').dataset.state === 'locked'", timeout=8000)
    check(True, "clicking the unlocked status locks the wallet")

    # ── Wallets page: Unlock button, then Lock now ──
    pg.evaluate("location.hash = 'wallets'"); pg.wait_for_function("document.querySelector('#wl-unlock') && !document.querySelector('#wl-unlock').hidden", timeout=8000)
    check(pg.locator("#wl-lock").is_hidden(), "Wallets page: Unlock shows while locked, Lock now hidden")
    pg.click("#wl-unlock"); pg.wait_for_selector(f"{top} #ul-pass"); pg.fill(f"{top} #ul-pass", "secret"); pg.click(f"{top} #ul-go")
    pg.wait_for_function("!document.querySelector('#wl-lock').hidden && document.querySelector('#wl-unlock').hidden", timeout=8000)
    check("unlocked for" in pg.inner_text("#wl-sec"), "Wallets page shows it's unlocked and for how long")
    pg.click("#wl-lock"); pg.wait_for_function("!document.querySelector('#wl-unlock').hidden", timeout=8000)
    check(True, "Lock now locks it again")

    # ── switching wallets updates the Overview balance straight away ──
    pg.evaluate("(async () => { const g = window.__gb; await g.invoke('rpc', { method: 'loadwallet', params: ['cold'] }); })()"); pg.wait_for_timeout(200)
    def switch(w):
        pg.evaluate(f"(async () => {{ const g = window.__gb; const n = {{ ...g.store.get().settings, wallet: '{w}' }}; await g.invoke('settings_set', {{ settings: n }}); g.store.set({{ settings: n }}); }})(); 0")
    switch('main'); pg.evaluate("location.hash = 'overview'")
    pg.wait_for_function("document.querySelector('#ov-total')?.textContent.includes('1,313')", timeout=10000)
    switch('cold')
    pg.wait_for_function("document.querySelector('#ov-total')?.textContent.startsWith('30')", timeout=4000)
    check(True, "switching to another wallet shows its balance within moments")
    switch('main')
    pg.wait_for_function("document.querySelector('#ov-total')?.textContent.includes('1,313')", timeout=4000)
    check(True, "switching back shows the first wallet's balance again")

    # ── delete a wallet: are-you-sure, backup offer, type the name ──
    pg.evaluate("location.hash = 'wallets'")
    pg.wait_for_selector("[data-delete='cold']", timeout=8000)
    check(pg.locator("[data-delete='']").count() == 0, "the default wallet has no Delete button")
    pg.click("[data-delete='cold']"); pg.wait_for_selector(f"{top} #del-go")
    t = pg.inner_text(top)
    check("Are you sure?" in t and "lost for good" in t and "BSTY" in t and "deleted_wallets" in t, "the dialog warns, shows the balance and says where the files go")
    check(pg.is_disabled(f"{top} #del-go"), "Delete stays disabled at first")
    pg.check(f"{top} #del-ok"); pg.fill(f"{top} #del-name", "col")
    check(pg.is_disabled(f"{top} #del-go"), "…and while the typed name doesn't match")
    pg.fill(f"{top} #del-name", "cold")
    check(not pg.is_disabled(f"{top} #del-go"), "enabled once ticked and the name matches")
    pg.click(f"{top} #del-go")
    pg.wait_for_function("!document.querySelector(\"[data-delete='cold']\")", timeout=8000)
    check("cold" not in pg.evaluate("window.__gb.mock.wallet.dir"), "the wallet is gone from the list")
    check(pg.evaluate("window.__gb.store.get().settings.wallet") == "main", "the active wallet is unchanged")

    # ── 0.8.5: palette sections ──
    pg.evaluate("location.hash = 'overview'"); pg.wait_for_timeout(400)
    pg.keyboard.press("Control+k"); pg.wait_for_selector(".palette input")
    groups = pg.locator(".palette li.pal-group").all_inner_texts()
    check(any("WALLET" in g.upper() for g in groups) and any("ACTIONS" in g.upper() for g in groups) and any("WEBSITES" in g.upper() for g in groups), f"palette shows group headings ({groups[:5]})")
    check(pg.locator(".palette li[role=option] .k kbd").count() >= 2, "shortcuts shown as key chips")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(200)

    # ── 0.8.5: security checklist + quick miner controls on Overview ──
    pg.evaluate("window.__gb.invoke('miner_stop'); 0"); pg.wait_for_timeout(300)
    pg.evaluate("location.hash = 'transactions'"); pg.wait_for_timeout(200); pg.evaluate("location.hash = 'overview'")
    pg.wait_for_function("document.querySelectorAll('#ov-check li').length === 2", timeout=8000)
    t = pg.inner_text("#ov-check")
    check("Wallet encrypted" in t and ("No backup" in t or "Last backup" in t), f"checklist shows encryption and backup ({t[:80]!r})")
    pg.click("#ov-check [data-sec='backup']")
    pg.wait_for_function("document.querySelector('#ov-check').innerText.includes('Last backup today')", timeout=8000)
    check(True, "backing up from the checklist marks it done")
    pg.click("#ov-m-go")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=10000); pg.wait_for_timeout(600)
    check("Stop" in pg.inner_text("#ov-m-go"), "Overview: Start starts the miner and the button becomes Stop")
    n0 = int(pg.inner_text("#ov-t-n")); pg.click("#ov-t-minus"); pg.wait_for_timeout(900)
    check(pg.evaluate("window.__gb.store.get().miner.threadsTotal") == n0 - 1, "Overview: − lowers the running miner's threads")
    pg.click("#ov-m-go"); pg.wait_for_function("!window.__gb.store.get().miner.running", timeout=8000)
    check(pg.evaluate("location.hash") == "#overview", "Overview controls don't navigate away")

    # ── 0.8.5: Mining earnings tile + single toggle ──
    pg.evaluate("location.hash = 'mining'"); pg.wait_for_selector("#tile-earn")
    check(pg.locator("#start").is_visible() and pg.locator("#stop").is_hidden() and pg.locator("#pause").is_hidden(), "idle: only Start shows")
    pg.evaluate("window.__gb.invoke('miner_start', { form: { ...window.__gb.store.get().settings.miner, threads: 2 } }); 0")
    pg.wait_for_function("window.__gb.store.get().miner.hashrate > 0", timeout=15000); pg.wait_for_timeout(1200)
    check(pg.locator("#stop").is_visible() and pg.locator("#start").is_hidden() and pg.locator("#pause").is_visible(), "mining: Stop takes Start's place, Pause beside it")
    pg.wait_for_function("document.querySelector('#t-earn').textContent.includes('BSTY/day')", timeout=10000)
    check("a week" in pg.inner_text("#t-earn-f"), f"earnings tile shows BSTY/day and a week ({pg.inner_text('#t-earn')} · {pg.inner_text('#t-earn-f')})")
    pg.evaluate("window.__gb.invoke('miner_stop'); 0"); pg.wait_for_timeout(300)

    # ── 0.8.5: exact fee on Send review ──
    pg.evaluate("location.hash = 'send'"); pg.wait_for_selector("#sd-go")
    pg.locator(".recipient input[data-k=address]").first.fill("YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo")
    pg.locator(".recipient input[data-k=amount]").first.fill("2"); pg.wait_for_timeout(500)
    pg.click("#sd-go"); pg.wait_for_selector("#modal-back.show .rv-sum", timeout=8000)
    t = pg.inner_text("#modal-back .modal:not([hidden])")
    check("Network fee" in t and "Total charged" in t and "+ fee" not in t, f"review shows the exact fee and total ({t[t.find('Network'):t.find('Network')+90]!r})")
    pg.click("#modal-back .modal:not([hidden]) [data-x='0']"); pg.wait_for_timeout(300)
    pg.locator(".recipient input[data-k=amount]").first.fill("999999"); pg.wait_for_timeout(500)
    pg.click("#sd-go"); pg.wait_for_timeout(1500)
    check(pg.locator("#sd-banner.show").count() == 1 and pg.locator("#modal-back.show").count() == 0, "too much: says so before Review opens")

    check(not errors, f"no page errors: {errors[:3]}")
    b.close()

print(f"{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
