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
    pid = sh("shell", "pidof", PKG)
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
  const r = document.querySelector('.spark-run .spark-head'), svg = document.getElementById('spark');
  const b = r && r.getBBox ? r.getBBox() : null, cs = r ? getComputedStyle(r) : null, sb = svg ? svg.getBoundingClientRect() : null;
  return { ua: navigator.userAgent.replace(/.*(Chrome\\/[0-9.]+).*/, '$1'), reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    body: document.body.className, inner: [innerWidth, innerHeight], svg: sb && [sb.width, sb.height],
    bbox: b && [b.x, b.y, b.width, b.height], len: r && r.getTotalLength ? Math.round(r.getTotalLength()) : null,
    anim: cs && [cs.animationName, cs.animationPlayState, cs.strokeDasharray, cs.strokeDashoffset, cs.display],
    runDisplay: getComputedStyle(document.querySelector('.spark-run')).display };
})())"""


def edge_pixels(tag):
    # Count spark-colored pixels (bright red or white) within 8 px of the left and right edges, over 4 frames.
    import struct, zlib
    hits = 0
    for k in range(4):
        png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
        open(os.path.join(OUT, f"{tag}-{k}.png"), "wb").write(png)
        try:
            from PIL import Image  # noqa
            import io
            im = Image.open(io.BytesIO(png)).convert("RGB"); w, h = im.size; px = im.load()
            for y in range(int(h * .1), int(h * .9), 2):
                for x in list(range(0, 8)) + list(range(w - 8, w)):
                    r, g, b = px[x, y]
                    if (r > 180 and g < 90 and b < 110) or (r > 230 and g > 230 and b > 230):
                        hits += 1
        except Exception as e:
            return f"no PIL: {e}"
        time.sleep(1.5)
    return hits


print("SPARK default:", evaluate(ws, SPARK_JS), flush=True)
print("SPARK edge pixels default:", edge_pixels("default"), flush=True)
# Now as a phone with "Remove animations" (or some battery savers) turned on
sh("shell", "settings", "put", "global", "animator_duration_scale", "0")
sh("shell", "settings", "put", "global", "transition_animation_scale", "0")
sh("shell", "settings", "put", "global", "window_animation_scale", "0")
sh("shell", "am", "force-stop", PKG)
sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
time.sleep(10)
ws = cdp_page()
print("SPARK animations off:", evaluate(ws, SPARK_JS), flush=True)
print("SPARK edge pixels animations off:", edge_pixels("noanim"), flush=True)
for k in ("animator_duration_scale", "transition_animation_scale", "window_animation_scale"):
    sh("shell", "settings", "put", "global", k, "1")
sh("shell", "am", "force-stop", PKG)
sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
time.sleep(10)
ws = cdp_page()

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
sys.exit(1 if crashed else 0)
