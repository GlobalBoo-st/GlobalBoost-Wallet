# Generates the original SVG artwork used in the wallet UI (no third-party imagery).
import math, random, sys, os
OUT = sys.argv[1]
random.seed(7)

def cube(cx, cy, s, top, left, right, stroke, sw=1.2, op=1):
    # isometric cube centred at top-face centre cx,cy with edge s
    h = s * 0.5
    w = s * 0.866
    t = f"M{cx},{cy-h} L{cx+w},{cy} L{cx},{cy+h} L{cx-w},{cy} Z"
    l = f"M{cx-w},{cy} L{cx},{cy+h} L{cx},{cy+h+s} L{cx-w},{cy+s} Z"
    r = f"M{cx+w},{cy} L{cx},{cy+h} L{cx},{cy+h+s} L{cx+w},{cy+s} Z"
    return (f'<g opacity="{op}"><path d="{l}" fill="{left}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>'
            f'<path d="{r}" fill="{right}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>'
            f'<path d="{t}" fill="{top}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/></g>')

def stars(n, W, H, maxr=1.4, colors=("#7dd3fc", "#c4b5fd", "#e2e8f0")):
    o = []
    for _ in range(n):
        x, y, r = random.uniform(0, W), random.uniform(0, H), random.uniform(.3, maxr)
        o.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.2f}" fill="{random.choice(colors)}" opacity="{random.uniform(.25,.9):.2f}"/>')
    return "".join(o)

DEFS = '''<defs>
<radialGradient id="gA" cx="22%" cy="35%" r="60%"><stop offset="0" stop-color="#38BDF8" stop-opacity=".30"/><stop offset="1" stop-color="#38BDF8" stop-opacity="0"/></radialGradient>
<radialGradient id="gB" cx="82%" cy="70%" r="55%"><stop offset="0" stop-color="#A855F7" stop-opacity=".28"/><stop offset="1" stop-color="#A855F7" stop-opacity="0"/></radialGradient>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1424"/><stop offset="1" stop-color="#070a12"/></linearGradient>
<linearGradient id="top" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e3a5f"/><stop offset="1" stop-color="#16263f"/></linearGradient>
<linearGradient id="topHot" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7dd3fc"/><stop offset="1" stop-color="#38BDF8"/></linearGradient>
<linearGradient id="link" x1="0" x2="1"><stop offset="0" stop-color="#38BDF8" stop-opacity=".1"/><stop offset=".5" stop-color="#38BDF8"/><stop offset="1" stop-color="#A855F7" stop-opacity=".2"/></linearGradient>
<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="soft" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="18"/></filter>
<pattern id="grid" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M34 0H0V34" fill="none" stroke="#1e293b" stroke-width=".7"/></pattern>
</defs>'''

def hero():
    W, H = 1200, 280
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">', DEFS,
         f'<rect width="{W}" height="{H}" fill="url(#bg)"/>', f'<rect width="{W}" height="{H}" fill="url(#grid)" opacity=".55"/>',
         f'<rect width="{W}" height="{H}" fill="url(#gA)"/>', f'<rect width="{W}" height="{H}" fill="url(#gB)"/>', stars(140, W, H)]
    # chain of blocks rising to the right
    pts = []
    for i in range(9):
        x = 470 + i * 78
        y = 205 - i * 14 + (12 if i % 2 else 0)
        pts.append((x, y))
    path = "M" + " L".join(f"{x},{y+18}" for x, y in pts)
    o.append(f'<path d="{path}" fill="none" stroke="url(#link)" stroke-width="2.4" stroke-dasharray="2 7" stroke-linecap="round"/>')
    for i, (x, y) in enumerate(pts):
        hot = i == len(pts) - 1
        s = 26 if not hot else 34
        if hot:
            o.append(f'<circle cx="{x}" cy="{y+14}" r="64" fill="#38BDF8" opacity=".22" filter="url(#soft)"/>')
        o.append(cube(x, y, s, "url(#topHot)" if hot else "url(#top)", "#0f2036" if not hot else "#0e7490",
                      "#0b1729" if not hot else "#0c4a6e", "#38BDF8" if hot else "#2b4a6f", 1.3, 1 if hot else .55 + i * .05))
    # orbit ring + hexagon on the right
    cx, cy = 1110, 64
    o.append(f'<circle cx="{cx}" cy="{cy}" r="46" fill="none" stroke="#A855F7" stroke-opacity=".5" stroke-width="1.2" stroke-dasharray="3 6"/>')
    hexp = " ".join(f"{cx+30*math.cos(math.radians(60*k-30)):.1f},{cy+30*math.sin(math.radians(60*k-30)):.1f}" for k in range(6))
    o.append(f'<polygon points="{hexp}" fill="#A855F7" fill-opacity=".12" stroke="#c084fc" stroke-width="1.5" filter="url(#glow)"/>')
    # data streaks
    for k in range(14):
        y = random.uniform(30, H - 20); x = random.uniform(380, 1150); L = random.uniform(30, 120)
        c = random.choice(["#38BDF8", "#A855F7", "#22C55E"])
        o.append(f'<line x1="{x:.0f}" y1="{y:.0f}" x2="{x+L:.0f}" y2="{y:.0f}" stroke="{c}" stroke-opacity="{random.uniform(.15,.45):.2f}" stroke-width="1.2" stroke-linecap="round"/>')
    o.append('</svg>')
    return "".join(o)

def chip():
    W, H = 640, 220
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">', DEFS,
         f'<rect width="{W}" height="{H}" fill="url(#bg)"/>', f'<rect width="{W}" height="{H}" fill="url(#grid)" opacity=".5"/>',
         f'<rect width="{W}" height="{H}" fill="url(#gB)"/>', stars(60, W, H, 1.1)]
    cx, cy, s = 470, 110, 70
    # circuit traces
    for k in range(18):
        side = k % 4
        off = (k // 4 - 2) * 16
        if side == 0: x1, y1, x2, y2, x3, y3 = cx - s, cy + off, cx - s - 60, cy + off, cx - s - 60 - random.uniform(40, 200), cy + off + random.choice([-24, 0, 24])
        elif side == 1: x1, y1, x2, y2, x3, y3 = cx + s, cy + off, cx + s + 40, cy + off, cx + s + 40 + random.uniform(20, 80), cy + off + random.choice([-20, 20])
        elif side == 2: x1, y1, x2, y2, x3, y3 = cx + off, cy - s, cx + off, cy - s - 20, cx + off + random.choice([-30, 30]), cy - s - 60
        else: x1, y1, x2, y2, x3, y3 = cx + off, cy + s, cx + off, cy + s + 20, cx + off + random.choice([-30, 30]), cy + s + 60
        c = random.choice(["#38BDF8", "#38BDF8", "#22C55E", "#A855F7"])
        o.append(f'<polyline points="{x1:.0f},{y1:.0f} {x2:.0f},{y2:.0f} {x3:.0f},{y3:.0f}" fill="none" stroke="{c}" stroke-opacity=".55" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>')
        o.append(f'<circle cx="{x3:.0f}" cy="{y3:.0f}" r="3" fill="{c}" filter="url(#glow)"/>')
    o.append(f'<circle cx="{cx}" cy="{cy}" r="90" fill="#38BDF8" opacity=".16" filter="url(#soft)"/>')
    o.append(f'<rect x="{cx-s}" y="{cy-s}" width="{2*s}" height="{2*s}" rx="14" fill="#0d1b2e" stroke="#38BDF8" stroke-width="2"/>')
    for k in range(7):
        p = cx - s + 14 + k * 19
        for (a, b, c2, d) in [(p, cy - s - 9, p, cy - s), (p, cy + s, p, cy + s + 9), (cx - s - 9, p, cx - s, p), (cx + s, p, cx + s + 9, p)]:
            o.append(f'<line x1="{a}" y1="{b}" x2="{c2}" y2="{d}" stroke="#7dd3fc" stroke-width="3" stroke-linecap="round"/>')
    o.append(f'<rect x="{cx-40}" y="{cy-40}" width="80" height="80" rx="8" fill="url(#topHot)" opacity=".18" stroke="#7dd3fc" stroke-opacity=".6"/>')
    hexp = " ".join(f"{cx+26*math.cos(math.radians(60*k-30)):.1f},{cy+26*math.sin(math.radians(60*k-30)):.1f}" for k in range(6))
    o.append(f'<polygon points="{hexp}" fill="none" stroke="#e0f2fe" stroke-width="2.2" filter="url(#glow)"/>')
    o.append('</svg>')
    return "".join(o)

def empty(kind):
    W, H = 220, 150
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}">', DEFS,
         f'<ellipse cx="110" cy="126" rx="78" ry="10" fill="#38BDF8" opacity=".08"/>', stars(18, W, 90, 1)]
    if kind == "tx":
        for i, (x, y, hot) in enumerate([(64, 64, 0), (110, 46, 0), (156, 64, 1)]):
            o.append(cube(x, y, 24, "url(#topHot)" if hot else "url(#top)", "#0f2036", "#0b1729", "#38BDF8" if hot else "#2b4a6f", 1.3, 1 if hot else .7))
        o.append('<path d="M86 88 L98 82 M122 82 L134 88" stroke="#38BDF8" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round"/>')
    elif kind == "book":
        o.append('<rect x="70" y="26" width="80" height="96" rx="8" fill="#0f2036" stroke="#2b4a6f" stroke-width="1.5"/>')
        o.append('<circle cx="110" cy="62" r="13" fill="none" stroke="#38BDF8" stroke-width="2"/>')
        o.append('<path d="M88 100c5-11 13-16 22-16s17 5 22 16" fill="none" stroke="#38BDF8" stroke-width="2" stroke-linecap="round"/>')
        o.append('<rect x="64" y="40" width="10" height="8" rx="2" fill="#A855F7"/><rect x="64" y="64" width="10" height="8" rx="2" fill="#A855F7"/><rect x="64" y="88" width="10" height="8" rx="2" fill="#A855F7"/>')
    elif kind == "coin":
        o.append('<circle cx="110" cy="70" r="46" fill="#38BDF8" opacity=".18" filter="url(#soft)"/>')
        o.append('<circle cx="110" cy="70" r="40" fill="#0f2036" stroke="#38BDF8" stroke-width="3"/>')
        o.append('<circle cx="110" cy="70" r="31" fill="none" stroke="#7dd3fc" stroke-opacity=".5" stroke-width="1.2" stroke-dasharray="3 4"/>')
        hexp = " ".join(f"{110+18*math.cos(math.radians(60*k-30)):.1f},{70+18*math.sin(math.radians(60*k-30)):.1f}" for k in range(6))
        o.append(f'<polygon points="{hexp}" fill="url(#topHot)" opacity=".9"/>')
    o.append('</svg>')
    return "".join(o)

def badge(kind, color):
    # achievement badge: hexagonal medal with a simple glyph
    W = 96
    hexp = " ".join(f"{48+40*math.cos(math.radians(60*k-90)):.1f},{48+40*math.sin(math.radians(60*k-90)):.1f}" for k in range(6))
    inner = " ".join(f"{48+33*math.cos(math.radians(60*k-90)):.1f},{48+33*math.sin(math.radians(60*k-90)):.1f}" for k in range(6))
    glyph = {
        "spark": '<path d="M48 26l5 15 15 5-15 5-5 15-5-15-15-5 15-5z" fill="#fff"/>',
        "cube": '<path d="M48 28l17 10v20L48 68 31 58V38z M31 38l17 10 17-10 M48 48v20" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>',
        "clock": '<circle cx="48" cy="48" r="17" fill="none" stroke="#fff" stroke-width="3"/><path d="M48 38v11l8 5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>',
        "bolt": '<path d="M52 26L36 52h11l-3 18 16-26H49z" fill="#fff"/>',
        "star": '<path d="M48 27l6 13 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z" fill="#fff"/>',
        "crown": '<path d="M30 60l4-24 10 12 4-16 4 16 10-12 4 24z" fill="#fff"/>',
        "fire": '<path d="M48 26c4 10 14 14 14 26a14 14 0 0 1-28 0c0-7 4-10 6-14 1 6 4 8 6 8-2-8 0-14 2-20z" fill="#fff"/>',
        "book": '<path d="M30 32h14a4 4 0 0 1 4 4v30a4 4 0 0 0-4-4H30zM66 32H52a4 4 0 0 0-4 4v30a4 4 0 0 1 4-4h14z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>',
    }[kind]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}"><defs><linearGradient id="m" x1="0" y1="0" x2="1" y2="1">'
            f'<stop offset="0" stop-color="{color}"/><stop offset="1" stop-color="{color}" stop-opacity=".55"/></linearGradient></defs>'
            f'<polygon points="{hexp}" fill="url(#m)"/><polygon points="{inner}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/>{glyph}</svg>')

os.makedirs(OUT, exist_ok=True)
open(f"{OUT}/hero-chain.svg", "w").write(hero())
open(f"{OUT}/mining-chip.svg", "w").write(chip())
for k in ("tx", "book", "coin"): open(f"{OUT}/empty-{k}.svg", "w").write(empty(k))
for k, c in [("spark", "#38BDF8"), ("cube", "#A855F7"), ("clock", "#22C55E"), ("bolt", "#F59E0B"), ("star", "#EAB308"), ("crown", "#F472B6"), ("fire", "#EF4444"), ("book", "#14B8A6")]:
    open(f"{OUT}/badge-{k}.svg", "w").write(badge(k, c))
print("ok")
