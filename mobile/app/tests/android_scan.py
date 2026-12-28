"""Opens the QR scanner of the real Android build on an emulator and records what happens.

Run inside an Android emulator session (CI): python3 android_scan.py <apk> <out dir>
The APK must be built with the `devtools` feature so the WebView can be driven over CDP.
It saves logcat and prints any crash (FATAL EXCEPTION) with its stack.
"""
import json, os, subprocess, sys, time, urllib.request
import websocket  # websocket-client

APK, OUT = sys.argv[1], sys.argv[2]
PKG = "st.globalboo.wallet"
os.makedirs(OUT, exist_ok=True)
sh = lambda *a, check=True: subprocess.run(["adb", *a], check=check, capture_output=True, text=True).stdout.strip()


def alive():
    return bool(sh("shell", "pidof", PKG, check=False))


def cdp_page():
    # the app can take a while to come back after a relaunch on a slow emulator: wait, then try once more
    pid = ""
    for attempt in range(2):
        for _ in range(60):
            pid = sh("shell", "pidof", PKG, check=False)
            if pid:
                break
            time.sleep(1)
        if pid:
            break
        sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1", check=False)
    if not pid:
        raise RuntimeError("the app didn't start")
    pid = pid.split()[0]
    sh("forward", "--remove-all", check=False)
    sh("forward", "tcp:9222", f"localabstract:webview_devtools_remote_{pid}")
    for _ in range(30):
        try:
            pages = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json", timeout=5))
            page = next(p for p in pages if p.get("type") == "page")
            return websocket.create_connection(page["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
        except Exception:
            time.sleep(1)
    raise RuntimeError("no WebView page to debug")


seq = 0


def evaluate(ws, js, wait=True):
    global seq
    seq += 1
    ws.send(json.dumps({"id": seq, "method": "Runtime.evaluate", "params": {"expression": js, "awaitPromise": wait, "returnByValue": True}}))
    while True:
        m = json.loads(ws.recv())
        if m.get("id") == seq:
            return m.get("result", {}).get("result", {}).get("value", m)


sh("logcat", "-c")
sh("install", "-r", "-g", APK)  # -g grants the camera permission up front
sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
time.sleep(10)
print("app running:", alive(), flush=True)
ws = cdp_page()
print("page:", evaluate(ws, "document.title + ' / ' + location.href"), flush=True)
print("permissions:", evaluate(ws, "window.__TAURI_INTERNALS__.invoke('plugin:barcode-scanner|check_permissions').then(r => JSON.stringify(r), e => 'ERR ' + e)"), flush=True)

SPARK_JS = """JSON.stringify((() => {
  const r = document.querySelector('.spark-run .spark-head'), svg = document.getElementById('spark'), u = svg && getComputedStyle(svg).getPropertyValue('--u');
  const b = r && r.getBBox ? r.getBBox() : null, cs = r ? getComputedStyle(r) : null, sb = svg ? svg.getBoundingClientRect() : null;
  return { ua: navigator.userAgent.replace(/.*(Chrome\\/[0-9.]+).*/, '$1'), reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    body: document.body.className, inner: [innerWidth, innerHeight], svg: sb && [sb.width, sb.height],
    bbox: b && [b.x, b.y, b.width, b.height], len: r && r.getTotalLength ? Math.round(r.getTotalLength()) : null,
    anim: cs && [cs.animationName, cs.animationPlayState, cs.strokeDasharray, cs.strokeDashoffset, cs.display],
    runDisplay: getComputedStyle(document.querySelector('.spark-run')).display, u };
})())"""


def edge_pixels(tag):
    # Count spark-colored pixels (red trail or white head, against the navy background) within 10 px
    # of the left and right edges over 5 frames, and print the most spark-like colors seen.
    import io
    from PIL import Image
    hits, best_red, best_white = 0, (0, None), (0, None)
    for k in range(5):
        png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
        open(os.path.join(OUT, f"{tag}-{k}.png"), "wb").write(png)
        im = Image.open(io.BytesIO(png)).convert("RGB"); w, h = im.size; px = im.load()
        for y in range(int(h * .08), int(h * .92)):
            for x in list(range(0, 10)) + list(range(w - 10, w)):
                r, g, b = px[x, y]
                if r - b > best_red[0]: best_red = (r - b, (r, g, b))
                if min(r, g, b) > best_white[0]: best_white = (min(r, g, b), (r, g, b))
                if r - b > 70 or min(r, g, b) > 170:
                    hits += 1
        time.sleep(1.2)
    print(f"  {tag}: screen {w}x{h}, reddest edge pixel {best_red[1]}, whitest {best_white[1]}", flush=True)
    return hits


def relaunch():
    sh("shell", "am", "force-stop", PKG, check=False)
    sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1", check=False)
    for _ in range(30):
        time.sleep(1)
        if alive():
            break
    time.sleep(6)
    return cdp_page()


def anim_scale(v):
    for k in ("animator_duration_scale", "transition_animation_scale", "window_animation_scale"):
        sh("shell", "settings", "put", "global", k, str(v))


spark_ok = True
anim_scale(1)
ws = relaunch()
d = json.loads(evaluate(ws, SPARK_JS)); px = edge_pixels("default")
print("SPARK animations on:", d, "edge pixels:", px, flush=True)
spark_ok &= (not d["reduce"]) and d["runDisplay"] != "none" and px > 0
# A phone with "Remove animations" (or a battery saver) on: hidden by default, shown with the switch
anim_scale(0)
ws = relaunch()
d = json.loads(evaluate(ws, SPARK_JS))
print("SPARK animations off:", d, flush=True)
spark_ok &= d["reduce"] and d["runDisplay"] == "none"
evaluate(ws, "localStorage.setItem('gb.sparkForce', '1'); location.reload(); 1")
time.sleep(5)
ws = cdp_page()
d = json.loads(evaluate(ws, SPARK_JS)); px = edge_pixels("forced")
print("SPARK animations off, shown anyway:", d, "edge pixels:", px, flush=True)
spark_ok &= d["runDisplay"] != "none" and px > 0
evaluate(ws, "localStorage.removeItem('gb.sparkForce'); 1")
anim_scale(1)
ws = relaunch()
print("SPARK RESULT:", "VISIBLE" if spark_ok else "NOT VISIBLE", flush=True)

# The explorer fallback against the live public explorer (the emulator has internet)
EX_JS = """(async () => { const t0 = Date.now(); try {
  const x = await window.__TAURI_INTERNALS__.invoke('explorer_stats');
  return JSON.stringify({ ok: true, ms: Date.now() - t0, source: x.source, tip: x.tip, difficulty: x.mining && x.mining.difficulty,
    hashps: x.mining && x.mining.networkhashps, supply: x.summary && x.summary.supply, recent: (x.recent || []).length,
    samples: (x.samples || []).length, subsidy: x.subsidy, rawPeers: await fetch('https://xplorer.globalboo.st/ext/connections').then((r) => r.text()).then((t) => t.slice(0, 160)).catch((e) => 'fetch blocked: ' + e), versions: (x.versions || []).length, dist: !!x.distribution,
    newest: x.recent && x.recent[0] });
} catch (e) { return JSON.stringify({ ok: false, ms: Date.now() - t0, error: String(e) }); } })()"""
ex = json.loads(evaluate(ws, EX_JS))
print("EXPLORER:", ex, flush=True)
explorer_ok = ex.get("ok") and ex.get("tip", 0) > 600000 and ex.get("recent", 0) > 100
print("EXPLORER RESULT:", "OK" if explorer_ok else "FAILED", flush=True)

results = {}
for name, args in [("full-screen (as the app scans)", {"windowed": False, "formats": ["QR_CODE"]})]:
    evaluate(ws, f"window.__scan = 'pending'; window.__TAURI_INTERNALS__.invoke('plugin:barcode-scanner|scan', {json.dumps(args)}).then(r => window.__scan = JSON.stringify(r), e => window.__scan = 'ERR ' + e); 'started'", wait=False)
    time.sleep(8)
    ok = alive()
    results[name] = {"alive_after_8s": ok}
    print(f"{name}: app alive after opening the camera = {ok}", flush=True)
    if ok:
        try:
            print("  scan state:", evaluate(ws, "window.__scan"), flush=True)
            print("  cancel:", evaluate(ws, "window.__TAURI_INTERNALS__.invoke('plugin:barcode-scanner|cancel').then(() => 'ok', e => 'ERR ' + e)"), flush=True)
            time.sleep(2)
            print("  scan result after cancel:", evaluate(ws, "window.__scan"), flush=True)
            results[name]["alive_after_cancel"] = alive()
            print("  app alive after cancel:", results[name]["alive_after_cancel"], flush=True)
        except Exception as e:
            print("  CDP lost:", e, flush=True)
    else:
        break

log = sh("logcat", "-d", "-v", "threadtime", check=False)
open(os.path.join(OUT, "logcat.txt"), "w").write(log)
lines = log.splitlines()
crash = [i for i, l in enumerate(lines) if "FATAL EXCEPTION" in l or "Fatal signal" in l or "ANR in" in l]
for i in crash:
    print("\n".join(lines[max(0, i - 2):i + 60]))
json.dump(results, open(os.path.join(OUT, "results.json"), "w"), indent=2)
crashed = bool(crash) or not all(r["alive_after_8s"] for r in results.values())
print("RESULT:", "CRASHED" if crashed else "NO CRASH")
sys.exit(1 if crashed or not spark_ok or not explorer_ok else 0)
