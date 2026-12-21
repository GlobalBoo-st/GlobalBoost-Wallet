import { modal, esc } from './util.js';

// "Please wait": the G coin rolls along a track and drops into one of the holes,
// picked at random each time, then rolls in again. With reduced motion it just
// pulses gently. Use waitArt() inside any element, or waitBox() as a small overlay.

/** HTML for the animation (a live, polite status for screen readers). */
export function waitArt(label = 'Please wait…', { small = false } = {}) {
  return `<div class="gwait${small ? ' small' : ''}" role="status" aria-live="polite">
    <div class="gwait-track" aria-hidden="true">
      <span class="gwait-hole" style="--x:22%"></span><span class="gwait-hole" style="--x:50%"></span><span class="gwait-hole" style="--x:78%"></span>
      <img class="gwait-coin" src="assets/brand/globalboost-g.svg" alt="" decoding="async">
    </div>
    <div class="gwait-label">${label}</div>
  </div>`;
}

const HOLES = [22, 50, 78];
const timers = new WeakMap();

/** Start the coin in every .gwait under `root` that isn't running yet. */
export function startWait(root = document) {
  for (const w of root.querySelectorAll('.gwait')) {
    if (timers.has(w)) continue;
    const coin = w.querySelector('.gwait-coin');
    const reduce = matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !coin) { w.classList.add('still'); timers.set(w, 0); continue; }
    let last = -1;
    const roll = () => {
      if (!w.isConnected) return; // dialog closed: stop
      let i; do i = Math.floor(Math.random() * HOLES.length); while (i === last && HOLES.length > 1);
      last = i;
      const x = HOLES[i];
      const ms = 500 + x * 14; // further hole = longer roll
      // roll in from the left edge to the hole, spinning as it goes
      coin.style.transition = 'none';
      coin.style.left = '-8%'; coin.style.transform = 'translate(-50%, 0) rotate(0deg) scale(1)'; coin.style.opacity = '1';
      void coin.offsetWidth;
      coin.style.transition = `left ${ms}ms cubic-bezier(.3,.1,.4,1), transform ${ms}ms linear`;
      coin.style.left = `${x}%`;
      coin.style.transform = `translate(-50%, 0) rotate(${Math.round(ms * 0.9)}deg) scale(1)`;
      timers.set(w, setTimeout(() => {
        // drop into the hole
        coin.style.transition = 'transform 360ms cubic-bezier(.5,0,1,.6), opacity 360ms ease-in';
        coin.style.transform = `translate(-50%, 70%) rotate(${Math.round(ms * 0.9) + 90}deg) scale(.35)`;
        coin.style.opacity = '0';
        w.querySelectorAll('.gwait-hole').forEach((h, k) => h.classList.toggle('hit', k === i));
        timers.set(w, setTimeout(roll, 520));
      }, ms + 60));
    };
    roll();
  }
}

/** Change the words under a running animation. */
export function setWaitLabel(root, text) {
  const l = root?.querySelector?.('.gwait-label');
  if (l) l.textContent = text;
}

/** Show a small "please wait" dialog while `work` (a promise) runs; resolves with its result. */
export async function withWait(label, work) {
  let close = null;
  modal(`<h2 class="sr-only">Please wait</h2>${waitArt(esc(label))}`, { onMount: (box, c) => { close = c; startWait(box); } });
  try { return await work; } finally { close?.(); }
}
