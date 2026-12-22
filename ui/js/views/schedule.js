// Mining schedule: weekly time windows, each with its own thread count.
// Layout: master switch · live status · week timeline (+ templates, outside-window
// setting) · editor for the selected window (time-range slider, day chips,
// threads slider). Changes save automatically; the backend runs the schedule.
import { $, esc, tip, ask, toast, debounce } from '../util.js';
import {
  DAY, DAY_NAMES, DAY_SHORT, DISPLAY_ORDER, parseHHMM, fmtHHMM, fmtClock, fmtDur, winLen, crossesMidnight,
  desired, nextChange, nowWeekMinute, pieces, overlapMap, overlapsOf, validateWindow,
} from '../schedcore.js';

const MAX_WINDOWS = 20;
const STEP = 15; // minutes per slider step

const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default {
  mount(root, ctx) {
    const { store, invoke, saveSettings } = ctx;
    const cores = Math.max(1, store.get().info?.cores || 4);
    const free1 = Math.max(1, cores - 1);
    let sch = structuredClone(store.get().settings.schedule || { enabled: false, outside: 0, windows: [] });
    sch.windows ||= [];
    let sel = sch.windows[0]?.id || null;
    let alive = true, saving = false, undo = null;
    let status = null;

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Mining schedule</h1><div class="sub">Start and stop the miner by time of day, with different threads for each window</div></div>
        <div class="grow"></div>
        <button class="sch-switch" id="sch-on" role="switch" aria-checked="false"><span class="knob" aria-hidden="true"></span><span class="lbl" id="sch-on-lbl">Schedule off</span></button>
      </div>
      <div class="banner" id="sch-banner"><div class="msg" id="sch-banner-msg"></div><button class="btn small" id="sch-retry">Retry</button></div>
      <div class="card pad sch-status" id="sch-status"><span class="pill" id="sch-pill" data-state="idle">OFF</span><span class="sch-status-txt" id="sch-status-txt" role="status" aria-live="polite"></span><span id="sch-override-tip"></span><button class="btn ghost small" id="sch-resume" hidden>Resume schedule now</button></div>
      <div class="sch-grid">
        <div class="card pad">
          <div class="section-label">Week<span class="grow"></span><span class="hint" id="sch-saved">Taller, brighter bars use more threads</span></div>
          <ul class="sch-week" id="sch-week" role="list" aria-label="Weekly schedule"></ul>
          <div class="sch-hours" id="sch-hours" aria-hidden="true"></div>
          <div class="sch-undo" id="sch-undo" role="status" aria-live="polite" hidden><span id="sch-undo-txt"></span><button class="btn small" id="sch-undo-btn">Undo</button></div>
          <div class="sch-add">
            <button class="btn primary small" id="sch-new">+ New window</button>
            <span class="muted">or start from</span>
            <button class="btn small" data-tpl="night">Overnight</button>
            <button class="btn small" data-tpl="weeknights" title="Sunday to Thursday nights, so it ends on weekday mornings">Weeknights</button>
            <button class="btn small" data-tpl="work">Work hours, light</button>
            <button class="btn small" data-tpl="weekend">Weekends</button>
          </div>
          <div class="section-label" style="margin-top:16px">Outside windows${tip('Applies whenever no window is active.')}</div>
          <div class="sch-outside">
            <div class="sch-seg" role="radiogroup" aria-label="Outside windows">
              <button class="btn small" role="radio" id="sch-out-stop">Stop the miner</button>
              <button class="btn small" role="radio" id="sch-out-run">Keep mining at…</button>
            </div>
            <div class="sch-threads" id="sch-out-box" hidden>
              <input type="range" id="sch-out-thr" min="1" max="${cores}" step="1" aria-label="Threads outside windows">
              <b class="mono" id="sch-out-val"></b>
            </div>
          </div>
        </div>
        <div class="card pad sch-editor" id="sch-editor"></div>
      </div>`;
    const el = (id) => $('#' + id, root);

    // ── saving (auto, debounced) ─────────────────────────────
    let hintTimer = null;
    const hint = (t, revert = false) => {
      clearTimeout(hintTimer);
      if (alive) el('sch-saved').textContent = t;
      if (revert) hintTimer = setTimeout(() => hint(invalidCount() ? 'A window needs fixing (marked in red)' : 'Taller, brighter bars use more threads'), 2000);
    };
    const invalidCount = () => sch.windows.filter((w) => Object.keys(validateWindow(w, cores)).length).length;
    // Always save: the scheduler simply skips a window that can't run (no days,
    // bad times), so one unfinished window never blocks the others.
    const persist = async () => {
      if (!alive && !pending) return;
      pending = false;
      saving = true; hint('Saving…');
      try {
        await saveSettings({ schedule: structuredClone(sch) });
        el('sch-banner')?.classList.remove('show');
        hint(invalidCount() ? 'Saved · a window needs fixing (marked in red)' : 'Saved', true);
        refreshStatus();
      } catch (e) {
        if (alive) { el('sch-banner-msg').textContent = `Couldn't save the schedule: ${e}`; el('sch-banner').dataset.kind = 'error'; el('sch-banner').classList.add('show'); }
      } finally { saving = false; }
    };
    let pending = false;
    const saveSoon = debounce(persist, 600);
    const changed = () => { pending = true; hint('Saving…'); saveSoon(); drawWeek(); drawStatus(); };
    el('sch-retry').addEventListener('click', persist);

    // ── master switch ────────────────────────────────────────
    const drawSwitch = () => {
      el('sch-on').setAttribute('aria-checked', String(!!sch.enabled));
      el('sch-on-lbl').textContent = sch.enabled ? 'Schedule on' : 'Schedule off';
    };
    el('sch-on').addEventListener('click', async () => {
      if (!sch.enabled) {
        // the schedule can only start the miner once mining is set up
        const st = store.get();
        try {
          const errs = await invoke('miner_validate', { form: { ...st.settings.miner, threads: st.settings.miner.threads || 1 } });
          if (errs?.length) { toast(`Finish mining setup first: ${errs[0].message}`, 'error'); return; }
        } catch { /* can't check: let the schedule report it */ }
      }
      sch.enabled = !sch.enabled;
      if (sch.enabled && !sch.windows.some((w) => w.enabled)) toast('Add a window so the schedule has something to run.');
      drawSwitch(); changed();
    });

    // ── status line ──────────────────────────────────────────
    const refreshStatus = () => invoke('schedule_status').then((s) => { status = s; drawStatus(); drawNow(); }).catch(() => {});
    function drawStatus() {
      if (!alive) return;
      const box = el('sch-status-txt'), pill = el('sch-pill');
      el('sch-resume').hidden = true; el('sch-override-tip').innerHTML = '';
      if (!sch.enabled) { pill.textContent = 'OFF'; pill.dataset.state = 'idle'; box.textContent = 'The schedule is off. Start and stop the miner on the Mining page.'; return; }
      const wm = nowWeekMinute();
      const now = desired(sch, wm), next = nextChange(sch, wm);
      // the miner never runs more threads than this PC has (the backend caps it too)
      const cap = (w) => (w && w.threads > cores ? { ...w, threads: cores } : w);
      Object.assign(now, cap(now)); if (next) next.want = cap(next.want);
      // "5:00 PM" today, "Sat 12:00 AM (in 2 d 7 h)" further away
      const when = (inMin) => {
        const at = (wm + inMin) % (7 * DAY);
        const day = Math.floor(at / DAY);
        const far = inMin >= DAY - (wm % DAY) ; // not today
        const rel = inMin >= 60 * 24 ? ` (in ${Math.floor(inMin / DAY)} d ${Math.floor((inMin % DAY) / 60)} h)` : inMin >= 120 ? ` (in ${fmtDur(inMin)})` : '';
        return `${far ? `${DAY_SHORT[day]} ` : ''}${fmtClock(at % DAY)}${rel}`;
      };
      const what = (wnt) => (wnt.window ? `<b>${esc(wnt.window.name)}</b> (${wnt.threads} thread${wnt.threads === 1 ? '' : 's'})` : wnt.threads ? `outside windows at ${wnt.threads} thread${wnt.threads === 1 ? '' : 's'}` : 'stop');
      const nextTxt = next ? ` — until ${esc(when(next.inMin))}, then ${what(next.want)}` : '';
      if (status?.overridden) {
        pill.textContent = 'MANUAL'; pill.dataset.state = 'paused';
        box.innerHTML = `Manual override: you started or stopped the miner yourself. The schedule takes over again${next ? ` at ${esc(when(next.inMin))}` : ' at the next change'}.`;
        el('sch-resume').hidden = false;
        el('sch-override-tip').innerHTML = tip('Pressing Start, Stop or Pause on the Mining page overrides the schedule until the next window starts or ends.');
        return;
      }
      if (status?.lastError) {
        pill.textContent = 'NEEDS SETUP'; pill.dataset.state = 'error';
        box.innerHTML = `The schedule couldn't start the miner: ${esc(status.lastError)} <a href="#mining">Go to Mining</a>`;
        return;
      }
      if (now.window) { pill.innerHTML = '<span aria-hidden="true">●</span> ON'; pill.dataset.state = 'mining'; box.innerHTML = `Now: <b>${esc(now.window.name)}</b> · ${now.threads} thread${now.threads === 1 ? '' : 's'}${nextTxt}`; }
      else if (now.threads) { pill.innerHTML = '<span aria-hidden="true">●</span> ON'; pill.dataset.state = 'mining'; box.innerHTML = `Now: outside all windows · mining at ${now.threads} thread${now.threads === 1 ? '' : 's'}${nextTxt}`; }
      else { pill.textContent = 'WAITING'; pill.dataset.state = 'idle'; box.innerHTML = sch.windows.some((w) => w.enabled) ? `Now: outside all windows · miner stopped${nextTxt}` : 'No active windows yet. Add one below.'; }
    }
    el('sch-resume').addEventListener('click', async () => { try { await invoke('schedule_resume'); toast('The schedule is in charge again', 'ok'); refreshStatus(); } catch (e) { toast(String(e), 'error'); } });

    // ── week timeline ────────────────────────────────────────
    const intensity = (t) => Math.max(0, Math.min(1, t / cores));
    function drawWeek() {
      if (!alive) return;
      const slots = overlapMap(sch);
      const today = new Date().getDay();
      const firstPiece = new Set();
      const rows = DISPLAY_ORDER.map((d) => {
        const bars = sch.windows.flatMap((w) => pieces(w).filter((p) => p.day === d).map((p) => ({ w, p })));
        const barHtml = bars.map(({ w, p }) => {
          const k = intensity(w.threads), h = 8 + Math.round(16 * k);
          const left = (p.from / DAY) * 100, width = ((p.to - p.from) / DAY) * 100;
          const bad = Object.keys(validateWindow(w, cores)).length > 0;
          const cls = ['sch-bar', w.enabled ? '' : 'off', w.id === sel ? 'sel' : '', p.split ? (p.cont ? 'cont-l' : 'cont-r') : '', k >= 0.6 ? 'dark' : '', bad ? 'invalid' : ''].join(' ');
          const ov = overlapsOf(sch, w.id, slots).filter((o) => o.days.has(d)).map((o) => o.w.name).join(', ');
          // one Tab stop per window (its first piece); arrow keys move between windows
          const tab = firstPiece.has(w.id) ? -1 : 0; firstPiece.add(w.id);
          const label = `${w.name || 'Window'}, ${fmtHHMM(parseHHMM(w.start))} to ${w.end === '24:00' ? '24:00' : fmtHHMM(parseHHMM(w.end))}${crossesMidnight(w) ? ' next day' : ''}, ${w.threads} threads${p.cont ? `, continued from ${DAY_NAMES[(d + 6) % 7]}` : ''}${ov ? `, overlaps ${ov}` : ''}${w.enabled ? '' : ', off'}${bad ? ', needs fixing' : ''}`;
          return `<button class="${cls}" data-id="${esc(w.id)}" tabindex="${tab}" style="left:${left}%;width:${width}%;height:${h}px;--k:${(0.25 + 0.65 * k).toFixed(2)}" aria-label="${esc(label)}" title="${esc(label)}"><span>${p.cont ? '↩ ' : ''}${esc(w.name || 'Window')} · ${w.threads}</span></button>`;
        }).join('');
        // hatched overlay where windows overlap (merged runs of 15-minute slots)
        let ovHtml = '';
        for (let i = 0; i < 96; i++) {
          if (slots[d * 96 + i].length < 2) continue;
          let j = i; while (j + 1 < 96 && slots[d * 96 + j + 1].length >= 2) j++;
          ovHtml += `<i class="sch-ov" style="left:${(i / 96) * 100}%;width:${((j - i + 1) / 96) * 100}%"></i>`;
          i = j;
        }
        const base = sch.outside > 0 ? '<i class="sch-base"></i>' : '';
        return `<li class="sch-row${d === today ? ' today' : ''}" aria-label="${DAY_NAMES[d]}"><span class="sch-day-lbl">${DAY_SHORT[d]}</span>
          <div class="sch-track" data-day="${d}">${base}${barHtml}${ovHtml}<i class="sch-now" hidden></i></div></li>`;
      }).join('');
      el('sch-week').innerHTML = rows;
      drawNow();
    }
    el('sch-hours').innerHTML = Array.from({ length: 9 }, (_, i) => `<span style="left:${(i / 8) * 100}%" class="${i % 2 ? 'odd' : ''}">${String(i * 3).padStart(2, '0')}</span>`).join('');
    function drawNow() {
      if (!alive) return;
      const d = new Date(), m = d.getHours() * 60 + d.getMinutes();
      root.querySelectorAll('.sch-now').forEach((n) => { n.hidden = +n.parentElement.dataset.day !== d.getDay(); n.style.left = `${(m / DAY) * 100}%`; });
    }
    // Drag across empty time to draw a window (snapped to 15 minutes); a plain click
    // still makes a 2-hour window.
    let drew = false;
    el('sch-week').addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.sch-bar')) return;
      const track = e.target.closest('.sch-track');
      if (!track) return;
      const r = track.getBoundingClientRect();
      // snap down to the quarter hour (like a click, which starts at the hour), right edge = 24:00
      const at = (x) => { const m = ((x - r.left) / r.width) * DAY; return m >= DAY - 8 ? DAY : Math.max(0, Math.min(DAY, Math.floor(m / 15) * 15)); };
      const x0 = e.clientX, m0 = at(x0);
      let ghost = null, a = m0, b = m0;
      const move = (ev) => {
        if (!ghost && Math.abs(ev.clientX - x0) < 8) return;
        if (!ghost) { ghost = document.createElement('div'); ghost.className = 'sch-ghost'; track.appendChild(ghost); try { track.setPointerCapture(e.pointerId); } catch { /* fine */ } }
        const m = at(ev.clientX); a = Math.min(m0, m); b = Math.max(m0, m);
        ghost.style.left = `${(a / DAY) * 100}%`; ghost.style.width = `${((b - a) / DAY) * 100}%`;
        ghost.textContent = b - a >= 60 ? `${fmtHHMM(a)}–${b === DAY ? '24:00' : fmtHHMM(b)}` : '';
      };
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        if (!ghost) return;
        ghost.remove(); drew = true; setTimeout(() => { drew = false; }, 0);
        if (b - a >= 15) addWindow({ name: '', days: [+track.dataset.day], start: fmtHHMM(a), end: b === DAY ? '24:00' : fmtHHMM(b), threads: free1 });
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    el('sch-week').addEventListener('click', (e) => {
      if (drew) return; // that was a drag
      const bar = e.target.closest('.sch-bar');
      if (bar) { selectWindow(bar.dataset.id, e.detail === 0); return; }
      const track = e.target.closest('.sch-track');
      if (!track) return;
      // click on empty time: a 2-hour window starting at that hour
      const r = track.getBoundingClientRect();
      const hour = Math.max(0, Math.min(22, Math.floor(((e.clientX - r.left) / r.width) * 24)));
      addWindow({ name: '', days: [+track.dataset.day], start: fmtHHMM(hour * 60), end: fmtHHMM(hour * 60 + 120), threads: free1 });
    });

    // Select a window: redraw, keep focus on its bar (keyboard) and bring the
    // editor into view when it sits below the timeline (narrow windows).
    function selectWindow(id, fromKeyboard) {
      sel = id; drawWeek(); drawEditor();
      if (fromKeyboard) root.querySelector(`.sch-bar[data-id="${CSS.escape(id)}"][tabindex="0"]`)?.focus();
      const ed = el('sch-editor');
      if (getComputedStyle(root.querySelector('.sch-grid')).gridTemplateColumns.split(' ').length === 1) ed.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    el('sch-week').addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || !e.target.classList.contains('sch-bar')) return;
      const stops = [...root.querySelectorAll('.sch-bar[tabindex="0"]')];
      const i = stops.indexOf(e.target); if (i < 0) return;
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? stops.length - 1 : (i + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1) + stops.length) % stops.length;
      e.preventDefault(); stops[n].focus();
    });

    // ── add / templates / delete ─────────────────────────────
    function addWindow(w) {
      if (sch.windows.length >= MAX_WINDOWS) { toast(`You can have up to ${MAX_WINDOWS} windows.`, 'error'); return; }
      const win = { enabled: true, ...w, id: newId() };
      if (!win.name) win.name = `Window ${sch.windows.length + 1}`;
      sch.windows.push(win); sel = win.id;
      changed(); drawEditor();
      el('sch-editor').querySelector('#se-name')?.focus();
    }
    const TEMPLATES = {
      night: () => ({ name: 'Overnight', days: [0, 1, 2, 3, 4, 5, 6], start: '22:00', end: '07:00', threads: free1 }),
      weeknights: () => ({ name: 'Weeknights', days: [0, 1, 2, 3, 4], start: '22:00', end: '07:00', threads: free1 }),
      work: () => ({ name: 'Work hours, light', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', threads: Math.max(1, Math.round(cores / 4)) }),
      weekend: () => ({ name: 'Weekends', days: [6, 0], start: '00:00', end: '24:00', threads: Math.max(1, cores - 2) }),
    };
    root.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => addWindow(TEMPLATES[b.dataset.tpl]())));
    el('sch-new').addEventListener('click', () => addWindow({ name: '', days: [new Date().getDay()], start: '22:00', end: '07:00', threads: free1 }));
    el('sch-undo-btn').addEventListener('click', () => {
      if (!undo) return;
      sch.windows.splice(Math.min(undo.index, sch.windows.length), 0, undo.w); sel = undo.w.id; undo = null;
      el('sch-undo').hidden = true; changed(); drawEditor();
      el('sch-editor').querySelector('#se-name')?.focus();
    });

    // ── outside windows ──────────────────────────────────────
    function drawOutside() {
      const run = sch.outside > 0;
      el('sch-out-stop').setAttribute('aria-checked', String(!run)); el('sch-out-run').setAttribute('aria-checked', String(run));
      el('sch-out-box').hidden = !run;
      el('sch-out-thr').value = String(run ? sch.outside : free1);
      el('sch-out-val').textContent = `${run ? sch.outside : free1} of ${cores}`;
      el('sch-out-thr').setAttribute('aria-valuetext', `${run ? sch.outside : free1} threads`);
      el('sch-out-stop').tabIndex = run ? -1 : 0; el('sch-out-run').tabIndex = run ? 0 : -1;
    }
    root.querySelector('.sch-seg').addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const toRun = !(sch.outside > 0);
      (toRun ? el('sch-out-run') : el('sch-out-stop')).click();
      (toRun ? el('sch-out-run') : el('sch-out-stop')).focus();
    });
    el('sch-out-stop').addEventListener('click', () => { sch.outside = 0; drawOutside(); changed(); });
    el('sch-out-run').addEventListener('click', () => { sch.outside = sch.outside || Math.max(1, Math.round(cores / 4)); drawOutside(); changed(); });
    el('sch-out-thr').addEventListener('input', (e) => { sch.outside = +e.target.value; el('sch-out-val').textContent = `${sch.outside} of ${cores}`; e.target.setAttribute('aria-valuetext', `${sch.outside} threads`); changed(); });

    // ── editor ───────────────────────────────────────────────
    const cpuHint = (t) => {
      if (t > cores) return { cls: 'warn', txt: `This computer has ${cores} threads, so the miner uses ${cores}.` };
      const pct = Math.round((t / cores) * 100);
      if (t >= cores) return { cls: 'warn', txt: `Uses every thread (${pct}% CPU). The PC may feel slow and run warm.` };
      if (t === cores - 1) return { cls: '', txt: `${t} of ${cores} threads ≈ ${pct}% CPU. Uses all but one thread, so your PC stays usable.` };
      return { cls: '', txt: `${t} of ${cores} threads ≈ ${pct}% CPU · leaves ${cores - t} free for normal use.` };
    };
    function drawEditor() {
      if (!alive) return;
      const box = el('sch-editor');
      const w = sch.windows.find((x) => x.id === sel);
      if (!w) {
        box.innerHTML = `<div class="sch-editor-empty"><b>${sch.windows.length ? 'Select a window on the timeline to edit it.' : 'No windows yet.'}</b><span>${sch.windows.length ? 'Or add a new one on the left.' : 'Pick a template under the week grid, or drag on the grid to draw your own. Until then the schedule never starts the miner.'}</span></div>`;
        return;
      }
      const s = parseHHMM(w.start), e = parseHHMM(w.end);
      const allDay = s === 0 && e === DAY;
      box.innerHTML = `
        <div class="section-label">Edit window</div>
        <div class="field"><label for="se-name">Name</label><input id="se-name" type="text" maxlength="32" placeholder="e.g. Weeknights" value="${esc(w.name)}"><div class="err" id="se-name-err"></div></div>
        <label class="check"><input type="checkbox" id="se-on" ${w.enabled ? 'checked' : ''}> Use this window</label>
        <div class="field">
          <label id="se-time-lbl">Time</label>
          <div class="sch-readout mono" id="se-readout"></div>
          <div class="sch-range" id="se-range" aria-labelledby="se-time-lbl">
            <div class="track"></div><div class="fill a"></div><div class="fill b"></div>
            <div class="thumb" id="se-t0" role="slider" tabindex="0" aria-label="Start time" aria-valuemin="0" aria-valuemax="95"></div>
            <div class="thumb" id="se-t1" role="slider" tabindex="0" aria-label="End time" aria-valuemin="1" aria-valuemax="96"></div>
          </div>
          <div class="sch-scale" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
          <label class="check"><input type="checkbox" id="se-allday" ${allDay ? 'checked' : ''}> All day</label>
          <div class="err" id="se-time-err"></div>
        </div>
        <div class="field">
          <label id="se-days-lbl">Days${tip('A window that runs past midnight belongs to the day it starts on.')}</label>
          <div class="sch-days" role="group" aria-label="Days">${DISPLAY_ORDER.map((d) => `<button class="sch-day" data-d="${d}" aria-pressed="${w.days.includes(d)}" aria-label="${DAY_NAMES[d]}">${DAY_SHORT[d]}</button>`).join('')}</div>
          <div class="sch-presets"><button class="btn ghost small" data-days="0,1,2,3,4,5,6">Every day</button><button class="btn ghost small" data-days="1,2,3,4,5">Weekdays</button><button class="btn ghost small" data-days="6,0">Weekends</button><button class="btn ghost small" data-days="0,1,2,3,4" title="For overnight windows that should end on weekday mornings">Sun–Thu nights</button></div>
          <div class="err" id="se-days-err"></div>
        </div>
        <div class="field">
          <label for="se-thr">Threads <b class="mono" id="se-thr-val"></b></label>
          <div class="sch-threads"><input type="range" id="se-thr" min="1" max="${cores}" step="1" value="${Math.min(cores, w.threads)}"></div>
          <div class="sch-cpu" id="se-cpu"></div>
          <div class="err" id="se-thr-err"></div>
        </div>
        <div class="sch-ov-note" id="se-ov" hidden></div>
        <div class="sch-editor-foot"><button class="btn ghost small" id="se-dup">Duplicate</button><span class="grow"></span><button class="btn danger small" id="se-del">Delete window</button></div>`;
      const q = (id) => $('#' + id, box);

      const showErrs = () => {
        const errs = validateWindow(w, cores);
        q('se-name-err').textContent = errs.name || '';
        q('se-time-err').textContent = errs.time || '';
        q('se-days-err').textContent = errs.days || '';
        q('se-thr-err').textContent = errs.threads || '';
        const ov = overlapsOf(sch, w.id);
        q('se-ov').hidden = !ov.length || !w.enabled;
        if (ov.length) q('se-ov').textContent = `Overlaps ${ov.map((o) => `${o.w.name} on ${[...o.days].map((d) => DAY_SHORT[d]).join(', ')}`).join('; ')} · the highest thread count wins (${Math.max(w.threads, ...ov.map((o) => o.w.threads))}).`;
      };

      // time range
      const range = q('se-range'), t0 = q('se-t0'), t1 = q('se-t1');
      let a = Math.round(s / STEP), b = Math.round(e / STEP);
      const valText = (v, isEnd) => `${fmtClock(v * STEP)}${isEnd && v < a ? ', next day' : ''}`;
      const drawRange = () => {
        t0.style.left = `${(a / 96) * 100}%`; t1.style.left = `${(b / 96) * 100}%`;
        t0.setAttribute('aria-valuenow', a); t1.setAttribute('aria-valuenow', b);
        t0.setAttribute('aria-valuetext', valText(a, false)); t1.setAttribute('aria-valuetext', valText(b, true));
        const fa = range.querySelector('.fill.a'), fb = range.querySelector('.fill.b');
        if (b > a) { fa.style.left = `${(a / 96) * 100}%`; fa.style.width = `${((b - a) / 96) * 100}%`; fb.style.width = '0'; }
        else { fa.style.left = `${(a / 96) * 100}%`; fa.style.width = `${((96 - a) / 96) * 100}%`; fb.style.left = '0'; fb.style.width = `${(b / 96) * 100}%`; }
        const len = winLen(w);
        q('se-readout').textContent = `${fmtHHMM(a * STEP)} → ${b === 96 ? '24:00' : fmtHHMM(b * STEP)}${b <= a && b !== 96 ? ' next day' : ''} · ${len ? fmtDur(len) : '—'}`;
        q('se-allday').checked = a === 0 && b === 96;
      };
      const setRange = (na, nb) => {
        const pa = a, pb = b;
        a = Math.max(0, Math.min(95, na)); b = Math.max(1, Math.min(96, nb));
        if (a === b) { if (b !== pb) b = Math.min(96, a + 1); else a = Math.max(0, b - 1); } // never start == end
        w.start = fmtHHMM(a * STEP); w.end = b === 96 ? '24:00' : fmtHHMM(b * STEP);
        drawRange(); showErrs(); changed();
      };
      const keyStep = (ev, isEnd) => {
        const big = ev.shiftKey ? 4 : 1;
        const delta = { ArrowLeft: -big, ArrowDown: -big, ArrowRight: big, ArrowUp: big, PageDown: -4, PageUp: 4 }[ev.key];
        let v = isEnd ? b : a;
        if (delta) v += delta; else if (ev.key === 'Home') v = isEnd ? 1 : 0; else if (ev.key === 'End') v = isEnd ? 96 : 95; else return;
        ev.preventDefault();
        isEnd ? setRange(a, v) : setRange(v, b);
      };
      t0.addEventListener('keydown', (ev) => keyStep(ev, false));
      t1.addEventListener('keydown', (ev) => keyStep(ev, true));
      const drag = (thumb, isEnd) => thumb.addEventListener('pointerdown', (ev) => {
        ev.preventDefault(); thumb.focus(); thumb.setPointerCapture(ev.pointerId);
        const overnight = b <= a; // a drag keeps the window's shape: thumbs stop where they meet
        const move = (mv) => {
          const r = range.getBoundingClientRect();
          let v = Math.round(((mv.clientX - r.left) / r.width) * 96);
          if (!overnight) v = isEnd ? Math.max(a + 1, v) : Math.min(b - 1, v);
          isEnd ? setRange(a, v) : setRange(v, b);
        };
        const up = () => { thumb.removeEventListener('pointermove', move); thumb.removeEventListener('pointerup', up); thumb.removeEventListener('pointercancel', up); };
        thumb.addEventListener('pointermove', move); thumb.addEventListener('pointerup', up); thumb.addEventListener('pointercancel', up);
      });
      drag(t0, false); drag(t1, true);
      // clicking the track moves the nearer thumb
      range.addEventListener('pointerdown', (ev) => {
        if (ev.target.classList.contains('thumb')) return;
        const r = range.getBoundingClientRect();
        const v = Math.round(((ev.clientX - r.left) / r.width) * 96);
        Math.abs(v - a) <= Math.abs(v - b) ? (setRange(v, b), t0.focus()) : (setRange(a, v), t1.focus());
      });
      q('se-allday').addEventListener('change', (ev) => { if (ev.target.checked) setRange(0, 96); else setRange(88, 28); });

      // name / enabled
      q('se-name').addEventListener('input', (ev) => { w.name = ev.target.value; showErrs(); changed(); });
      q('se-name').addEventListener('blur', (ev) => { if (!ev.target.value.trim()) { w.name = `Window ${sch.windows.indexOf(w) + 1}`; ev.target.value = w.name; changed(); } });
      q('se-on').addEventListener('change', (ev) => { w.enabled = ev.target.checked; showErrs(); changed(); });

      // days
      const drawDays = () => box.querySelectorAll('.sch-day').forEach((c) => c.setAttribute('aria-pressed', String(w.days.includes(+c.dataset.d))));
      box.querySelectorAll('.sch-day').forEach((c) => c.addEventListener('click', () => {
        const d = +c.dataset.d;
        w.days = w.days.includes(d) ? w.days.filter((x) => x !== d) : [...w.days, d].sort();
        drawDays(); showErrs(); changed();
      }));
      box.querySelectorAll('[data-days]').forEach((p) => p.addEventListener('click', () => { w.days = p.dataset.days.split(',').map(Number); drawDays(); showErrs(); changed(); }));

      // threads
      const drawThr = () => {
        const t = w.threads, h = cpuHint(t);
        q('se-thr-val').textContent = `${t} of ${cores}`;
        q('se-cpu').textContent = h.txt; q('se-cpu').className = `sch-cpu ${h.cls}`;
        q('se-thr').setAttribute('aria-valuetext', `${t} threads, about ${Math.round((t / cores) * 100)}% CPU`);
      };
      q('se-thr').addEventListener('input', (ev) => { w.threads = +ev.target.value; drawThr(); showErrs(); changed(); });

      // duplicate / delete
      q('se-dup').addEventListener('click', () => addWindow({ ...structuredClone(w), id: undefined, name: `${w.name} (copy)`.slice(0, 32) }));
      q('se-del').addEventListener('click', async () => {
        const ok = await ask({ title: `Delete “${w.name}”?`, body: 'The schedule stops using this window. You can undo right after.', ok: 'Delete window', danger: true });
        if (!ok || !alive) return;
        const index = sch.windows.indexOf(w);
        sch.windows.splice(index, 1);
        undo = { w, index };
        sel = sch.windows[Math.max(0, index - 1)]?.id || null;
        el('sch-undo-txt').textContent = `Deleted “${w.name}”.`; el('sch-undo').hidden = false;
        clearTimeout(undoTimer); undoTimer = setTimeout(() => { undo = null; if (alive) el('sch-undo').hidden = true; }, 6000);
        changed(); drawEditor();
        (el('sch-editor').querySelector('#se-name') || el('sch-new')).focus();
      });

      drawRange(); drawThr(); showErrs();
    }
    let undoTimer = null;

    drawSwitch(); drawOutside(); drawWeek(); drawEditor(); drawStatus();
    refreshStatus();
    const timer = setInterval(refreshStatus, 15000);
    // reflect schedule changes made elsewhere (another window, reset)
    let seen = JSON.stringify(store.get().settings.schedule || null);
    const unsub = store.sub((st) => {
      const k = JSON.stringify(st.settings?.schedule || null);
      if (k === seen) return; seen = k;
      if (pending || saving) return; // our own save
      sch = structuredClone(st.settings.schedule || { enabled: false, outside: 0, windows: [] });
      sch.windows ||= [];
      if (!sch.windows.some((w) => w.id === sel)) sel = sch.windows[0]?.id || null;
      drawSwitch(); drawOutside(); drawWeek(); drawEditor(); drawStatus();
    });
    let lastMinerState = store.get().miner?.state;
    const unsubMiner = store.sub((st) => { const m = st.miner?.state; if (m !== lastMinerState) { lastMinerState = m; setTimeout(refreshStatus, 300); } });
    this._cleanup = () => {
      alive = false; clearInterval(timer); clearTimeout(undoTimer); clearTimeout(hintTimer); unsub(); unsubMiner();
      if (pending) persist(); // don't lose the last change when leaving quickly
    };
  },
  unmount() { this._cleanup?.(); },
};
