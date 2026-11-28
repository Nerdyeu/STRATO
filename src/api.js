/* Strato TV — accès aux données IPTV (Xtream Codes API + listes M3U) */
const API = (() => {
  let A = null;       // compte : {type:'xtream', server, user, pass} | {type:'m3u', url}
  let D = null;       // catalogue chargé
  let m3uText = null; // liste M3U déjà téléchargée pendant la connexion
  const MIN = 60000;
  const enc = encodeURIComponent;
  const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);
  const str = x => x == null ? '' : String(x);

  /* ---------- comptes ---------- */
  function normServer(s) {
    s = str(s).trim();
    if (!s) return s;
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    try {
      const u = new URL(s);
      const p = u.pathname.replace(/\/(player_api|get|xmltv|panel_api)\.php$/i, '').replace(/\/+$/, '');
      return u.origin + p;
    } catch { return s.replace(/\/+$/, ''); }
  }
  // Un lien « get.php?username=…&password=… » est en fait un compte Xtream : on le convertit.
  function parseGetUrl(s) {
    try {
      let raw = str(s).trim();
      if (!/^https?:\/\//i.test(raw)) raw = 'http://' + raw;
      const u = new URL(raw);
      const user = u.searchParams.get('username'), pass = u.searchParams.get('password');
      if (user && pass && /\/(get|player_api)\.php$/i.test(u.pathname)) return { type: 'xtream', server: normServer(u.origin + u.pathname), user, pass };
    } catch { }
    return null;
  }
  function key() {
    if (!A) return 'none';
    const s = A.type === 'xtream' ? A.server + '|' + A.user : A.url;
    let h = 5381;
    for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
    return 'a' + h.toString(36);
  }

  /* ---------- réseau ---------- */
  async function fetchText(url, timeout = 45000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) {
        const e = new Error(r.status === 401 || r.status === 403
          ? `Accès refusé par le serveur (${r.status}). Vérifiez vos identifiants.`
          : `Le serveur a répondu avec l’erreur ${r.status}.`);
        e.status = r.status; throw e;
      }
      return await r.text();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Délai dépassé : le serveur ne répond pas.');
      if (e instanceof TypeError) throw new Error('Serveur injoignable. Vérifiez l’adresse, le port et votre connexion.');
      throw e;
    } finally { clearTimeout(t); }
  }
  function apiUrl(params) {
    const u = new URL(A.server + '/player_api.php');
    u.searchParams.set('username', A.user);
    u.searchParams.set('password', A.pass);
    for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
    return u.toString();
  }
  async function xt(params, timeout) {
    const t = await fetchText(apiUrl(params), timeout);
    if (!t.trim()) return null;
    try { return JSON.parse(t); } catch { throw new Error('Réponse illisible du serveur.'); }
  }

  /* ---------- connexion ---------- */
  async function login(acc) {
    A = acc; m3uText = null;
    if (acc.type === 'xtream') {
      if (!acc.server || !acc.user || !acc.pass) throw new Error('Renseignez le serveur, l’identifiant et le mot de passe.');
      const info = await xt({}, 30000);
      if (!info || !info.user_info) throw new Error('Ce serveur ne répond pas comme un serveur Xtream Codes. Vérifiez l’adresse (avec le port, ex. http://serveur.com:8080).');
      if (+info.user_info.auth === 0) throw new Error('Identifiant ou mot de passe incorrect.');
      const st = str(info.user_info.status).toLowerCase();
      if (st && st !== 'active') throw new Error({ expired: 'Votre abonnement a expiré.', banned: 'Ce compte est banni par le fournisseur.', disabled: 'Ce compte est désactivé.' }[st] || `Compte « ${info.user_info.status} » sur le serveur.`);
      return info;
    }
    if (!acc.url) throw new Error('Collez le lien de votre liste M3U.');
    m3uText = await fetchText(acc.url, 180000);
    if (!/#EXTM3U|#EXTINF/i.test(m3uText.slice(0, 20000))) { m3uText = null; throw new Error('Ce lien ne renvoie pas une liste M3U.'); }
    return null;
  }

  /* ---------- catalogue ---------- */
  const rate = s => {
    let r = s.rating_5based != null && s.rating_5based !== '' ? +s.rating_5based * 2 : +s.rating;
    if (!isFinite(r) || r <= 0) return 0;
    return Math.min(10, Math.round(r * 10) / 10);
  };
  const year = (s, name) => {
    const y = str(s.year || s.releaseDate || s.release_date || s.releasedate).slice(0, 4);
    if (/^\d{4}$/.test(y)) return y;
    const m = str(name).match(/[(\[](19\d\d|20\d\d)[)\]]/);
    return m ? m[1] : '';
  };

  async function loadXtream(progress) {
    const jobs = {
      liveCats: 'get_live_categories', live: 'get_live_streams',
      vodCats: 'get_vod_categories', vod: 'get_vod_streams',
      seriesCats: 'get_series_categories', series: 'get_series',
    };
    const raw = {};
    let done = 0;
    const info = await xt({}, 30000).catch(() => null);
    if (info?.user_info && +info.user_info.auth === 0) throw new Error('Identifiant ou mot de passe incorrect.');
    progress?.(0.08, 'info');
    await Promise.all(Object.entries(jobs).map(async ([k, action]) => {
      try { raw[k] = arr(await xt({ action }, 240000)); }
      catch (e) { if (k === 'live') throw e; raw[k] = []; }
      progress?.(0.08 + 0.9 * (++done / 6), k);
    }));
    const cats = l => l.map(c => ({ id: str(c.category_id), name: str(c.category_name).trim() || 'Sans nom' }));
    return {
      info,
      liveCats: cats(raw.liveCats),
      live: raw.live.map((s, i) => ({
        id: str(s.stream_id), num: +s.num || i + 1, name: str(s.name).trim(), logo: str(s.stream_icon),
        cat: str(s.category_id), archive: +s.tv_archive === 1, archiveDays: +s.tv_archive_duration || 0,
      })).filter(c => c.id && c.name),
      vodCats: cats(raw.vodCats),
      vod: raw.vod.map(s => ({
        id: str(s.stream_id), name: str(s.name).trim(), poster: str(s.stream_icon), cat: str(s.category_id),
        rating: rate(s), added: +s.added || 0, ext: str(s.container_extension) || 'mp4', year: year(s, s.name),
      })).filter(v => v.id && v.name),
      seriesCats: cats(raw.seriesCats),
      series: raw.series.map(s => ({
        id: str(s.series_id), name: str(s.name).trim(), poster: str(s.cover), cat: str(s.category_id),
        rating: rate(s), added: +s.last_modified || 0, year: year(s, s.name), plot: str(s.plot), genre: str(s.genre),
      })).filter(v => v.id && v.name),
    };
  }

  function parseM3U(text) {
    const items = [];
    let cur = null, group = '';
    for (const rawLine of text.split(/\r?\n/)) {
      const l = rawLine.trim();
      if (!l) continue;
      if (l.startsWith('#EXTINF')) {
        const at = {};
        l.replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { at[k.toLowerCase()] = v; return ''; });
        const stripped = l.replace(/([\w-]+)="[^"]*"/g, '');
        const name = stripped.slice(stripped.indexOf(',') + 1).trim() || at['tvg-name'] || 'Sans nom';
        cur = { name, logo: at['tvg-logo'] || '', group: at['group-title'] || '', chno: at['tvg-chno'] || '' };
        group = '';
      } else if (l.startsWith('#EXTGRP:')) {
        group = l.slice(8).trim();
      } else if (l.startsWith('#')) {
        continue;
      } else if (cur) {
        items.push({ ...cur, group: cur.group || group, url: l });
        cur = null;
      }
    }
    return items;
  }

  async function loadM3U(progress) {
    const text = m3uText || await fetchText(A.url, 180000);
    m3uText = null;
    progress?.(0.7, 'parse');
    const live = [], vod = [], liveCats = new Map(), vodCats = new Map();
    parseM3U(text).forEach((it, i) => {
      const isVod = /\/(movie|series)\//i.test(it.url) || /\.(mp4|mkv|avi|mov|m4v)(\?|$)/i.test(it.url);
      const g = it.group || 'Sans catégorie';
      const cm = isVod ? vodCats : liveCats;
      if (!cm.has(g)) cm.set(g, { id: 'g' + cm.size, name: g });
      const cat = cm.get(g).id;
      if (isVod) vod.push({ id: 'm' + i, name: it.name, poster: it.logo, cat, rating: 0, added: 0, ext: '', year: year({}, it.name), url: it.url });
      else live.push({ id: 'm' + i, num: +it.chno || live.length + 1, name: it.name, logo: it.logo, cat, archive: false, archiveDays: 0, url: it.url });
    });
    return { info: null, liveCats: [...liveCats.values()], live, vodCats: [...vodCats.values()], vod, seriesCats: [], series: [] };
  }

  // Index, compteurs, catégories vides retirées, noms normalisés pour la recherche
  function hydrate(d) {
    const index = (items, cats) => {
      const byCat = new Map();
      for (const x of items) {
        x._n = U.norm(x.name);
        if (!byCat.has(x.cat)) byCat.set(x.cat, []);
        byCat.get(x.cat).push(x);
      }
      const known = new Set(cats.map(c => c.id));
      const out = cats.filter(c => byCat.has(c.id)).map(c => ({ ...c, n: byCat.get(c.id).length }));
      const orphans = [...byCat.keys()].filter(k => !known.has(k));
      if (orphans.length) {
        const all = orphans.flatMap(k => byCat.get(k));
        byCat.set('__other', all);
        out.push({ id: '__other', name: 'Autres', n: all.length });
      }
      return { byCat, cats: out };
    };
    const L = index(d.live, d.liveCats), V = index(d.vod, d.vodCats), S = index(d.series, d.seriesCats);
    d.liveCats = L.cats; d.liveByCat = L.byCat;
    d.vodCats = V.cats; d.vodByCat = V.byCat;
    d.seriesCats = S.cats; d.seriesByCat = S.byCat;
    d.liveById = new Map(d.live.map(c => [c.id, c]));
    d.vodById = new Map(d.vod.map(c => [c.id, c]));
    d.seriesById = new Map(d.series.map(c => [c.id, c]));
    const newest = l => l.some(x => x.added) ? [...l].sort((a, b) => b.added - a.added).slice(0, 24) : l.slice(0, 24);
    d.vodNew = newest(d.vod);
    d.seriesNew = newest(d.series);
    return d;
  }

  async function load({ force = false, progress } = {}) {
    const ck = 'catalog-' + key();
    if (!force && window.strato) {
      const c = await window.strato.cacheRead(ck);
      if (c && Date.now() - c.mtime < 12 * 3600e3) {
        try {
          D = hydrate(JSON.parse(c.data));
          D.at = c.mtime;
          if (A.type === 'xtream') xt({}, 20000).then(i => { if (i?.user_info && D) D.info = i; }).catch(() => { });
          return D;
        } catch { }
      }
    }
    const d = A.type === 'xtream' ? await loadXtream(progress) : await loadM3U(progress);
    d.at = Date.now();
    window.strato?.cacheWrite(ck, JSON.stringify({ info: d.info, liveCats: d.liveCats, live: d.live, vodCats: d.vodCats, vod: d.vod, seriesCats: d.seriesCats, series: d.series }));
    D = hydrate(d);
    return D;
  }

  /* ---------- guide des programmes (EPG) ---------- */
  const b64 = s => {
    if (!s) return '';
    try { return new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0))).trim(); } catch { return str(s); }
  };
  const ts = (unix, txt) => {
    if (unix && +unix > 0) return +unix * 1000;
    const t = Date.parse(str(txt).replace(' ', 'T'));
    return isFinite(t) ? t : 0;
  };
  function parseListings(r) {
    return arr(r?.epg_listings).map(p => ({
      title: b64(p.title) || 'Programme', desc: b64(p.description),
      s: ts(p.start_timestamp, p.start), e: ts(p.stop_timestamp, p.end || p.stop),
      raw: str(p.start), archive: +p.has_archive === 1,
    })).filter(p => p.s && p.e > p.s).sort((a, b) => a.s - b.s);
  }

  // File d'attente : au plus 6 requêtes EPG simultanées pour ne pas saturer le serveur
  const queue = []; let running = 0;
  const limited = fn => new Promise((res, rej) => { queue.push(() => fn().then(res, rej)); pump(); });
  function pump() {
    while (running < 6 && queue.length) {
      running++;
      queue.shift()().finally(() => { running--; pump(); });
    }
  }
  const epgCache = new Map();
  function shortEpg(ch) {
    if (!A || A.type !== 'xtream' || ch.url) return Promise.resolve([]);
    const c = epgCache.get(ch.id);
    if (c && Date.now() - c.t < 10 * MIN && (!c.end || c.end > Date.now())) return c.p;
    const entry = { t: Date.now(), end: 0, p: null };
    entry.p = limited(() => xt({ action: 'get_short_epg', stream_id: ch.id, limit: 14 }, 20000))
      .then(r => {
        const l = parseListings(r).filter(p => p.e > Date.now() - 2 * 60 * MIN);
        entry.end = l.length ? l[0].e : 0;
        return l;
      })
      .catch(() => { epgCache.delete(ch.id); return []; });
    epgCache.set(ch.id, entry);
    return entry.p;
  }
  async function archive(ch) {
    if (!A || A.type !== 'xtream' || !ch.archive) return [];
    const r = await xt({ action: 'get_simple_data_table', stream_id: ch.id }, 45000);
    const now = Date.now(), from = now - Math.max(1, ch.archiveDays || 7) * 864e5;
    return parseListings(r).filter(p => p.e < now && p.s > from).reverse();
  }

  /* ---------- fiches films et séries ---------- */
  async function vodInfo(v) {
    if (!A || A.type !== 'xtream' || v.url) return {};
    const r = await xt({ action: 'get_vod_info', vod_id: v.id }, 30000);
    const i = r?.info || {};
    const bp = i.backdrop_path;
    return {
      plot: str(i.plot || i.description), cast: str(i.cast || i.actors), director: str(i.director),
      genre: str(i.genre), duration: str(i.duration), backdrop: Array.isArray(bp) ? str(bp[0]) : str(bp),
      poster: str(i.movie_image || i.cover_big) || v.poster, year: year(i, v.name) || v.year,
      trailer: str(i.youtube_trailer), rating: rate(i) || v.rating,
      ext: str(r?.movie_data?.container_extension) || v.ext,
    };
  }
  async function seriesInfo(s) {
    const r = await xt({ action: 'get_series_info', series_id: s.id }, 45000);
    const i = r?.info || {};
    const bp = i.backdrop_path;
    const eps = r?.episodes || {};
    const seasons = Object.keys(eps).sort((a, b) => +a - +b).map(n => ({
      num: n,
      eps: arr(eps[n]).map(e => ({
        id: str(e.id), num: +e.episode_num || 0, season: n, title: str(e.title),
        ext: str(e.container_extension) || 'mp4', plot: str(e.info?.plot), dur: str(e.info?.duration),
        img: str(e.info?.movie_image || e.info?.cover_big),
      })).sort((a, b) => a.num - b.num),
    })).filter(x => x.eps.length);
    return {
      plot: str(i.plot) || s.plot, cast: str(i.cast), director: str(i.director), genre: str(i.genre) || s.genre,
      backdrop: Array.isArray(bp) ? str(bp[0]) : str(bp), poster: str(i.cover) || s.poster,
      year: year(i, s.name) || s.year, rating: rate(i) || s.rating, trailer: str(i.youtube_trailer), seasons,
    };
  }

  /* ---------- URL des flux ---------- */
  const cred = () => `${enc(A.user)}/${enc(A.pass)}`;
  const pad = n => String(n).padStart(2, '0');
  const liveUrl = (ch, fmt) => ch.url || `${A.server}/live/${cred()}/${ch.id}.${fmt || 'ts'}`;
  const vodUrl = (v, ext) => v.url || `${A.server}/movie/${cred()}/${v.id}.${ext || v.ext || 'mp4'}`;
  const epUrl = ep => `${A.server}/series/${cred()}/${ep.id}.${ep.ext || 'mp4'}`;
  function replayUrl(ch, p) {
    const minutes = Math.max(1, Math.round((p.e - p.s) / MIN));
    let start;
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(p.raw)) start = p.raw.slice(0, 10) + ':' + p.raw.slice(11, 13) + '-' + p.raw.slice(14, 16);
    else { const d = new Date(p.s); start = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`; }
    return `${A.server}/timeshift/${cred()}/${minutes}/${start}/${ch.id}.ts`;
  }

  return {
    normServer, parseGetUrl, key, login, load, shortEpg, archive, vodInfo, seriesInfo,
    liveUrl, vodUrl, epUrl, replayUrl,
    setAccount: a => { A = a; },
    account: () => A,
    data: () => D,
    isXtream: () => A?.type === 'xtream',
    formats: () => arr(D?.info?.user_info?.allowed_output_formats).map(String),
    logout: () => { A = null; D = null; epgCache.clear(); },
  };
})();
