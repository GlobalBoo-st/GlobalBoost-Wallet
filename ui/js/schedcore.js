// Mining schedule logic shared by the Schedule page and the simulator. It mirrors
// gbcore::schedule (Rust), which is what actually runs the miner.
export const DAY = 1440;
export const WEEK = 7 * DAY;
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export const parseHHMM = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (mi > 59 || h > 24 || (h === 24 && mi)) return null;
  return h * 60 + mi;
};
export const fmtHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const fmtClock = (min) => {
  const d = new Date(2000, 0, 1, Math.floor((min % DAY) / 60), min % 60);
  return min === DAY ? 'midnight' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};
export const fmtDur = (min) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};

/** Window length in minutes; an end at or before the start runs past midnight. */
export function winLen(w) {
  const s = parseHHMM(w.start), e = parseHHMM(w.end);
  if (s == null || e == null) return 0;
  if (e === s) return 0; // start == end: not a window (the scheduler skips it too)
  return e > s ? e - s : DAY - s + e;
}
export const crossesMidnight = (w) => parseHHMM(w.start) + winLen(w) > DAY;

export function covers(w, weekMin) {
  if (!w.enabled || !(w.threads > 0)) return false;
  const s = parseHHMM(w.start), len = winLen(w);
  if (s == null || !len) return false;
  return (w.days || []).some((d) => ((weekMin - (d * DAY + s)) % WEEK + WEEK) % WEEK < len);
}

export function desired(sch, weekMin) {
  let best = null;
  for (const w of sch.windows || []) if (covers(w, weekMin) && (!best || w.threads > best.threads)) best = w;
  return best ? { threads: best.threads, window: best } : { threads: sch.outside || 0, window: null };
}

export function nextChange(sch, weekMin) {
  const now = desired(sch, weekMin);
  const edges = new Set();
  for (const w of sch.windows || []) {
    if (!w.enabled || !(w.threads > 0)) continue;
    const s = parseHHMM(w.start), len = winLen(w);
    for (const d of w.days || []) { edges.add((d * DAY + s) % WEEK); edges.add((d * DAY + s + len) % WEEK); }
  }
  const ahead = [...edges].map((e) => (e - weekMin + WEEK) % WEEK).filter((d) => d > 0).sort((a, b) => a - b);
  for (const d of ahead) {
    const w = desired(sch, (weekMin + d) % WEEK);
    if (w.threads !== now.threads || w.window?.id !== now.window?.id) return { inMin: d, want: w };
  }
  return null;
}

export const nowWeekMinute = (date = new Date()) => date.getDay() * DAY + date.getHours() * 60 + date.getMinutes();

/** Pieces of a window per display row: [{day, from, to, cont}] (cont = continues from the day before). */
export function pieces(w) {
  const s = parseHHMM(w.start), len = winLen(w);
  if (s == null || !len) return [];
  const out = [];
  for (const d of w.days || []) {
    out.push({ day: d, from: s, to: Math.min(DAY, s + len), cont: false, split: s + len > DAY });
    if (s + len > DAY) out.push({ day: (d + 1) % 7, from: 0, to: s + len - DAY, cont: true, split: true });
  }
  return out;
}

/** Overlapping stretches between enabled windows, per 15-minute slot. */
export function overlapMap(sch) {
  const slots = Array.from({ length: 7 * 96 }, () => []);
  for (const w of sch.windows || []) {
    if (!w.enabled || !(w.threads > 0)) continue;
    for (let i = 0; i < slots.length; i++) if (covers(w, i * 15)) slots[i].push(w);
  }
  return slots;
}

/** For one window: the other windows it overlaps, with the day names. */
export function overlapsOf(sch, id, slots = overlapMap(sch)) {
  const hits = new Map();
  slots.forEach((ws, i) => {
    if (ws.length < 2 || !ws.some((w) => w.id === id)) return;
    for (const o of ws) if (o.id !== id) { const e = hits.get(o.id) || { w: o, days: new Set() }; e.days.add(Math.floor(i / 96)); hits.set(o.id, e); }
  });
  return [...hits.values()];
}

export function validateWindow(w, cores) {
  const errs = {};
  if (!(w.days || []).length) errs.days = 'Pick at least one day.';
  if (parseHHMM(w.start) == null || parseHHMM(w.end) == null) errs.time = 'Use times like 22:00.';
  else if (parseHHMM(w.start) === parseHHMM(w.end) || parseHHMM(w.start) >= DAY) errs.time = 'Start and end can’t be the same. Tick All day for 24 hours.';
  if (!(w.threads >= 1 && w.threads <= cores)) errs.threads = `Threads must be 1 to ${cores}.`;
  if ((w.name || '').length > 32) errs.name = 'Name is too long (32 characters max).';
  return errs;
}
