// Mining view: header + state pill + controls, animated stage, telemetry tiles,
// validated configuration, toggleable raw miner log.
import { Stage, formatRate } from '../stage.js';
import { $, $$, esc, int, uptime, debounce, copy, tip, human, LINKS, openLink, ask } from '../util.js';
import { ring } from '../celebrate.js';
import { pickFile } from '../backend.js';
import { HashLab, hashLabFoot, chainFeed, factsWidget, renderAchievements } from '../play.js';

const PILL = { idle: 'IDLE', starting: 'STARTING', dispatch: 'WORK DISPATCHED', mining: '● MINING', accepted: '✓ SHARE ACCEPTED', paused: 'PAUSED', stopped: 'STOPPED', error: 'ERROR' };
const FIELDS = ['url', 'address', 'login', 'password', 'algo', 'threads', 'binary', 'extra'];

// Plain-language explanation of each state (shown under the header).
const EXPLAIN = {
  idle: ['⛏', 'Ready to mine.', 'Follow the four steps above, then press <b>Start mining</b>. Your computer will help secure the GlobalBoost network and earn BSTY.'],
  starting: ['🔌', 'Connecting…', 'The miner is starting its threads and connecting to the pool. This usually takes a few seconds.'],
  dispatch: ['📦', 'Work received.', 'The pool sent a block template to work on. Your hashrate appears after the first measurement (about 30 s).'],
  mining: ['✅', 'Mining.', 'Your CPU is trying billions of combinations. Each time it finds one good enough, the pool counts a <b>share</b>. Shares turn into payouts according to the pool’s rules.'],
  accepted: ['🎯', 'Share accepted!', 'The pool counted your work. More shares means a bigger part of the pool’s rewards.'],
  paused: ['⏸', 'Paused.', 'The miner is stopped, but this session’s totals are kept. Press <b>Resume</b> to continue.'],
  stopped: ['⏹', 'Stopped.', 'Mining has ended. Press <b>Start mining</b> to begin a new session.'],
  error: ['⚠️', 'Something needs attention.', 'See the red message above. Network problems retry automatically. A wrong login or address needs fixing in the settings on the right.'],
};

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
  mount(root, ctx) {
    const { store, invoke, toast, saveSettings: saveAll } = ctx;
    const { info, settings } = store.get();
    const form = structuredClone(settings.miner);
    if (!form.threads) form.threads = Math.max(1, info.cores - 1);
    const presetOf = (id) => info.presets.find((p) => p.id === id) || info.presets[3];

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Mining</h1><div class="sub">cpuminer-opt · yescrypt · BSTY</div></div>
        <span class="pill" id="pill" data-state="idle">IDLE</span>
        <div class="grow"></div>
        <button class="btn ghost" id="pause" title="Pause keeps this session's totals; Resume carries on">Pause</button>
        <button class="btn danger mine-toggle" id="stop" title="Stop ends this mining session">■ Stop mining</button>
        <button class="btn primary mine-toggle" id="start">▶ Start mining</button>
      </div>
      <div class="sch-info" id="sch-info" hidden><span class="sch-info-ic" aria-hidden="true">🗓</span><span id="sch-info-txt" role="status" aria-live="polite"></span><span class="grow"></span><button class="btn small" id="sch-info-resume" hidden>Resume schedule</button><a class="btn ghost small" href="#schedule">Open schedule</a></div>
      <div class="banner" id="banner"><div class="msg" id="banner-msg"></div><button class="btn ghost small" id="banner-x" aria-label="Dismiss">✕</button></div>
      <section class="card minerpack" id="mpk" hidden aria-labelledby="mpk-h">
        <div class="mpk-main">
          <div class="mpk-icon" aria-hidden="true">⛏</div>
          <div class="mpk-body">
            <h2 id="mpk-h">Install the miner to start mining</h2>
            <p>The wallet doesn't include a miner, so the wallet itself stays free of antivirus alerts. The miner is a separate, optional download: the official open-source <b>cpuminer-opt 26.1</b> (about 13 MB). The app checks its fingerprint (SHA-256) and installs only the miner files, just for your Windows account.</p>
            <div class="mpk-actions">
              <button class="btn primary" id="mpk-dl">Download the miner</button>
              <button class="btn" id="mpk-file">Install from a zip I downloaded…</button>
            </div>
            <div class="mpk-prog" id="mpk-prog" hidden><div class="mpk-bar"><i id="mpk-bar"></i></div><span id="mpk-ptext" role="status" aria-live="polite"></span></div>
          </div>
        </div>
        <details class="mpk-av" id="mpk-av">
          <summary><b>Antivirus says it's a virus? It's a false positive.</b> Here's why, and what to do.</summary>
          <div class="mpk-av-body">
            <p>Antivirus products flag almost every cryptocurrency miner, with names like <i>CoinMiner</i>, <i>BitCoinMiner</i> or <i>PUA: potentially unwanted application</i>. The label means “this program mines cryptocurrency”, because criminals hide miners inside other software. Here you install it on purpose, it only runs when you press <b>Start mining</b>, and it stops when you press Stop or close the wallet.</p>
            <ol>
              <li>Open <b>Windows Security → Virus &amp; threat protection → Protection history</b>.</li>
              <li>Find the <i>cpuminer</i> item and choose <b>Actions → Allow on device</b>.</li>
              <li>Optionally add an exclusion for the miner folder, so updates aren't removed again.</li>
              <li>Come back here and press <b>Download the miner</b> again.</li>
            </ol>
            <p class="muted">Only allow it when it came from this button (or the official release below) and the fingerprint matches. Other antivirus products have a similar “restore” or “exclusions” page.</p>
            <div class="mpk-actions">
              <button class="btn small" id="mpk-sec">Open Windows Security</button>
              <button class="btn small" id="mpk-folder">Open miner folder</button>
              <button class="btn ghost small" id="mpk-copy">Copy folder path</button>
            </div>
            <div class="mpk-src mono" id="mpk-src"></div>
          </div>
        </details>
      </section>
      <div class="steps" id="steps">
        <div class="step" data-s="1" title="A pool combines many miners so you&#39;re paid regularly."><span class="n">1</span><div><b>Choose a pool</b>A pool combines many miners so you're paid regularly.</div></div>
        <div class="step" data-s="2" title="Where your BSTY goes. Click From wallet."><span class="n">2</span><div><b>Payout address</b>Where your BSTY goes. Click <i>From wallet</i>.</div></div>
        <div class="step" data-s="3" title="More threads, more hashes. Leave one free for normal use."><span class="n">3</span><div><b>CPU threads</b>More threads, more hashes. Leave one free for normal use.</div></div>
        <div class="step" data-s="4" title="Press Start mining. You&#39;ll hear a chime when a reward arrives."><span class="n">4</span><div><b>Start</b>Press <i>Start mining</i>. You'll hear a chime when a reward arrives.</div></div>
      </div>
      <div class="card art-hero art-chip mine-hero explain" id="explain"><span class="icon" id="ex-icon" style="font-size:30px"></span><div class="txt"><b id="ex-title"></b><span id="ex-text"></span></div></div>
      <section class="card thr" id="thr" aria-labelledby="thr-h">
        <div class="thr-head">
          <div><h2 id="thr-h">CPU power</h2><div class="muted small" id="thr-note"></div></div>
          <div class="thr-val"><b id="thr-n">1</b><span> of ${info.cores} threads</span><span class="thr-est" id="thr-est" title="Estimate from your last measured hashrate"></span></div>
        </div>
        <div class="thr-row">
          <button type="button" class="btn ghost thr-step" id="thr-minus" aria-label="One thread less">−</button>
          <div class="thr-track">
            <input type="range" id="thr-range" min="1" max="${info.cores}" step="1" aria-label="CPU threads for mining" aria-describedby="thr-note">
            <div class="thr-ticks" aria-hidden="true">${Array.from({ length: info.cores }, (_, i) => `<i style="left:${info.cores > 1 ? (i / (info.cores - 1)) * 100 : 50}%"></i>`).join('')}</div>
            <div class="thr-labels"><button type="button" data-thr="1" title="1 thread">Light</button><button type="button" data-thr="${Math.ceil(info.cores / 2)}" title="${Math.ceil(info.cores / 2)} threads">Balanced</button><button type="button" data-thr="${info.cores}" title="${info.cores} threads">Full power</button></div>
          </div>
          <button type="button" class="btn ghost thr-step" id="thr-plus" aria-label="One thread more">+</button>
        </div>
        <div class="thr-status" id="thr-status" role="status" aria-live="polite"></div>
      </section>
      <div class="mining">
        <div class="grid" style="gap:12px">
          <div class="stage" id="stage"><canvas id="stage-canvas" aria-label="Mining state animation" role="img"></canvas><button type="button" class="fs" id="stage-fs" title="Full screen (Esc to leave)">⛶ Full screen</button></div>
          <div class="grid g3">
            <div class="card tile earn" data-accent="positive" id="tile-earn"><div class="cap">Estimated earnings${tip("What your current hashrate earns on average at today's difficulty and block reward, before pool fees. Real payouts go up and down with luck, difficulty and the pool.")}</div><div class="val" id="t-earn">—</div><div class="foot" id="t-earn-f">starts once the miner reports a hashrate</div></div>
            <div class="card tile" data-accent="positive"><div class="cap">Hashrate${tip("How many guesses per second your CPU makes. Higher is better. kH/s = thousands per second.")}</div><div class="val" id="t-rate">—</div><div class="foot" id="t-rate-f">waiting for first report</div></div>
            <div class="card tile" data-accent="share" id="tile-acc"><div class="cap">Accepted shares${tip("Proofs of work the pool accepted. Pools pay according to your shares.")}</div><div class="val" id="t-acc">0</div><div class="foot" id="t-acc-f">0 submitted</div></div>
            <div class="card tile" id="tile-rej"><div class="cap">Stale / Rejected${tip("Stale: found just after a new block, so it arrived too late. Rejected: refused by the pool. A few is normal. Many means a network or setup problem.")}</div><div class="val" id="t-rej">0 / 0</div><div class="foot" id="t-rej-f">no errors</div></div>
            <div class="card tile"><div class="cap">Uptime${tip("How long the miner has been running in this session (pauses not counted).")}</div><div class="val" id="t-up">00:00:00</div><div class="foot" id="t-up-f">not running</div></div>
            <div class="card tile" data-accent="brand"><div class="cap">Block height${tip("The number of the block being mined right now. It goes up about every 10 minutes.")}</div><div class="val" id="t-blk">—</div><div class="foot" id="t-blk-f">no work yet</div></div>
            <div class="card tile"><div class="cap">Engine${tip("Which cpuminer build is used. Auto picks the fastest one your processor supports (AVX2, SHA…).")}</div><div class="val" id="t-eng">—</div><div class="foot" id="t-eng-f">—</div></div>
          </div>
          <div class="card pad odds" id="odds">Network stats load when the node is online.</div>
        </div>
        <form class="card pad config" id="cfg" autocomplete="off" novalidate>
          <div class="section-label">Configuration<span class="grow"></span><span class="hint" id="lock-hint" hidden>stop mining to change the pool or address</span></div>
          <div class="field"><label for="preset">Mining pool${tip("zpool pays out in BSTY automatically. Mining-Dutch needs an account. Solo mines against your own node: big rewards, but rare.")}</label>
            <select id="preset">${info.presets.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
            <div class="hint" id="preset-hint"></div></div>
          <div class="field" data-f="url"><label for="url">Pool / RPC URL${tip("Filled in by the pool choice. Only change it for a custom pool.")}</label><input id="url" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
          <div class="field" data-f="address"><label for="address">Payout address${tip("A BSTY address in your wallet. From wallet creates a fresh one labelled “Mining payout”.")}</label>
            <div class="row"><input id="address" class="mono" type="text" spellcheck="false"><button type="button" class="btn ghost fixed" id="from-wallet" title="Create a new receiving address labelled “Mining payout”">From wallet</button></div>
            <button type="button" class="linkish small" id="pool-bal" hidden>Check my pool balance ↗</button>
            <div class="err"></div></div>
          <div class="row">
            <div class="field" data-f="login"><label for="login">Login${tip("Your pool username, e.g. account.worker. zpool uses your payout address instead.")}</label><input id="login" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
            <div class="field" data-f="password"><label for="password">Password / options${tip("Most pools ignore this (x). zpool uses it for payout options.")}</label><input id="password" class="mono" type="text" spellcheck="false"><div class="err"></div></div>
          </div>
          <hr class="divider">
          <div class="section-label" style="margin:4px 0 0">Engine</div>
          <div class="row">
            <div class="field" data-f="algo"><label for="algo">Algorithm${tip("GlobalBoost uses yescrypt. Leave as is.")}</label><input id="algo" class="mono" type="text" list="algos" spellcheck="false"><datalist id="algos"><option value="yescrypt"></datalist><div class="err"></div></div>
            <div class="field" data-f="threads"><label for="threads">CPU threads <span class="muted">of ${info.cores}</span>${tip("More threads, more hashrate, but your PC gets busier and warmer. The default leaves one thread free.")}</label><input id="threads" class="mono" type="number" min="1" max="${info.cores}"><div class="hint">Or drag <b>CPU power</b> above, also while mining.</div><div class="err"></div></div>
          </div>
          <div class="field" data-f="binary"><label for="binary">Miner build${tip("Auto is recommended. Greyed-out builds need CPU features your processor lacks.")}</label><select id="binary" class="mono"></select><div class="err"></div></div>
          <div class="cpu-info">CPU  ${esc(info.cpuBrand || 'unknown')}\n     ${esc(info.cpuSummary)}</div>
          <div class="field" data-f="extra"><label for="extra">Extra arguments${tip("Advanced: extra cpuminer options such as --retry-pause=10.")}</label><input id="extra" class="mono" type="text" spellcheck="false" placeholder="--retry-pause=10 --stratum-keepalive">
            <div class="hint">Passed to cpuminer as-is. URL, login, threads and algorithm come from the fields above.</div><div class="err"></div></div>
          <label class="check"><input type="checkbox" id="lowprio"> Run miner at below-normal priority</label>
          <label class="check"><input type="checkbox" id="anim"> Animate mining stage</label>
          <div class="row" style="align-items:center"><label class="check"><input type="checkbox" id="chime"> Chime when a reward arrives</label><button type="button" class="btn ghost small fixed" id="test-chime">▶ Test</button></div>
        </form>
      </div>
      <div class="console-bar">
        <button class="toggle" id="log-toggle" aria-expanded="false" aria-controls="log"><svg viewBox="0 0 10 10"><path d="M2 1l6 4-6 4z"/></svg>MINER LOG</button>
        <span class="grow"></span>
        <button class="btn ghost small" id="log-copy" hidden>Copy</button>
        <button class="btn ghost small" id="log-clear" hidden>Clear</button>
      </div>
      <div class="log mono" id="log" hidden></div>
      <div class="play">
        <div class="card pad"><div class="section-label">Hash lab${tip('An illustration of the guessing game your CPU plays. Each line is a sample attempt: a nonce (the number being tried) and the hash it produces. A hash with enough leading zeros wins. The real miner tries far more than can be drawn; shares and blocks show up here when they really happen.')}<span class="grow"></span><span class="hint">live sample</span></div>
          <div class="hashlab"><canvas id="hashlab" role="img" aria-label="Animated sample of hash attempts"></canvas></div>
          <div class="hashlab-foot" id="hashlab-foot"></div></div>
        <div class="grid" style="gap:12px;align-content:start">
          <div class="card pad"><div class="section-label">Live chain${tip('The newest blocks your node has accepted. Each block bundles transactions and links to the one before it. A purple block is one your miner solved.')}</div><div class="chainfeed" id="chainfeed"></div></div>
          <div class="card pad"><div class="section-label">Did you know?</div><div id="facts"></div></div>
        </div>
      </div>
      <div class="card pad" style="margin-top:12px"><div class="section-label">Achievements<span class="grow"></span><span class="hint" id="ach-count"></span></div><div class="ach-grid" id="ach"></div></div>
      <div class="mpk-ok" id="mpk-ok" hidden><span>Miner package: <b id="mpk-ver"></b></span><button class="btn ghost small" id="mpk-ok-folder">Open folder</button><button class="btn ghost small" id="mpk-ok-av">Antivirus help</button><button class="btn ghost small" id="mpk-rm">Remove miner</button></div>
      <details class="learn" id="learn"><summary>How mining works (2-minute read)</summary><div class="body">
        <div><b>What is mining?</b><br>Miners bundle new transactions into blocks and compete to find a special number (a “hash”) that makes the block valid. The first one to find it earns the block reward. That's how new BSTY is created and how the network stays secure.</div>
        <div><b>Pool vs solo</b><br>Solo: you keep the whole reward, but with a single PC it can take months or years to find a block. Pool: many miners share the work and the rewards, so you get small, regular payouts. Most people should use a pool.</div>
        <div><b>Shares</b><br>A share is a “nearly good enough” answer. It proves to the pool that you are working, and the pool pays according to your shares. Shares are not coins yet.</div>
        <div><b>When do I get paid?</b><br>Pools pay when your balance reaches their payout threshold. Mined block rewards must mature for 100 blocks (about 17 hours) before you can spend them.</div>
        <div><b>Is it safe for my PC?</b><br>Mining keeps your CPU busy, so it runs warmer and uses more power. Lower the thread count if your PC feels slow. Antivirus may flag cpuminer as a “coin miner”; that's a false positive for the official open-source build you installed on purpose (see Antivirus help above).</div>
        <div><b>Learn more</b><br><a href="#" id="guide-link" style="color:var(--brand)">GlobalBoost mining guide ↗</a></div>
      </div></details>`;

    const el = (id) => $('#' + id, root);
    const stage = new Stage(el('stage-canvas'));
    stage.setAnimations(settings.display?.animations !== false);
    let touched = new Set(), showAll = false, lastAccepted = store.get().miner.accepted, lastState = null, lastError = null;

    // ── binary options
    const bin = el('binary');
    const fillBinaries = () => {
      const inf = store.get().info;
      const opts = [`<option value="">Auto — ${esc(inf.autoVariant || 'miner not installed')}</option>`];
      for (const v of inf.variants) opts.push(`<option value="${esc(v.stem)}" ${v.supported ? '' : 'disabled'}>${esc(v.stem)}${v.supported ? '' : '  (unsupported CPU)'}</option>`);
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
      setTimeout(() => syncSlider?.(), 0);
      el('anim').checked = settings.display?.animations !== false;
      el('chime').checked = settings.display?.soundOnReward !== false;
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
    let alive = true;
    const validate = async () => {
      if (!alive) return true;
      const errs = await invoke('miner_validate', { form: read() });
      // "2.5" or "1e1" would quietly become 2 or 1: ask for a whole number instead.
      const tv = el('threads').value.trim();
      if (tv !== '' && !/^\d+$/.test(tv) && !errs.some((e) => e.field === 'threads')) errs.push({ field: 'threads', message: 'Enter a whole number of threads (or leave empty for automatic).' });
      return alive ? showErrors(errs) : true;
    };
    const validateSoon = debounce(validate, 250);
    let dirty = false;
    const saveNow = () => {
      if (!alive && !dirty) return;
      dirty = false;
      const cur = store.get().settings;
      saveAll({ miner: read(), consoleVisible: el('log-toggle').getAttribute('aria-expanded') === 'true', display: { ...cur.display, animations: el('anim').checked, soundOnReward: el('chime').checked } });
    };
    const saveLater = debounce(() => { if (alive) saveNow(); }, 600);
    const saveSettings = () => { dirty = true; saveLater(); };

    const fieldOf = { url: 'url', address: 'address', login: 'login', password: 'password', algo: 'algo', threads: 'threads', extra: 'extra' };
    for (const [id, f] of Object.entries(fieldOf)) {
      el(id).addEventListener('input', () => { validateSoon(); saveSettings(); render(store.get()); });
      el(id).addEventListener('blur', () => { touched.add(f); validate(); });
    }
    el('threads').addEventListener('input', () => { stage.setThreads(parseInt(el('threads').value, 10) || 1); syncSlider(); });

    // ── is the schedule in charge? say so, with what happens next ──
    const clockIn = (min) => new Date(Date.now() + min * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    let schStatus = null;
    const drawSchedule = () => {
      const s = schStatus, box = el('sch-info');
      if (!box) return;
      if (!s?.enabled) { box.hidden = true; return; }
      box.hidden = false;
      const next = s.nextInMin != null ? (s.nextThreads ? `${s.nextThreads} thread${s.nextThreads === 1 ? '' : 's'} from ${clockIn(s.nextInMin)}` : `off from ${clockIn(s.nextInMin)}`) : '';
      let t;
      if (s.lastError) t = `The schedule couldn\u2019t start the miner: ${esc(s.lastError)}`;
      else if (s.overridden) t = `You took over from the schedule. It takes charge again ${s.nextInMin != null ? `at ${clockIn(s.nextInMin)}` : 'when you press Resume schedule'}.`;
      else if (s.threads > 0) t = `Your schedule is running the miner${s.windowName ? ` (<b>${esc(s.windowName)}</b>)` : ''} with ${s.threads} thread${s.threads === 1 ? '' : 's'}${s.nextInMin != null ? ` until ${clockIn(s.nextInMin)}` : ''}.${next ? ` Next: ${next}.` : ''} Changing threads or pressing Stop takes over ${s.nextInMin != null ? 'until then' : 'until you press Resume schedule'}.`;
      else t = `Your schedule keeps the miner off right now.${next ? ` Next: ${next}.` : ''}`;
      el('sch-info-txt').innerHTML = t;
      box.dataset.kind = s.lastError ? 'error' : s.overridden ? 'override' : 'on';
      el('sch-info-resume').hidden = !s.overridden && !s.lastError;
    };
    const pollSchedule = () => invoke('schedule_status').then((s) => { schStatus = s; drawSchedule(); }).catch(() => {});
    pollSchedule();
    const schTimer = setInterval(() => { if (!el('sch-info')) { clearInterval(schTimer); return; } pollSchedule(); }, 3000);
    el('sch-info-resume').addEventListener('click', async () => { try { await invoke('schedule_resume'); toast('The schedule is in charge again', 'ok'); pollSchedule(); } catch (e) { toast(String(e), 'error'); } });

    // hashrate per thread from the last real measurement, for the slider's estimate
    const lastPerThread = () => { try { return +localStorage.getItem('gb-hps-thread') || 0; } catch { return 0; } };
    // ── CPU power slider: drag to raise or lower the threads, also while mining ──
    const cores = info.cores || 1;
    const thrDesc = (n) => {
      const free = cores - n;
      if (n >= cores) return 'All threads: fastest, but your computer may feel slow and run warm.';
      if (n / cores >= 0.75) return `Strong: leaves ${free} thread${free === 1 ? '' : 's'} free, so your computer stays usable.`;
      if (n / cores >= 0.4) return `Balanced: about half your CPU, leaving ${free} threads for everything else.`;
      return 'Light: barely noticeable while you work. Good for daytime.';
    };
    const paintSlider = (n) => {
      const r = el('thr-range');
      r.value = n; el('thr-n').textContent = n;
      r.setAttribute('aria-valuetext', `${n} of ${cores} threads`);
      r.style.setProperty('--fill', `${cores > 1 ? ((n - 1) / (cores - 1)) * 100 : 100}%`);
      el('thr').dataset.level = n >= cores && cores > 1 ? 'max' : n / cores >= 0.4 ? 'mid' : 'low';
      const per = lastPerThread();
      el('thr-est').textContent = per ? `≈ ${formatRate(per * n)}` : '';
      el('thr-note').textContent = thrDesc(n);
      el('thr-minus').disabled = n <= 1; el('thr-plus').disabled = n >= cores;
    };
    function syncSlider() { const v = parseInt(el('threads').value, 10); paintSlider(Math.min(cores, Math.max(1, v || Math.max(1, cores - 1)))); }
    let applying = 0, applyTimer = 0;
    const applyThreads = async (n) => {
      el('threads').value = n; form.threads = n; stage.setThreads(n); validateSoon();
      const m = store.get().miner;
      const live = m.running || m.state === 'paused';
      applyTimer = 0;
      if (!live) { saveSettings(); el('thr-status').textContent = ''; return; }
      if ((m.threadsTotal || 0) === n) { el('thr-status').textContent = ''; return; }
      const my = ++applying;
      applyTimer = 0;
      el('thr-status').textContent = `Restarting the miner with ${n} thread${n === 1 ? '' : 's'}…`;
      try {
        await invoke('miner_set_threads', { threads: n });
        if (my === applying) el('thr-status').textContent = `Now mining with ${n} thread${n === 1 ? '' : 's'}.`;
        setTimeout(() => { if (my === applying && alive) el('thr-status').textContent = ''; }, 4000);
      } catch (e) { if (my === applying) el('thr-status').textContent = `Couldn't change threads: ${e}`; }
    };
    // While dragging, only the number moves; the miner restarts once you let go (or pause on a key).
    el('thr-range').addEventListener('input', () => { paintSlider(+el('thr-range').value); el('threads').value = el('thr-range').value; stage.setThreads(+el('thr-range').value); clearTimeout(applyTimer); applyTimer = setTimeout(() => applyThreads(+el('thr-range').value), 900); });
    el('thr-range').addEventListener('change', () => { clearTimeout(applyTimer); applyThreads(+el('thr-range').value); });
    const step = (d) => { const n = Math.min(cores, Math.max(1, +el('thr-range').value + d)); paintSlider(n); clearTimeout(applyTimer); applyTimer = setTimeout(() => applyThreads(n), 600); };
    el('thr-minus').addEventListener('click', () => step(-1));
    root.querySelectorAll('[data-thr]').forEach((b) => b.addEventListener('click', () => { const n = +b.dataset.thr; paintSlider(n); clearTimeout(applyTimer); applyThreads(n); }));
    el('thr-plus').addEventListener('click', () => step(1));
    el('preset').addEventListener('change', () => { applyPreset(true); validateSoon(); saveSettings(); });
    el('lowprio').addEventListener('change', saveSettings);
    el('anim').addEventListener('change', () => { stage.setAnimations(el('anim').checked); lab?.setAnimations(el('anim').checked); saveSettings(); });
    el('chime').addEventListener('change', saveSettings);
    el('test-chime').addEventListener('click', () => ring({ volume: store.get().settings.display?.volume ?? 0.7 }));
    el('stage-fs').addEventListener('click', () => { const p = document.fullscreenElement ? document.exitFullscreen?.() : el('stage').requestFullscreen?.(); p?.catch?.(() => {}); });
    const fsLabel = () => { const b = el('stage-fs'); if (!b) return; const on = !!document.fullscreenElement; b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Exit full screen' : 'Full screen'; };
    document.addEventListener('fullscreenchange', fsLabel);
    el('guide-link').addEventListener('click', (e) => { e.preventDefault(); openLink(LINKS.guide.url); });
    bin.addEventListener('change', async () => {
      if (bin.value === '__browse__') {
        const p = await pickFile();
        if (p) { form.binary = p; fillBinaries(); } else bin.value = form.binary || '';
      }
      touched.add('binary'); validate(); saveSettings();
    });
    // "When do I get paid?": the pool's own page for this payout address (zpool)
    const poolUrl = () => { const a = el('address').value.trim(); return form.preset === 'zpool' && a ? `https://zpool.ca/wallet/${encodeURIComponent(a)}` : ''; };
    const drawPoolLink = () => { el('pool-bal').hidden = !poolUrl(); };
    el('address').addEventListener('input', drawPoolLink);
    el('preset').addEventListener('change', () => setTimeout(drawPoolLink, 0));
    el('pool-bal').addEventListener('click', () => { const u = poolUrl(); if (u) openLink(u); });
    setTimeout(drawPoolLink, 0);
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
    // One command at a time: a double click must not start twice or pause-then-resume.
    let pending = false, pendingFrom = null;
    const once = async (btn, fn) => {
      if (pending) return;
      pending = true; pendingFrom = store.get().miner.state; btn.disabled = true;
      try { await fn(); } catch (e) { banner(String(e)); } finally {
        // Wait (briefly) for the miner to report its new state before allowing another click.
        const t0 = Date.now();
        while (alive && store.get().miner.state === pendingFrom && Date.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 50));
        pending = false; if (alive) render(store.get());
      }
    };
    el('start').addEventListener('click', () => once(el('start'), async () => {
      showAll = true;
      if (!(await validate())) { banner('Fix the highlighted fields to start mining.'); return; }
      el('banner').classList.remove('show');
      await invoke('miner_start', { form: read() });
    }));
    el('pause').addEventListener('click', () => once(el('pause'), async () => {
      const st = store.get().miner.state;
      await (st === 'paused' ? invoke('miner_resume') : invoke('miner_pause'));
    }));
    el('stop').addEventListener('click', () => once(el('stop'), () => invoke('miner_stop')));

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
      const [icon, title, text] = EXPLAIN[m.state] || EXPLAIN.idle;
      el('explain').dataset.state = m.state; el('ex-icon').textContent = icon; el('ex-title').textContent = title; el('ex-text').innerHTML = text;
      const p = presetOf(form.preset);
      const addrOk = !!(el('address').value.trim()) || (!p.loginIsPayoutAddress && !p.solo && !!el('login').value.trim());
      const live = m.running || m.state === 'paused';
      const tv = el('threads').value.trim();
      const done = [true, addrOk, tv === '' || tv === '0' || /^[1-9]\d*$/.test(tv), live]; // empty/0 = automatic
      const now = done.findIndex((d) => !d);
      $$('.step', root).forEach((st, i) => { st.classList.toggle('done', done[i]); st.classList.toggle('now', i === now); });
      el('steps').hidden = live; // setup guide: gone once mining runs
      renderOdds(m);
      el('stage').dataset.state = m.state;
      stage.setState(m.state);
      stage.setHashrate(m.running ? m.hashrate : 0);
      stage.setThreads(m.threadsTotal || parseInt(el('threads').value, 10) || 1);
      if (m.running && m.threadsTotal && m.hashrate > 0) { try { localStorage.setItem('gb-hps-thread', String(m.hashrate / m.threadsTotal)); } catch { /* fine */ } }
      if (m.running && m.threadsTotal && document.activeElement !== el('thr-range') && !applyTimer) paintSlider(m.threadsTotal);
      stage.setCaption(m.running || m.state === 'paused' ? (presetOf(form.preset).solo ? 'solo · local node RPC' : form.url) : '');

      const paused = m.state === 'paused';
      if (lastState === 'error' && m.state !== 'error') el('banner').classList.remove('show'); // recovered
      el('start').disabled = pending || m.running || paused || !minerReady();
      el('start').textContent = m.state === 'error' && !m.running ? '↻ Retry' : '▶ Start mining';
      el('pause').disabled = pending || !(m.running || paused);
      el('pause').hidden = !(m.running || paused);
      el('start').hidden = m.running || paused;
      el('pause').textContent = paused ? 'Resume' : 'Pause';
      el('stop').disabled = pending || !(m.running || paused || m.state === 'error');
      el('stop').hidden = !(m.running || paused || m.state === 'error');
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
    let mi = null;
    const loadOdds = async () => { if (!store.get().node?.online) return; try { mi = await invoke('rpc', { method: 'getmininginfo' }); renderOdds(store.get().miner); } catch { /* offline */ } };
    let oddsKey = null;
    function renderOdds(m) {
      const o = el('odds');
      // Rebuild only when the numbers change, so focus and the open tip survive.
      const k = JSON.stringify([mi?.difficulty, mi?.networkhashps, m.running ? Math.round(m.hashrate || 0) : 0]);
      if (k === oddsKey) return;
      oddsKey = k;
      if (!mi) { o.innerHTML = 'Network stats load when the node is online.'; return; }
      const diff = +mi.difficulty || 0, net = +mi.networkhashps || 0, mine = m.running ? +m.hashrate || 0 : 0;
      const solo = mine > 0 && diff > 0 ? human(diff * 4294967296 / mine) : '—';
      const share = mine > 0 && net > 0 ? `${(100 * mine / net).toPrecision(2)}%` : '—';
      // expected BSTY/day = blocks/day you'd find on average × block reward (a pool pays the
      // same on average, in small steady amounts, minus its fee)
      const height = +mi.blocks || 0;
      const reward = 25 / 2 ** Math.floor(Math.max(0, height - 1) / 480000); // halves every 480,000 blocks
      const perDay = mine > 0 && diff > 0 ? (mine * 86400 / (diff * 4294967296)) * reward : 0;
      const px = store.get().price?.lastUsd;
      const fmtB = (n) => (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(2));
      el('t-earn').textContent = perDay ? `≈ ${fmtB(perDay)} BSTY/day` : '—';
      el('tile-earn').title = perDay ? `Your ${formatRate(mine)} out of the network's ${formatRate(net)}, at difficulty ${diff.toPrecision(4)} and ${reward} BSTY per block, before pool fees.` : '';
      el('t-earn-f').textContent = perDay ? `≈ ${fmtB(perDay * 7)} a week · ≈ ${fmtB(perDay * 30)} a month${px ? ` · ≈ $${(perDay * px).toFixed(perDay * px < 1 ? 3 : 2)}/day` : ''}` : (m.running ? 'waiting for network stats' : 'starts once the miner reports a hashrate');
      o.innerHTML = `Network: <b>${formatRate(net)}</b> · difficulty <b>${diff.toPrecision(4)}</b> · your share of the network <b>${share}</b> · solo, you'd find a block about every <b>${solo}</b> ${tip('Estimate from your hashrate and the current difficulty. Luck varies a lot. In a pool you get paid for shares instead, so payouts are smaller but regular.')}`;
    }
    // ── learning & play
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || settings.display?.animations === false;
    const lab = new HashLab(el('hashlab'), { reduced });
    const feed = chainFeed(el('chainfeed'), { invoke, store });
    const stopFacts = factsWidget(el('facts'));
    let achKey = '';
    const renderPlay = (s) => {
      const m = s.miner;
      lab.set(m.running && m.state !== 'paused', m.hashrate);
      const prog = s.progress || s.settings?.progress || {};
      el('hashlab-foot').innerHTML = hashLabFoot(m, prog, lab);
      const key = JSON.stringify([prog.achievements, Math.floor((prog.shares || 0)), Math.floor((prog.miningSeconds || 0) / 60), Math.floor(Math.log10((prog.hashes || 0) + 1) * 4)]);
      if (key !== achKey) {
        achKey = key;
        renderAchievements(el('ach'), prog);
        el('ach-count').textContent = `${Object.keys(prog.achievements || {}).length} unlocked`;
      }
    };
    const unsubPlay = store.sub(renderPlay);
    renderPlay(store.get());
    el('learn').addEventListener('toggle', () => { if (el('learn').open) ctx.progress?.award('student'); });

    loadOdds();
    const oddsTimer = setInterval(loadOdds, 30000);
    let wasOnline = !!store.get().node?.online;
    const unsubOnline = store.sub((st) => { const on = !!st.node?.online; if (on && !wasOnline) loadOdds(); wasOnline = on; });
    put();
    const unsub = store.sub(render);
    // ── optional miner package
    let pack = null, packBusy = false;
    const custom = () => /[\\/]/.test(form.binary || '');
    const minerReady = () => !pack || pack.installed || custom(); // until known, don't block
    const showPack = (st) => {
      pack = st; if (!alive) return;
      if (st.supported === false) {
        // Linux / macOS: no official cpuminer-opt build to download
        el('mpk-h').textContent = 'Choose a miner to start mining';
        el('mpk').querySelector('.mpk-body p').innerHTML = 'The official cpuminer-opt download is a Windows build. On Linux and macOS, install <b>cpuminer-opt</b> yourself (from your package manager, or build it from <a href="#" id="mpk-gh">github.com/JayDDee/cpuminer-opt</a>), then choose it under <b>Miner build → Browse…</b> below.';
        el('mpk').querySelector('.mpk-actions').hidden = true;
        el('mpk-av').hidden = true;
        el('mpk-gh')?.addEventListener('click', (e) => { e.preventDefault(); openLink('https://github.com/JayDDee/cpuminer-opt'); });
        el('mpk').hidden = custom();
        el('mpk-ok').hidden = true;
        render(store.get());
        return;
      }
      el('mpk').hidden = st.installed || custom();
      el('mpk-ok').hidden = !st.installed;
      el('mpk-ver').textContent = st.version || st.officialVersion;
      el('mpk-src').innerHTML = `Source: ${esc(st.downloadUrl)}<br>SHA-256: ${esc(st.sha256)}${st.dir ? `<br>Folder: ${esc(st.dir)}` : ''}`;
      el('mpk-dl').textContent = st.missing?.length ? 'Download the miner again' : 'Download the miner';
      if (st.missing?.length) { el('mpk-ptext').textContent = `Missing: ${st.missing.join(', ')}. Your antivirus may have removed it.`; el('mpk-prog').hidden = false; el('mpk-av').open = true; }
      render(store.get());
    };
    const loadPack = () => invoke('minerpack_status').then(showPack).catch(() => {});
    const afterInstall = async (st) => {
      try { store.set({ info: await invoke('app_info') }); } catch { /* keep old */ }
      fillBinaries(); showPack(st); validate();
      el('mpk-prog').hidden = true;
      toast(`${st.version || 'Miner'} installed`, 'ok');
    };
    const packFail = (e) => {
      const msg = String(e);
      const q = msg.startsWith('QUARANTINED:');
      el('mpk-prog').hidden = false;
      el('mpk-bar').style.width = '0%';
      el('mpk-ptext').textContent = q ? msg.slice(12) : msg;
      el('mpk-ptext').classList.add('err');
      if (q) el('mpk-av').open = true;
      loadPack();
    };
    const packAction = async (btn, fn) => {
      if (packBusy) return; packBusy = true;
      for (const b of ['mpk-dl', 'mpk-file']) el(b).disabled = true;
      el('mpk-ptext').classList.remove('err');
      try { const st = await fn(); if (st) await afterInstall(st); else el('mpk-prog').hidden = true; } catch (e) { packFail(e); } finally {
        packBusy = false; if (alive) for (const b of ['mpk-dl', 'mpk-file']) el(b).disabled = false;
      }
    };
    el('mpk-dl').addEventListener('click', (e) => packAction(e.currentTarget, () => {
      el('mpk-prog').hidden = false; el('mpk-bar').style.width = '0%'; el('mpk-ptext').textContent = 'Connecting to github.com…';
      return invoke('minerpack_download');
    }));
    el('mpk-file').addEventListener('click', (e) => packAction(e.currentTarget, () => {
      el('mpk-prog').hidden = false; el('mpk-bar').style.width = '0%'; el('mpk-ptext').textContent = 'Choose the cpuminer-opt-26.1-windows.zip file…';
      return invoke('minerpack_install_file');
    }));
    el('mpk-sec').addEventListener('click', () => invoke('open_windows_security').catch((e) => toast(String(e), 'error')));
    for (const id of ['mpk-folder', 'mpk-ok-folder']) el(id).addEventListener('click', () => invoke('minerpack_open_folder').catch((e) => toast(String(e), 'error')));
    el('mpk-copy').addEventListener('click', () => pack?.dir && copy(pack.dir, 'Folder path copied'));
    el('mpk-ok-av').addEventListener('click', () => { el('mpk').hidden = false; el('mpk-av').open = true; el('mpk').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
    el('mpk-rm').addEventListener('click', async () => {
      const ok = await ask({ title: 'Remove the miner?', body: 'This deletes the miner files from your computer. Your wallet, settings and mining totals are kept. You can download it again at any time.', ok: 'Remove miner', danger: true });
      if (!ok) return;
      try { const st = await invoke('minerpack_remove'); store.set({ info: await invoke('app_info') }); fillBinaries(); showPack(st); toast('Miner removed', 'ok'); } catch (e) { toast(String(e), 'error'); }
    });
    loadPack();

    render(store.get());
    validate();

    // backend pulses
    const offs = [];
    import('../backend.js').then(({ listen }) => {
      // If the page was left before a listener was ready, remove it straight away.
      const keep = (u) => (alive ? offs.push(u) : u());
      listen('miner:share', ({ blockSolved }) => { if (!alive) return; stage.pulseShare(blockSolved); lab.share(blockSolved); if (blockSolved) feed.markMine(); }).then(keep);
      listen('miner:work', () => alive && stage.pulseWork()).then(keep);
      listen('minerpack:progress', ({ stage: st, done, total }) => {
        if (!alive) return;
        el('mpk-prog').hidden = false;
        if (st === 'install') { el('mpk-bar').style.width = '100%'; el('mpk-ptext').textContent = 'Checking the fingerprint and installing…'; return; }
        const pct = total ? Math.min(100, (done / total) * 100) : 0;
        el('mpk-bar').style.width = `${pct.toFixed(0)}%`;
        el('mpk-ptext').textContent = `Downloading ${(done / 1e6).toFixed(1)}${total ? ` of ${(total / 1e6).toFixed(1)}` : ''} MB…`;
      }).then(keep);
    });

    this._cleanup = () => { if (dirty) saveNow(); alive = false; unsub(); unsubPlay(); clearInterval(oddsTimer); unsubOnline(); document.removeEventListener('fullscreenchange', fsLabel); stage.destroy(); lab.destroy(); feed.destroy(); stopFacts(); offs.forEach((u) => u()); };
  },
  unmount() { this._cleanup?.(); },
};
