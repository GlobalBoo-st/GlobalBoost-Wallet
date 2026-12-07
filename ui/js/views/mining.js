// Mining view: header + state pill + controls, animated stage, telemetry tiles,
// validated configuration, toggleable raw miner log.
import { Stage, formatRate } from '../stage.js';
import { $, $$, esc, int, uptime, debounce, copy } from '../util.js';
import { pickFile } from '../backend.js';

const PILL = { idle: 'IDLE', starting: 'STARTING', dispatch: 'WORK DISPATCHED', mining: '● MINING', accepted: '✓ SHARE ACCEPTED', paused: 'PAUSED', stopped: 'STOPPED', error: 'ERROR' };
const FIELDS = ['url', 'address', 'login', 'password', 'algo', 'threads', 'binary', 'extra'];

function classify(l) {
  if (l.startsWith('$ ') || l.startsWith('--')) return 'l-cmd';
  if (/BLOCK SOLVED| Accepted \d/.test(l)) return 'l-share';
  if (/Rejected|fail|error|SW_ERR|Unknown algo/i.test(l)) return 'l-err';
  if (/Stale|retry|timeout/.test(l)) return 'l-warn';
  if (/New Block|New Work|connection established/.test(l)) return 'l-work';
  if (/TTF @|Hash rate|threads started/.test(l)) return 'l-rate';
  return '';
}

export default {
  mount(root, { store, invoke, toast }) {
    const { info, settings } = store.get();
    const form = structuredClone(settings.miner);
    if (!form.threads) form.threads = Math.max(1, info.cores - 1);
    const presetOf = (id) => info.presets.find((p) => p.id === id) || info.presets[3];

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Mining</h1><div class="sub">cpuminer-opt · yescrypt · BSTY</div></div>
        <span class="pill" id="pill" data-state="idle">IDLE</span>
        <div class="grow"></div>
        <button class="btn danger" id="stop">Stop</button>
        <button class="btn warn" id="pause">Pause</button>
        <button class="btn primary" id="start" style="min-width:128px">Start mining</button>
      </div>
      <div class="banner" id="banner"><div class="msg" id="banner-msg"></div><button class="btn ghost small" id="banner-x" aria-label="Dismiss">✕</button></div>
      <div class="mining">
        <div class="grid" style="gap:12px">
          <div class="stage" id="stage"><canvas id="stage-canvas" aria-label="Mining state animation" role="img"></canvas></div>
          <div class="grid g3">
            <div class="card tile" data-accent="positive"><div class="cap">Hashrate</div><div class="val" id="t-rate">—</div><div class="foot" id="t-rate-f">waiting for first report</div></div>
            <div class="card tile" data-accent="share" id="tile-acc"><div class="cap">Accepted shares</div><div class="val" id="t-acc">0</div><div class="foot" id="t-acc-f">0 submitted</div></div>
            <div class="card tile" id="tile-rej"><div class="cap">Stale / Rejected</div><div class="val" id="t-rej">0 / 0</div><div class="foot" id="t-rej-f">no errors</div></div>
            <div class="card tile"><div class="cap">Uptime</div><div class="val" id="t-up">00:00:00</div><div class="foot" id="t-up-f">not running</div></div>
            <div class="card tile" data-accent="brand"><div class="cap">Block height</div><div class="val" id="t-blk">—</div><div class="foot" id="t-blk-f">no work yet</div></div>
            <div class="card tile"><div class="cap">Engine</div><div class="val" id="t-eng">—</div><div class="foot" id="t-eng-f">—</div></div>
          </div>
        </div>
        <form class="card pad config" id="cfg" autocomplete="off" novalidate>
          <div class="section-label">Configuration<span class="grow"></span><span class="hint" id="lock-hint" hidden>stop to edit</span></div>
          <div class="field"><label for="preset">Pool / work source</label>
            <select id="preset">${info.presets.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
            <div class="hint" id="preset-hint"></div></div>
          <div class="field" data-f="url"><label for="url">Pool / RPC URL</label><input id="url" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
          <div class="field" data-f="address"><label for="address">Payout address</label>
            <div class="row"><input id="address" class="mono" type="text" spellcheck="false"><button type="button" class="btn ghost fixed" id="from-wallet" title="Create a new receiving address labelled “Mining payout”">From wallet</button></div>
            <div class="err"></div></div>
          <div class="row">
            <div class="field" data-f="login"><label for="login">Login</label><input id="login" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
            <div class="field" data-f="password"><label for="password">Password / options</label><input id="password" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
          </div>
          <hr class="divider">
          <div class="section-label" style="margin:4px 0 0">Engine</div>
          <div class="row">
            <div class="field" data-f="algo"><label for="algo">Algorithm</label><input id="algo" class="mono" type="text" list="algos" spellcheck="false"><datalist id="algos"><option value="yescrypt"></datalist><div class="err"></div></div>
            <div class="field" data-f="threads"><label for="threads">CPU threads <span class="muted">of ${info.cores}</span></label><input id="threads" class="mono" type="number" min="1" max="${info.cores}"><div class="err"></div></div>
          </div>
          <div class="field" data-f="binary"><label for="binary">Miner build</label><select id="binary" class="mono"></select><div class="err"></div></div>
          <div class="cpu-info">CPU  ${esc(info.cpuBrand || 'unknown')}\n     ${esc(info.cpuSummary)}</div>
          <div class="field" data-f="extra"><label for="extra">Extra arguments</label><input id="extra" class="mono" type="text" spellcheck="false" placeholder="--retry-pause=10 --stratum-keepalive">
            <div class="hint">Passed to cpuminer as-is. URL, login, threads and algorithm come from the fields above.</div><div class="err"></div></div>
          <label class="check"><input type="checkbox" id="lowprio"> Run miner at below-normal priority</label>
          <label class="check"><input type="checkbox" id="anim"> Animate mining stage</label>
        </form>
      </div>
      <div class="console-bar">
        <button class="toggle" id="log-toggle" aria-expanded="false" aria-controls="log"><svg viewBox="0 0 10 10"><path d="M2 1l6 4-6 4z"/></svg>MINER LOG</button>
        <span class="grow"></span>
        <button class="btn ghost small" id="log-copy" hidden>Copy</button>
        <button class="btn ghost small" id="log-clear" hidden>Clear</button>
      </div>
      <div class="log mono" id="log" hidden></div>`;

    const el = (id) => $('#' + id, root);
    const stage = new Stage(el('stage-canvas'));
    stage.setAnimations(settings.animations);
    let touched = new Set(), showAll = false, lastAccepted = store.get().miner.accepted, lastState = null, lastError = null;

    // ── binary options
    const bin = el('binary');
    const fillBinaries = () => {
      const opts = [`<option value="">Auto — ${esc(info.autoVariant || 'no bundled build found')}</option>`];
      for (const v of info.variants) opts.push(`<option value="${esc(v.stem)}" ${v.supported ? '' : 'disabled'}>${esc(v.stem)}${v.supported ? '' : '  (unsupported CPU)'}</option>`);
      if (form.binary && /[\\/]/.test(form.binary)) opts.push(`<option value="${esc(form.binary)}">${esc(form.binary)}</option>`);
      opts.push('<option value="__browse__">Browse…</option>');
      bin.innerHTML = opts.join('');
      bin.value = form.binary || '';
    };
    fillBinaries();

    // ── form <-> model
    const put = () => {
      el('preset').value = form.preset; el('url').value = form.url; el('address').value = form.payoutAddress;
      el('login').value = form.login; el('password').value = form.password; el('algo').value = form.algo;
      el('threads').value = form.threads; el('extra').value = form.extraArgs; el('lowprio').checked = form.lowPriority;
      el('anim').checked = settings.animations;
      applyPreset(false);
    };
    const read = () => {
      Object.assign(form, {
        preset: el('preset').value, url: el('url').value.trim(), payoutAddress: el('address').value.trim(),
        login: el('login').value.trim(), password: el('password').value.trim(), algo: el('algo').value.trim(),
        threads: parseInt(el('threads').value, 10) || 0, binary: bin.value === '__browse__' ? form.binary : bin.value,
        extraArgs: el('extra').value, lowPriority: el('lowprio').checked,
      });
      return form;
    };
    function applyPreset(fromUser) {
      const p = presetOf(el('preset').value);
      el('preset-hint').textContent = p.hint;
      if (fromUser) {
        if (p.url || p.id === 'custom') el('url').value = p.url;
        el('password').value = p.password;
        if (p.loginIsPayoutAddress || p.solo) el('login').value = '';
      }
      const locked = store.get().miner.running || store.get().miner.state === 'paused';
      el('url').placeholder = p.solo ? 'http://127.0.0.1:8225' : 'stratum+tcp://host:port';
      el('url').disabled = locked || p.solo;
      el('login').disabled = locked || p.loginIsPayoutAddress || p.solo;
      el('password').disabled = locked || p.solo;
      el('login').placeholder = p.loginPlaceholder;
      el('password').placeholder = p.solo ? 'from node cookie' : 'x';
      el('address').placeholder = p.loginIsPayoutAddress || p.solo ? 'required — Y… or gb1…' : 'optional — set payout at the pool';
      stage.setEndpoint(p.solo ? 'NODE' : 'POOL');
    }

    // ── validation (authoritative rules live in the Rust backend)
    const showErrors = (errs) => {
      const first = {};
      for (const e of errs) first[e.field] ??= e.message;
      for (const f of FIELDS) {
        const box = root.querySelector(`[data-f="${f}"]`);
        if (!box) continue;
        const msg = (showAll || touched.has(f)) ? first[f] : null;
        box.classList.toggle('invalid', !!msg);
        $('.err', box).textContent = msg || '';
      }
      return errs.length === 0;
    };
    const validate = async () => showErrors(await invoke('miner_validate', { form: read() }));
    const validateSoon = debounce(validate, 250);
    const saveSettings = debounce(() => invoke('settings_set', { settings: { ...store.get().settings, miner: read(), animations: el('anim').checked, consoleVisible: el('log-toggle').getAttribute('aria-expanded') === 'true' } }).then(() => invoke('settings_get')).then((s) => store.set({ settings: s })), 600);

    const fieldOf = { url: 'url', address: 'address', login: 'login', password: 'password', algo: 'algo', threads: 'threads', extra: 'extra' };
    for (const [id, f] of Object.entries(fieldOf)) {
      el(id).addEventListener('input', () => { validateSoon(); saveSettings(); });
      el(id).addEventListener('blur', () => { touched.add(f); validate(); });
    }
    el('threads').addEventListener('input', () => stage.setThreads(parseInt(el('threads').value, 10) || 1));
    el('preset').addEventListener('change', () => { applyPreset(true); validateSoon(); saveSettings(); });
    el('lowprio').addEventListener('change', saveSettings);
    el('anim').addEventListener('change', () => { stage.setAnimations(el('anim').checked); saveSettings(); });
    bin.addEventListener('change', async () => {
      if (bin.value === '__browse__') {
        const p = await pickFile();
        if (p) { form.binary = p; fillBinaries(); } else bin.value = form.binary || '';
      }
      touched.add('binary'); validate(); saveSettings();
    });
    el('from-wallet').addEventListener('click', async () => {
      try {
        // legacy (X/Y) works with every Yescrypt pool and with cpuminer's --coinbase-addr
        const a = await invoke('rpc', { method: 'getnewaddress', params: ['Mining payout', 'legacy'] });
        el('address').value = a; touched.add('address'); validate(); saveSettings();
        toast('New payout address created in your wallet', 'ok');
      } catch (e) { banner(`Could not get an address from the wallet: ${e}`, 'error'); }
    });

    // ── banner
    const banner = (text, kind = 'error') => { el('banner-msg').textContent = text; el('banner').dataset.kind = kind; el('banner').classList.add('show'); };
    el('banner-x').addEventListener('click', () => el('banner').classList.remove('show'));

    // ── actions
    el('start').addEventListener('click', async () => {
      showAll = true;
      if (!(await validate())) { banner('Fix the highlighted fields to start mining.'); return; }
      el('banner').classList.remove('show');
      try { await invoke('miner_start', { form: read() }); } catch (e) { banner(String(e)); }
    });
    el('pause').addEventListener('click', async () => {
      const st = store.get().miner.state;
      try { st === 'paused' ? await invoke('miner_resume') : await invoke('miner_pause'); } catch (e) { banner(String(e)); }
    });
    el('stop').addEventListener('click', () => invoke('miner_stop'));

    // ── console
    const logEl = el('log');
    const renderLog = (lines, append) => {
      const atBottom = logEl.scrollTop >= logEl.scrollHeight - logEl.clientHeight - 8;
      const html = lines.map((l) => `<div class="${classify(l)}">${esc(l)}</div>`).join('');
      if (append) logEl.insertAdjacentHTML('beforeend', html); else logEl.innerHTML = html;
      while (logEl.childElementCount > 2000) logEl.firstElementChild.remove();
      if (atBottom || !append) logEl.scrollTop = logEl.scrollHeight;
    };
    const setConsole = (open) => {
      el('log-toggle').setAttribute('aria-expanded', String(open));
      logEl.hidden = !open; el('log-copy').hidden = !open; el('log-clear').hidden = !open;
      if (open) logEl.scrollTop = logEl.scrollHeight;
    };
    el('log-toggle').addEventListener('click', () => { setConsole(logEl.hidden); saveSettings(); });
    el('log-copy').addEventListener('click', () => copy(store.get().log.join('\n')));
    el('log-clear').addEventListener('click', () => { logEl.innerHTML = ''; store.set({ log: [] }); });
    renderLog(store.get().log, false);
    setConsole(!!settings.consoleVisible);
    let logLen = store.get().log.length;

    // ── render from store
    const render = (s) => {
      const m = s.miner;
      const pill = el('pill');
      pill.dataset.state = m.state; pill.textContent = PILL[m.state] || m.state.toUpperCase();
      el('stage').dataset.state = m.state;
      stage.setState(m.state);
      stage.setHashrate(m.running ? m.hashrate : 0);
      stage.setThreads(m.threadsTotal || parseInt(el('threads').value, 10) || 1);
      stage.setCaption(m.running || m.state === 'paused' ? (presetOf(form.preset).solo ? 'solo · local node RPC' : form.url) : '');

      const paused = m.state === 'paused';
      el('start').disabled = m.running || paused;
      el('start').textContent = m.state === 'error' && !m.running ? 'Retry' : 'Start mining';
      el('pause').disabled = !(m.running || paused);
      el('pause').textContent = paused ? 'Resume' : 'Pause';
      el('stop').disabled = !(m.running || paused || m.state === 'error');
      const locked = m.running || paused;
      for (const id of ['preset', 'address', 'algo', 'threads', 'binary', 'extra', 'from-wallet']) el(id).disabled = locked;
      el('lock-hint').hidden = !locked;
      applyPreset(false);

      el('t-rate').textContent = m.running && m.hashrate > 0 ? formatRate(m.hashrate) : '—';
      el('t-rate-f').textContent = m.meanHashrate > 0 ? `session mean ${formatRate(m.meanHashrate)}` : 'waiting for first report';
      el('t-acc').textContent = int(m.accepted);
      const res = m.accepted + m.stale + m.rejected;
      el('t-acc-f').textContent = res ? `${(100 * m.accepted / res).toFixed(1)}% of ${res} · ${m.solved} blocks` : `${m.submitted || 0} submitted`;
      el('t-rej').textContent = `${m.stale} / ${m.rejected}`;
      $('#tile-rej', root).dataset.accent = m.rejected ? 'danger' : m.stale ? 'warning' : '';
      el('t-rej-f').textContent = m.lastError || 'no errors';
      el('t-rej-f').title = m.lastError || '';
      el('t-up').textContent = uptime(m.uptimeSecs || 0);
      el('t-up-f').textContent = m.running ? (m.binary || '') : paused ? 'paused' : 'not running';
      el('t-blk').textContent = m.block != null ? int(m.block) : '—';
      el('t-blk-f').textContent = m.netDiff != null ? `net diff ${Number(m.netDiff).toPrecision(4)}` : 'no work yet';
      const eng = (m.running && m.binary ? m.binary : (bin.value || info.autoVariant || '')).replace(/^cpuminer-/i, '').replace(/\.exe$/i, '');
      el('t-eng').textContent = eng ? eng.toUpperCase() : '—';
      el('t-eng-f').textContent = m.threadsTotal ? `${m.threadsStarted}/${m.threadsTotal} threads · ${m.algo}` : `${el('threads').value} threads · ${el('algo').value}`;

      if (m.accepted > lastAccepted && m.running) {
        const t = $('#tile-acc', root); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 900);
      }
      lastAccepted = m.accepted;
      if (m.state === 'error' && m.lastError && (lastState !== 'error' || m.lastError !== lastError)) banner(m.lastError, 'error');
      lastState = m.state; lastError = m.lastError;

      if (s.log.length !== logLen) {
        renderLog(s.log.length > logLen ? s.log.slice(logLen) : s.log, s.log.length > logLen);
        logLen = s.log.length;
      }
    };
    put();
    const unsub = store.sub(render);
    render(store.get());
    validate();

    // backend pulses
    const offs = [];
    import('../backend.js').then(({ listen }) => {
      listen('miner:share', ({ blockSolved }) => stage.pulseShare(blockSolved)).then((u) => offs.push(u));
      listen('miner:work', () => stage.pulseWork()).then((u) => offs.push(u));
    });

    this._cleanup = () => { unsub(); stage.destroy(); offs.forEach((u) => u()); saveSettings(); };
  },
  unmount() { this._cleanup?.(); },
};
