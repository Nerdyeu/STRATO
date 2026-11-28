/* Strato TV — utilitaires partagés, stockage, réglages, bibliothèque perso */
const U = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const MIN = 60000;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const pad = n => String(n).padStart(2, '0');
  const hm = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const dur = s => {
    if (!isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
  };
  const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 360; };
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const day = t => {
    const d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today) / 864e5);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === -1) return 'Hier';
    if (diff === 1) return 'Demain';
    return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  };
  let tt;
  const toast = m => {
    const t = $('#toast'); t.textContent = m; t.classList.add('on');
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2400);
  };
  const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
  const cssUrl = u => `url(&quot;${esc(String(u).replace(/["\\\n\r]/g, c => encodeURIComponent(c)))}&quot;)`;
  return { $, $$, MIN, esc, pad, hm, dur, hue, norm, day, toast, debounce, cssUrl };
})();

const Store = {
  get(k, d) { try { const v = localStorage.getItem('strato:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('strato:' + k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem('strato:' + k); } catch { } },
};

const Settings = {
  defaults: { fmt: 'auto', ua: '', vlc: '', intro: true },
  get() { return { ...this.defaults, ...Store.get('settings', {}) }; },
  set(p) { Store.set('settings', { ...this.get(), ...p }); return this.apply(); },
  apply() { return window.strato?.setUA(this.get().ua); },
};

/* Favoris, chaînes récentes et reprise de lecture — séparés par compte */
const Lib = {
  k: 'none', fav: { live: [], vod: [], series: [] }, recent: [], prog: {},
  load() {
    this.k = API.key();
    const f = Store.get(this.k + ':fav', {});
    this.fav = { live: f.live || [], vod: f.vod || [], series: f.series || [] };
    this.recent = Store.get(this.k + ':recent', []);
    this.prog = Store.get(this.k + ':prog', {});
  },
  isFav(kind, id) { return this.fav[kind].includes(String(id)); },
  toggleFav(kind, id) {
    id = String(id);
    const a = this.fav[kind], i = a.indexOf(id);
    if (i > -1) a.splice(i, 1); else a.unshift(id);
    Store.set(this.k + ':fav', this.fav);
    return i < 0;
  },
  pushRecent(id) {
    id = String(id);
    this.recent = [id, ...this.recent.filter(x => x !== id)].slice(0, 24);
    Store.set(this.k + ':recent', this.recent);
  },
  getProg(key) { return this.prog[key]; },
  setProg(key, o) {
    if (!o) delete this.prog[key]; else this.prog[key] = { ...o, t: Date.now() };
    const ks = Object.keys(this.prog);
    if (ks.length > 400) ks.sort((a, b) => this.prog[a].t - this.prog[b].t).slice(0, ks.length - 400).forEach(k => delete this.prog[k]);
    Store.set(this.k + ':prog', this.prog);
  },
  continueList() {
    return Object.entries(this.prog)
      .filter(([k]) => k.startsWith('vod:') || k.startsWith('ser:'))
      .sort((a, b) => b[1].t - a[1].t)
      .map(([key, o]) => ({ key, ...o }));
  },
};

const ICON = {
  play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  playBig: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  star: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  back: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  restart: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  fs: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  vol: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  mute: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="m17 9 5 6M22 9l-5 6"/></svg>',
  logo: '<img class="brand-mark" src="assets/logo.png" alt="" aria-hidden="true">',
};
