"""Mining scheduler tests (Schedule page + simulator + Rust parity), run against the simulator.

   python -m http.server -d ui 8765 &   python tests/scheduler_test.py [url]

The browser clock is pinned with Playwright's clock API (timezone UTC) so the
page's notion of "now" is deterministic. 2026-12-20 is a Sunday (weekday 0).

Rust parity: if an oracle binary is available (env GB_SCHED_ORACLE, a tiny bin
over gbcore::schedule that reads windows + minutes on stdin, see
oracle.rs from the scheduler review; build it in a crate depending on gbcore), schedcore.js desired()/nextChange()
are compared with the Rust logic minute by minute. Otherwise that part is skipped.
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/index.html?mock=1"
SHOTS = os.environ.get("GB_SHOTS", "/home/claude/review-sched")
ORACLE = os.environ.get("GB_SCHED_ORACLE", "/tmp/gbd/target/debug/oracle")
UTC = dt.timezone.utc
fails, passes = [], 0


def check(cond, name):
    global passes
    if cond:
        passes += 1
    else:
        fails.append(name)
        print("FAIL", name)


def when(day, h, m=0):
    """Sunday-based weekday → a datetime in the week of 2026-12-20 (a Sunday)."""
    return dt.datetime(2026, 12, 20 + day, h, m, tzinfo=UTC)


with sync_playwright() as p:
    exe = os.environ.get("CHROME_PATH") or ("/usr/bin/google-chrome" if shutil.which("google-chrome") else None)
    b = p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 960}, timezone_id="UTC")
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.clock.set_fixed_time(when(1, 12))  # Monday 12:00
    pg.goto(URL)
    pg.wait_for_function("window.__gb && window.__gb.store.get().node && window.__gb.store.get().node.online", timeout=8000)
    pg.evaluate("window.__gb.mock.setSpeed(4)")
    pg.evaluate("window.__gb.mock.node.blocks = window.__gb.mock.node.headers")
    pg.evaluate("window.__gb.sync.suppress(true)")
    pg.wait_for_timeout(600)
    while pg.locator("#modal-back.show").count():
        pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
    pg.evaluate("window.__gb.mock.pack.installed = true")
    # a payout address so the simulator can start the miner
    pg.evaluate("(async () => { const st = window.__gb.store.get().settings; const n = { ...st, miner: { ...st.miner, payoutAddress: 'YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo' } }; await window.__gb.invoke('settings_set', { settings: n }); window.__gb.store.set({ settings: n }); })()")
    pg.wait_for_timeout(200)
    # count settings saves (the app calls impl.invoke for every command)
    pg.evaluate("""(() => { const m = window.__gb.mock, inv = m.invoke.bind(m); window.__saves = 0;
      m.invoke = (c, a) => { if (c === 'settings_set') window.__saves++; return inv(c, a); }; })()""")

    go = lambda v: (pg.evaluate(f"location.hash = '{v}'"), pg.wait_for_timeout(350))
    sch = lambda: pg.evaluate("window.__gb.store.get().settings.schedule")
    backend_sch = lambda: pg.evaluate("window.__gb.invoke('settings_get').then(s => s.schedule)")
    shot = lambda n: pg.screenshot(path=f"{SHOTS}/sched_{n}.png", full_page=True)
    settle = lambda: pg.wait_for_timeout(900)  # > 600 ms save debounce

    def reset(schedule=None):
        s = schedule or {"enabled": False, "outside": 0, "windows": []}
        pg.evaluate(f"""(async () => {{ const st = window.__gb.store.get().settings; const n = {{ ...st, schedule: {json.dumps(s)} }};
          await window.__gb.invoke('settings_set', {{ settings: n }}); window.__gb.store.set({{ settings: n }}); }})()""")
        pg.evaluate("window.__gb.invoke('miner_stop'); window.__gb.mock.sched.clock = null; window.__gb.invoke('schedule_resume'); 0")
        go("overview"); go("schedule")

    def track_xy(day, hour):
        r = pg.locator(f".sch-track[data-day='{day}']").bounding_box()
        return r["x"] + r["width"] * hour / 24, r["y"] + r["height"] / 2

    def range_x(slot):
        r = pg.locator("#se-range").bounding_box()
        return r["x"] + r["width"] * slot / 96, r["y"] + r["height"] / 2

    def drag_thumb(sel, slot):
        t = pg.locator(sel).bounding_box()
        pg.mouse.move(t["x"] + t["width"] / 2, t["y"] + t["height"] / 2); pg.mouse.down()
        x, y = range_x(slot)
        pg.mouse.move(x, y, steps=8); pg.mouse.up(); pg.wait_for_timeout(80)

    def win(name):
        return next((w for w in sch()["windows"] if w["name"] == name), None)

    # ── 1. empty state ────────────────────────────────────────────────
    reset()
    check(pg.locator("#sch-week li.sch-row").count() == 7, "week has 7 rows")
    check("No windows yet" in pg.inner_text("#sch-editor") and pg.locator(".sch-bar").count() == 0, "empty state (no bars, editor explains)")
    check(pg.get_attribute("#sch-on", "aria-checked") == "false" and "off" in pg.inner_text("#sch-status").lower(), "schedule starts off")
    check(pg.locator(".sch-row.today .sch-now:not([hidden])").count() == 1, "now marker on today's row (Monday)")
    shot("01_empty")

    # ── 2. create by clicking empty time ──────────────────────────────
    x, y = track_xy(3, 14.5)
    pg.mouse.click(x, y); settle()
    w = sch()["windows"]
    check(len(w) == 1 and w[0]["days"] == [3] and w[0]["start"] == "14:00" and w[0]["end"] == "16:00", f"click on Wed 14:30 makes Wed 14:00–16:00 ({w})")
    check(w and w[0]["threads"] == 7, f"new window defaults to cores−1 threads ({w and w[0]['threads']})")
    check(pg.evaluate("document.activeElement.id") == "se-name", "focus goes to the name field")
    x, y = track_xy(5, 23.7)
    pg.mouse.click(x, y); settle()
    check(sch()["windows"][-1]["start"] == "22:00" and sch()["windows"][-1]["end"] == "24:00", "click near midnight clamps to 22:00–24:00")

    # ── 3. create by dragging across empty time ───────────────────────
    reset()
    x0, y0 = track_xy(2, 2.2); x1, _ = track_xy(2, 8.2)
    pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x1, y0, steps=10); pg.mouse.up(); settle()
    w = sch()["windows"]
    check(len(w) == 1 and w[0]["start"] == "02:00" and w[0]["end"] == "08:00",
          f"[feature] drag across empty timeline creates a window spanning the drag (got {[(x['start'], x['end']) for x in w]})")
    shot("03_drag_create")

    # ── 4. create with the form (New window + editor) ─────────────────
    reset()
    pg.click("#sch-new"); settle()
    w = sch()["windows"][0]
    check(w["start"] == "22:00" and w["end"] == "07:00" and w["days"] == [1], f"New window: today 22:00–07:00 ({w})")
    pg.fill("#se-name", "Lunch boost"); pg.wait_for_timeout(50)
    # overnight → daytime by moving thumbs: end to 13:00 (slot 52) then start to 12:00 (slot 48)
    drag_thumb("#se-t1", 52); drag_thumb("#se-t0", 48)
    check("12:00 → 13:00" in pg.inner_text("#se-readout") and "1 h" in pg.inner_text("#se-readout"), f"thumb drags set 12:00–13:00 ({pg.inner_text('#se-readout')})")
    pg.click("[data-days='1,2,3,4,5']")
    pg.focus("#se-thr"); pg.keyboard.press("Home"); pg.keyboard.press("ArrowRight"); pg.keyboard.press("ArrowRight")
    check(pg.inner_text("#se-thr-val").startswith("3 of 8"), f"threads slider by keyboard ({pg.inner_text('#se-thr-val')})")
    saves0 = pg.evaluate("window.__saves"); settle()
    w = win("Lunch boost")
    check(w and w["start"] == "12:00" and w["end"] == "13:00" and w["days"] == [1, 2, 3, 4, 5] and w["threads"] == 3, f"form edits auto-save ({w})")
    check(pg.evaluate("window.__saves") - saves0 <= 2, f"rapid edits are debounced into one save ({pg.evaluate('window.__saves') - saves0})")
    check(pg.locator(".sch-bar").count() == 5, "Mon–Fri bars drawn")
    # all day
    pg.check("#se-allday"); settle()
    check(win("Lunch boost")["start"] == "00:00" and win("Lunch boost")["end"] == "24:00", "All day → 00:00–24:00")
    pg.uncheck("#se-allday"); settle()
    check(win("Lunch boost")["start"] == "22:00" and win("Lunch boost")["end"] == "07:00", "unticking All day → 22:00–07:00")
    # name blank → default on blur
    pg.fill("#se-name", ""); pg.locator("#se-name").blur(); settle()
    check(win("Window 1") is not None, "blank name falls back to 'Window 1'")
    shot("04_form")

    # ── 5. keyboard ───────────────────────────────────────────────────
    reset()
    pg.click("[data-tpl=work]"); pg.click("[data-tpl=weekend]"); settle()
    stops = pg.locator(".sch-bar[tabindex='0']").count()
    check(stops == 2, f"one Tab stop per window ({stops})")
    pg.locator(".sch-bar[tabindex='0']").first.focus()
    first = pg.evaluate("document.activeElement.dataset.id")
    pg.keyboard.press("ArrowRight")
    second = pg.evaluate("document.activeElement.dataset.id")
    check(first != second and second, "ArrowRight moves to the next window")
    pg.keyboard.press("End"); pg.keyboard.press("Home")
    check(pg.evaluate("document.activeElement.dataset.id") == first, "Home/End jump to first/last")
    pg.keyboard.press("ArrowRight"); pg.keyboard.press("Enter"); pg.wait_for_timeout(150)
    check(pg.input_value("#se-name") == "Weekends", f"Enter on a bar selects it ({pg.input_value('#se-name')})")
    check(pg.evaluate("document.activeElement.classList.contains('sch-bar')"), "focus stays on the bar after selecting with the keyboard")
    pg.locator(".sch-bar[tabindex='0']").first.press("Enter"); pg.wait_for_timeout(100)  # Work hours, 09–17
    pg.focus("#se-t0"); pg.keyboard.press("PageUp")
    check("10:00 → 17:00" in pg.inner_text("#se-readout"), f"PageUp = +1 h ({pg.inner_text('#se-readout')})")
    pg.keyboard.press("Shift+ArrowLeft"); pg.keyboard.press("ArrowLeft")
    check("08:45 → 17:00" in pg.inner_text("#se-readout"), f"Shift+Left −1 h, Left −15 min ({pg.inner_text('#se-readout')})")
    pg.focus("#se-t1"); pg.keyboard.press("End")
    check("→ 24:00" in pg.inner_text("#se-readout"), "End on end thumb = 24:00")
    check(pg.get_attribute("#se-t1", "aria-valuetext") in ("midnight", "12:00 AM") or "12" in (pg.get_attribute("#se-t1", "aria-valuetext") or ""), f"end thumb has a value text ({pg.get_attribute('#se-t1', 'aria-valuetext')})")
    # make start == end with the keyboard: start 08:45, move end down to 08:45
    for _ in range(61):
        pg.keyboard.press("ArrowLeft")
    settle()
    w = win("Work hours, light")
    check(w["start"] != w["end"] and "—" not in pg.inner_text("#se-readout"), f"start == end can't happen: the end stops one step past the start ({w['start']}–{w['end']})")
    check(w["start"] != w["end"], f"BUG start == end is saved and the backend runs it as a 24 h window ({w['start']}–{w['end']})")
    st_now = pg.inner_text("#sch-status")
    pg.focus("#se-t1"); pg.keyboard.press("End"); settle()
    # outside-windows radio group by keyboard
    pg.focus("#sch-out-stop"); pg.keyboard.press("ArrowRight"); settle()
    check(sch()["outside"] == 2 and pg.locator("#sch-out-box").is_visible(), f"arrow keys switch Outside windows to 'Keep mining' ({sch()['outside']})")
    pg.keyboard.press("ArrowLeft"); settle()
    check(sch()["outside"] == 0, "and back to 'Stop'")
    shot("05_keyboard")

    # ── 6. delete + undo ──────────────────────────────────────────────
    n0 = len(sch()["windows"])
    pg.click("#se-del"); pg.wait_for_selector("#modal h2:has-text('Delete')")
    pg.click("#modal-back .modal [data-x='0'], #modal-back .modal button:has-text('Cancel')"); pg.wait_for_timeout(200)
    check(len(sch()["windows"]) == n0, "cancel keeps the window")
    pg.click("#se-del"); pg.wait_for_selector("#modal h2:has-text('Delete')"); pg.click("#modal [data-x='1']"); settle()
    check(len(sch()["windows"]) == n0 - 1 and pg.locator("#sch-undo").is_visible(), "delete saves and offers Undo")
    check(len(backend_sch()["windows"]) == n0 - 1, "delete reaches the backend")
    pg.click("#sch-undo-btn"); settle()
    check(len(sch()["windows"]) == n0 and win("Work hours, light") is not None, "Undo restores it (and saves)")
    pg.click("#se-del"); pg.wait_for_selector("#modal h2:has-text('Delete')"); pg.click("#modal [data-x='1']")
    pg.wait_for_timeout(6500)
    check(pg.locator("#sch-undo").is_hidden() and len(sch()["windows"]) == n0 - 1, "Undo expires after ~6 s")

    # ── 7. overlap ────────────────────────────────────────────────────
    reset()
    pg.click("[data-tpl=work]"); pg.wait_for_timeout(100)
    pg.focus("#se-thr"); pg.keyboard.press("Home"); pg.keyboard.press("ArrowRight")  # 2 threads
    x, y = track_xy(1, 18.2); pg.mouse.click(x, y)   # Mon 18–20 window (empty time) …
    pg.wait_for_timeout(100); pg.focus("#se-t0"); [pg.keyboard.press("PageDown") for _ in range(6)]  # … moved to 12–20, over Work; 7 threads
    settle()
    check(pg.locator(".sch-row[aria-label='Monday'] .sch-ov").count() == 1, "overlap hatched on Monday")
    check(pg.locator("#se-ov").is_visible() and "highest thread count wins (7)" in pg.inner_text("#se-ov"), f"overlap explained ({pg.inner_text('#se-ov')})")
    pg.click("#sch-on"); settle()
    check("Window 2" in pg.inner_text("#sch-status") and "7 threads" in pg.inner_text("#sch-status"), f"status at Mon 12:00 shows the higher window ({pg.inner_text('#sch-status')})")
    pg.wait_for_function("window.__gb.store.get().miner.running", timeout=8000)
    check(pg.evaluate("window.__gb.mock.sched.byScheduler"), "simulator starts the miner for the window")
    shot("07_overlap")
    # disabling the schedule: does the miner keep running?
    pg.click("#sch-on"); settle(); pg.evaluate("window.__gb.mock.schedTick()"); pg.wait_for_timeout(300)
    check("off" in pg.inner_text("#sch-status").lower(), "switching off shows 'The schedule is off'")
    check(not pg.evaluate("window.__gb.store.get().miner.running"),
          "[gap] turning the schedule off stops a miner the schedule started (it keeps running at the window's threads)")
    pg.evaluate("window.__gb.invoke('miner_stop')")

    # ── 8. window across midnight ─────────────────────────────────────
    reset()
    pg.click("#sch-new"); pg.wait_for_timeout(100)
    pg.fill("#se-name", "Sat night")
    pg.click(".sch-day[data-d='1']"); pg.click(".sch-day[data-d='6']")   # Mon off, Sat on
    pg.focus("#se-t1"); [pg.keyboard.press("PageDown") for _ in range(1)]  # 07:00 → 06:00
    settle()
    w = win("Sat night")
    check(w["days"] == [6] and w["start"] == "22:00" and w["end"] == "06:00", f"Sat 22:00–06:00 ({w})")
    check(pg.locator(".sch-row[aria-label='Saturday'] .sch-bar").count() == 1 and pg.locator(".sch-row[aria-label='Sunday'] .sch-bar.cont-l").count() == 1, "drawn on Saturday and continued on Sunday")
    lbl = pg.get_attribute(".sch-row[aria-label='Sunday'] .sch-bar", "aria-label")
    check("next day" in lbl and "continued from Saturday" in lbl, f"Sunday piece is labelled ({lbl})")
    pg.click("#sch-on"); settle()
    for (d, h, m, active) in [(6, 21, 59, False), (6, 22, 0, True), (0, 3, 0, True), (0, 5, 59, True), (0, 6, 0, False)]:
        pg.clock.set_fixed_time(when(d, h, m)); go("overview"); go("schedule")
        txt = pg.inner_text("#sch-status")
        check(("Sat night" in txt and txt.startswith("ON") or "Now: Sat night" in txt) == active, f"status at day {d} {h:02}:{m:02} active={active} ({txt})")
    pg.clock.set_fixed_time(when(0, 3, 0)); go("overview"); go("schedule")
    check("until 6:00" in pg.inner_text("#sch-status") or "until 06:00" in pg.inner_text("#sch-status"), f"next change 06:00 ({pg.inner_text('#sch-status')})")
    shot("08_midnight")
    pg.clock.set_fixed_time(when(1, 12)); go("overview"); go("schedule")

    # ── 9. per-day thread counts ──────────────────────────────────────
    reset({"enabled": True, "outside": 0, "windows": [
        {"id": "mon", "name": "Mon eve", "days": [1], "start": "18:00", "end": "23:00", "threads": 2, "enabled": True},
        {"id": "tue", "name": "Tue eve", "days": [2], "start": "18:00", "end": "23:00", "threads": 6, "enabled": True}]})
    hm = pg.locator(".sch-row[aria-label='Monday'] .sch-bar").bounding_box()["height"]
    ht = pg.locator(".sch-row[aria-label='Tuesday'] .sch-bar").bounding_box()["height"]
    check(ht > hm, f"more threads = taller bar ({hm} vs {ht})")
    for (d, exp) in [(1, "2 threads"), (2, "6 threads")]:
        pg.clock.set_fixed_time(when(d, 19)); go("overview"); go("schedule")
        check(exp in pg.inner_text("#sch-status"), f"status on day {d} 19:00 says {exp} ({pg.inner_text('#sch-status')})")
    # simulator applies each day's count
    for (d, exp) in [(1, 2), (2, 6)]:
        pg.evaluate(f"window.__gb.mock.sched.clock = {d * 1440 + 19 * 60}; window.__gb.mock.schedTick(); 0")
        pg.wait_for_function(f"window.__gb.store.get().miner.running && window.__gb.mock.sched.byScheduler", timeout=8000)
        pg.wait_for_timeout(400)
        thr = pg.evaluate("window.__gb.invoke('miner_snapshot').then(s => s.stats.threadsTotal || s.stats.threadsStarted || null)")
        check(thr == exp, f"simulator mines with {exp} threads on day {d} (got {thr})")
    pg.evaluate("window.__gb.mock.sched.clock = 3*1440; window.__gb.mock.schedTick(); 0"); pg.wait_for_timeout(500)
    check(not pg.evaluate("window.__gb.store.get().miner.running"), "simulator stops the miner outside the windows")
    pg.evaluate("window.__gb.mock.sched.clock = null")
    shot("09_per_day")

    # ── 10. persistence ───────────────────────────────────────────────
    pg.clock.set_fixed_time(when(1, 12)); go("overview"); go("schedule")
    pg.click(".sch-row[aria-label='Tuesday'] .sch-bar"); pg.fill("#se-name", "Tuesday renamed"); settle()
    check(win("Tuesday renamed") is not None and any(w["name"] == "Tuesday renamed" for w in backend_sch()["windows"]), "edits reach settings_set")
    pg.fill("#se-name", "Tuesday quick"); go("overview")  # leave before the debounce fires
    pg.wait_for_timeout(300)
    check(any(w["name"] == "Tuesday quick" for w in backend_sch()["windows"]), "leaving the page right after an edit still saves it")
    go("schedule")
    check(pg.locator(".sch-bar").count() == 2 and pg.get_attribute("#sch-on", "aria-checked") == "true", "re-opening the page shows the saved schedule")
    # a schedule change made elsewhere (e.g. Settings reset) shows up live
    pg.evaluate("""(async () => { const st = window.__gb.store.get().settings; const n = { ...st, schedule: { ...st.schedule, windows: st.schedule.windows.slice(0, 1) } };
      await window.__gb.invoke('settings_set', { settings: n }); window.__gb.store.set({ settings: n }); })()""")
    pg.wait_for_timeout(300)
    check(pg.locator(".sch-bar").count() == 1, "external schedule change redraws the page")

    # ── 11. Mining page about the schedule ────────────────────────────
    reset({"enabled": True, "outside": 0, "windows": [
        {"id": "now", "name": "Midday", "days": [1], "start": "11:00", "end": "14:00", "threads": 3, "enabled": True}]})
    pg.wait_for_timeout(300)
    go("mining"); pg.wait_for_timeout(500)
    txt = pg.inner_text("#main")
    check("schedule" in txt.lower(), "[gap] Mining page mentions that a schedule is in charge")
    check("Midday" in txt, "[gap] Mining page names the active window (Midday, 3 threads)")
    shot("11_mining")
    pg.evaluate("window.__gb.invoke('miner_stop')")

    # ── 12. invalid data saved from elsewhere ─────────────────────────
    reset({"enabled": True, "outside": 0, "windows": [
        {"id": "big", "name": "Too many", "days": [1], "start": "11:00", "end": "14:00", "threads": 64, "enabled": True}]})
    pg.click(".sch-bar"); pg.wait_for_timeout(100)
    check(pg.locator(".sch-bar.invalid").count() == 1 and "Threads must be 1 to 8" in pg.inner_text("#se-thr-err"), "threads > cores flagged red")
    check("64" not in pg.inner_text("#sch-status"),
          f"[bug] status doesn't promise more threads than the PC has ({pg.inner_text('#sch-status')})")
    shot("12_invalid")

    # ── 13. "active now" parity with gbcore::schedule (Rust) ──────────
    cases = [
        (0, [("a", [1, 2, 3, 4, 5], "22:00", "07:00", 6), ("b", [1, 2, 3, 4, 5], "09:00", "17:00", 2), ("c", [3], "12:00", "13:00", 8), ("d", [6], "00:00", "24:00", 3)]),
        (1, [("sat", [6], "22:00", "06:00", 3), ("sun", [0], "05:00", "09:00", 4)]),
        (0, [("eve", [1], "20:00", "24:00", 3), ("morn", [2], "00:00", "06:00", 3)]),
        (0, [("same", [4], "09:00", "09:00", 2)]),          # start == end
        (0, [("t1", [1], "09:00", "12:00", 4), ("t2", [1], "10:00", "11:00", 4)]),  # tie
        (2, []),
    ]
    if os.path.exists(ORACLE):
        mins = sorted(set(range(0, 10080, 15)) | {m + d for m in range(0, 10080, 60) for d in (-1, 1)} - {-1, 10080})
        mins = [m for m in mins if 0 <= m < 10080]
        for outside, ws in cases:
            inp = f"{outside}\n" + "".join(f"{i}|{','.join(map(str, d))}|{s}|{e}|{t}|1\n" for i, d, s, e, t in ws) + "--\n" + "\n".join(map(str, mins)) + "\n"
            rust = [l.split() for l in subprocess.run([ORACLE], input=inp, capture_output=True, text=True).stdout.splitlines()]
            js_sched = {"enabled": True, "outside": outside, "windows": [{"id": i, "name": i, "days": d, "start": s, "end": e, "threads": t, "enabled": True} for i, d, s, e, t in ws]}
            js = pg.evaluate(f"""(async () => {{ const SC = await import('./js/schedcore.js'); const s = {json.dumps(js_sched)};
              return {json.dumps(mins)}.map(m => {{ const d = SC.desired(s, m), n = SC.nextChange(s, m);
                return [String(m), String(d.threads), d.window ? d.window.id : '-', n ? String(n.inMin) : '-', n ? String(n.want.threads) : '-', n && n.want.window ? n.want.window.id : '-']; }}); }})()""")
            thr_bad = [(r, j) for r, j in zip(rust, js) if r[1] != j[1] or r[3] != j[3] or r[4] != j[4]]
            id_bad = [(r, j) for r, j in zip(rust, js) if r[2] != j[2] or r[5] != j[5]]
            names = "+".join(w[0] for w in ws) or "empty"
            check(len(rust) == len(js) and not thr_bad, f"JS vs Rust threads/next change agree for {names} ({thr_bad[:2]})")
            check(not id_bad, f"JS vs Rust pick the same window for {names} ({len(id_bad)} minutes differ, e.g. {id_bad[:1]})")
    else:
        print(f"skip: Rust oracle not found at {ORACLE} (parity checks not run)")

    check(not errors, f"no page errors ({errors[:3]})")
    b.close()

print(f"{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
