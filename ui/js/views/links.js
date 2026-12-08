// Links: boostr.live, the website, the four block explorers and resources.
import { $, esc, LINKS, openLink } from '../util.js';

export default {
  mount(root) {
    const card = (l, badge = '') => `<div class="card link-card" role="link" tabindex="0" data-url="${esc(l.url)}"><b>${esc(l.name)} ${badge}</b><span>${esc(l.desc)}</span><span class="url">${esc(l.url)} ↗</span></div>`;
    root.innerHTML = `<div id="lk">
      <div class="card art-hero" style="padding:26px 24px;margin-bottom:16px"><h1 style="margin:0;font-size:25px">Links</h1><div class="muted" style="margin-top:6px;max-width:520px">The GlobalBoost ecosystem: the project website, boostr.live, the four block explorers and the exchanges that list BSTY.</div></div>
      <div class="section-label">GlobalBoost</div>
      <div class="link-cards" style="margin-bottom:18px">${card(LINKS.boostr, '<span class="badge-soft ok">app</span>')}${card(LINKS.website)}</div>
      <div class="section-label">Block explorers</div>
      <div class="link-cards" style="margin-bottom:18px">${LINKS.explorers.map((e) => card(e, e.primary ? '<span class="badge-soft ok">primary</span>' : '')).join('')}</div>
      <div class="section-label">Exchanges</div>
      <div class="link-cards" style="margin-bottom:18px">${LINKS.exchanges.map((e) => card(e)).join('')}<a class="card link-card" href="#markets" style="text-decoration:none;color:inherit"><b>Live prices</b><span>Price, 24 h average and volume from both exchanges.</span><span class="url">Markets page →</span></a></div>
      <div class="section-label">Resources</div>
      <div class="link-cards">${[LINKS.guide, LINKS.wallets, LINKS.faq, LINKS.github].map((l) => card(l)).join('')}</div></div>`;
    const go = (e) => { const u = e.target.closest('[data-url]')?.dataset.url; if (u) openLink(u); };
    const box = $('#lk', root);
    box.addEventListener('click', go);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(e); });
  },
  unmount() {},
};
