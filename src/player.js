/* Strato TV — lecteur plein écran : direct, replay, films et épisodes */
const Player = (() => {
  const { $, esc, hm, dur, toast, MIN, day } = U;
  const el = $('#player'), v = $('#pVideo');
  let hls = null, mp = null, engine = '', onCloseCb = null, tickT = 0, saveT = 0, idleT = 0, zt = 0;
  const S = {
    kind: null, ch: null, list: [], idx: -1, item: null, series: null, eps: null, epIdx: -1, prog: null,
    url: '', fmt: 'ts', alt: false, recovered: false, epg: [], archive: [], startAt: 0, pausedAt: 0,
    lastFocus: null, digits: '', digitT: 0, stallT: 0, zapT: 0, stalls: 0, lock: null,
    tx: null, txFor: '', txInfo: null, txVt: false, seekT: 0, audioChk: 0,
  };
  // Conversion du son par ffmpeg (AC3 / E-AC3 / DTS illisibles par le lecteur intégré)
  let txOk = false;
  const needTx = new Set(); // flux qui ont déjà eu besoin de la conversion pendant cette session
  window.strato?.txAvailable?.().then(r => { txOk = !!r; }).catch(() => { });
  // Position / durée réelles (en mode converti, la vidéo repart de 0 à chaque saut)
  const pos = () => S.tx ? (S.tx.pending ?? S.tx.off + v.currentTime) : v.currentTime;
  const len = () => S.tx ? (S.tx.dur || Infinity) : v.duration;

  /* ---------- moteurs de lecture ---------- */
  function destroy() {
    clearTimeout(S.stallT); clearTimeout(S.seekT); clearTimeout(S.audioChk);
    if (S.tx) { S.tx = null; window.strato?.txStop?.(); }
    if (hls) { try { hls.destroy(); } catch { } hls = null; }
    if (mp) { try { mp.pause(); mp.unload(); mp.detachMediaElement(); mp.destroy(); } catch { } mp = null; }
    engine = '';
    v.removeAttribute('src');
    try { v.load(); } catch { }
    $('#pQual').hidden = true; $('#pAudio').hidden = true;
  }

  function kindOf(url, live) {
    const p = url.split(/[?#]/)[0].toLowerCase();
    const m = p.match(/\/[^/]*\.([a-z0-9]{2,5})$/);
    const ext = m ? m[1] : '';
    if (ext === 'm3u8' || ext === 'm3u') return 'hls';
    if (ext === 'ts' || ext === 'mts' || (live && !ext)) return 'ts';
    return 'native';
  }

  function seekOnLoad(t) {
    if (t > 0) v.addEventListener('loadedmetadata', () => { try { v.currentTime = t; } catch { } }, { once: true });
  }

  function start(url, { live = false, startAt = 0 } = {}) {
    destroy();
    S.url = url; S.recovered = false; S.startAt = startAt;
    state('loading');
    if (url !== S.txFor) { S.txFor = ''; S.txInfo = null; S.txVt = false; }
    // Flux déjà reconnu comme illisible en direct : on passe tout de suite par la conversion
    if (txOk && (url === S.txFor || needTx.has(url))) { S.txFor = url; startTx(live ? 0 : startAt); return; }
    const k = kindOf(url, live);
    // Films et séries : on passe toujours par ffmpeg. Le lecteur intégré ne garde que 20 à 30 s d'avance et
    // gère mal les coupures du fournisseur (chargements en pleine lecture). ffmpeg garde 90 s d'avance et se
    // reconnecte tout seul. L'image et le son sont recopiés tels quels quand c'est possible.
    if (txOk && !live && k === 'native' && (S.kind === 'vod' || S.kind === 'episode')) {
      S.txFor = url; S.txPref = true;
      startTx(startAt);
      return;
    }
    S.txPref = false;
    if (k === 'hls' && window.Hls && Hls.isSupported()) {
      engine = 'hls';
      // Démarre directement dans la meilleure qualité (par défaut hls.js commence en basse qualité et monte peu à peu)
      hls = new Hls({
        enableWorker: true, backBufferLength: live ? 30 : 90, maxBufferLength: live ? 20 : 60, startPosition: startAt > 0 ? startAt : -1,
        abrEwmaDefaultEstimate: 25e6, abrBandWidthFactor: 0.9, abrBandWidthUpFactor: 0.8, capLevelToPlayerSize: false,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { fillQual(); v.play().catch(() => { }); });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, fillAudio);
      hls.on(Hls.Events.LEVEL_SWITCHED, tech);
      hls.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !S.recovered) { S.recovered = true; hls.recoverMediaError(); return; }
        fail(d.details || 'Erreur HLS', d.response?.code);
      });
      hls.loadSource(url);
      hls.attachMedia(v);
    } else if (k === 'ts' && window.mpegts && mpegts.isSupported()) {
      engine = 'ts';
      mp = mpegts.createPlayer({ type: 'mpegts', isLive: live, url }, {
        enableWorker: true, lazyLoad: !live, autoCleanupSourceBuffer: true,
        liveBufferLatencyChasing: live, liveBufferLatencyMaxLatency: 8, liveBufferLatencyMinRemain: 2,
      });
      mp.on(mpegts.Events.ERROR, (type, detail, info) => fail(`${type} · ${detail}${info?.msg ? ' · ' + info.msg : ''}`, info?.code));
      mp.on(mpegts.Events.MEDIA_INFO, tech);
      mp.attachMediaElement(v);
      mp.load();
      seekOnLoad(startAt);
      v.play().catch(() => { });
    } else startNative(url, startAt);
    tech();
  }
  function startNative(url, startAt) {
    engine = 'native';
    v.src = url;
    seekOnLoad(startAt);
    v.play().catch(() => { });
    tech();
  }

  /* ---------- mode converti (ffmpeg) ---------- */
  async function startTx(at = 0, a) {
    const url = S.url;
    destroy();
    engine = 'tx'; S.txFor = url;
    state('loading'); tech();
    if (!S.txInfo) S.txInfo = await window.strato.txProbe(url).catch(() => null);
    if (S.url !== url || engine !== 'tx' || el.hidden) return;
    const info = S.txInfo;
    if (!info || (!info.video && !info.audio.length)) {
      engine = ''; S.txInfo = null;
      // ffmpeg n'a pas pu analyser le fichier : on tente quand même le lecteur intégré
      if (S.txPref && !needTx.has(url)) { S.txPref = false; S.txFor = '__direct__'; startNative(url, at); return; }
      fail(info?.err || 'Analyse du fichier impossible', 'codec'); return;
    }
    if (a == null) a = pickAudio(info.audio);
    S.tx = { off: at, dur: info.dur, a, pending: null, hold: false };
    const src = await window.strato.txUrl({ url, t: at, a, vt: S.txVt });
    if (S.url !== url || !S.tx) return;
    // Flux MPEG-TS produit par ffmpeg, lu par mpegts.js (gère H.264 et HEVC)
    mp = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: src }, {
      enableWorker: true, lazyLoad: false, autoCleanupSourceBuffer: true, liveBufferLatencyChasing: false,
      autoCleanupMaxBackwardDuration: 60, autoCleanupMinBackwardDuration: 30,
    });
    mp.on(mpegts.Events.ERROR, (type, detail, info2) => {
      if (S.url !== url || engine !== 'tx') return;
      if (type === mpegts.ErrorTypes.MEDIA_ERROR && retryTxVideo()) return;
      fail(`${type} · ${detail}${info2?.msg ? ' · ' + info2.msg : ''}`, type === mpegts.ErrorTypes.MEDIA_ERROR ? 'codec' : info2?.code);
    });
    mp.on(mpegts.Events.MEDIA_INFO, tech);
    mp.attachMediaElement(v);
    mp.load();
    v.play().catch(() => { });
    fillAudio(); tech();
    // Garde-fou : si le flux converti ne démarre pas, on relance (3 fois au plus)
    clearTimeout(S.stallT);
    S.stallT = setTimeout(() => {
      if (S.tx && S.url === url && el.dataset.state === 'loading') {
        if (++S.stalls > 3) fail('Le flux converti ne démarre pas');
        else startTx(at, a);
      }
    }, 20000);
  }
  // Piste son par défaut : le français en priorité (VFF, puis VF/VFQ), sinon la piste par défaut du fichier
  function pickAudio(list) {
    const txt = t => `${t.title} ${t.lang}`;
    const tests = [/\bVFF\b|TRUEFRENCH/i, /\b(VF|VFI|FRENCH|Fran[cç]ais|fre|fra)\b/i, /\bVFQ\b|qu[ée]b/i];
    for (const re of tests) { const i = list.findIndex(t => re.test(txt(t))); if (i >= 0) return i; }
    const d = list.findIndex(t => t.def);
    return d >= 0 ? d : 0;
  }
  // Bascule automatique vers le mode converti quand le son ou l'image n'est pas lisible
  // (chaînes en direct, replay, films, séries : n'importe quel moteur de lecture)
  function toTx(why) {
    if (!txOk || !engine || engine === 'tx' || S.txFor === S.url) return false;
    const at = S.kind === 'live' ? 0 : (v.currentTime > 1 ? v.currentTime : S.startAt);
    toast('Format non pris en charge par le lecteur : conversion automatique…');
    console.log('[tx] bascule :', why);
    S.txFor = S.url;
    needTx.add(S.url);
    if (needTx.size > 300) needTx.delete(needTx.values().next().value);
    startTx(at);
    return true;
  }
  function txSeek(target) {
    const d = len();
    S.tx.pending = Math.max(0, isFinite(d) ? Math.min(d - 2, target) : target);
    tick();
    clearTimeout(S.seekT);
    S.seekT = setTimeout(() => { if (S.tx) startTx(S.tx.pending, S.tx.a); }, 450);
  }

  function pickFmt() {
    const pref = Settings.get().fmt;
    if (pref === 'm3u8' || pref === 'ts') return pref;
    const allowed = API.formats();
    if (!allowed.length || allowed.includes('ts')) return 'ts';
    return allowed.includes('m3u8') ? 'm3u8' : 'ts';
  }

  function fail(msg, code) {
    if (el.hidden) return;
    const m = String(msg || '');
    // Format illisible par le lecteur intégré : conversion par ffmpeg
    const codecish = code === 'codec' || /codec|MediaError|MediaMSE|MEDIA_ERR|bufferAdd|bufferAppend|not ?supported|unsupported|decode|demux/i.test(m);
    if (codecish && toTx('erreur : ' + m)) return;
    // En direct : on retente une fois dans l'autre format (TS ↔ HLS)
    if (S.kind === 'live' && !S.ch.url && !S.alt) {
      S.alt = true;
      S.fmt = S.fmt === 'ts' ? 'm3u8' : 'ts';
      start(API.liveUrl(S.ch, S.fmt), { live: true });
      return;
    }
    const at = pos();
    destroy();
    S.startAt = at > 1 ? at : S.startAt;
    let human = 'Impossible de lire ce flux.';
    if (code === 401 || code === 403 || /\b40[13]\b/.test(m)) human = 'Le serveur refuse l’accès (trop d’écrans connectés ou abonnement inactif).';
    else if (code === 404 || /\b404\b/.test(m)) human = 'Ce flux est introuvable sur le serveur (404).';
    else if (code === 'codec' || /codec|not ?supported|unsupported|decode|MEDIA_ERR_SRC/i.test(m)) human = txOk ? 'Ce flux n’a pas pu être lu, même après conversion. Il est peut-être abîmé côté fournisseur.'
      : 'Le lecteur intégré ne sait pas lire ce format, et « ffmpeg.exe » est introuvable à côté de l’application.';
    else if (/network|timeout|Exception|Http/i.test(m)) human = 'Connexion au flux perdue.';
    state('error', human, m);
  }

  function retry() {
    const at = S.startAt;
    if (S.kind === 'live') { S.alt = false; S.fmt = pickFmt(); start(API.liveUrl(S.ch, S.fmt), { live: true }); }
    else start(S.url, { startAt: at });
  }
  function retryTxVideo() {
    // Le flux converti ne passe pas (vidéo HEVC non gérée par la carte graphique…) : on convertit aussi l'image
    if (engine !== 'tx' || S.txVt) return false;
    S.txVt = true;
    toast('Conversion de l’image en cours…');
    startTx(S.tx ? pos() : S.startAt, S.tx?.a);
    return true;
  }

  function state(k, msg, detail) {
    const s = $('#pState');
    el.dataset.state = k || '';
    if (k === 'loading') s.innerHTML = '<div class="spin"></div>';
    else if (k === 'error') {
      s.innerHTML = `<div class="p-err"><b>${esc(msg)}</b>${detail ? `<span class="mono">${esc(detail)}</span>` : ''}
        <div class="cta"><button class="btn primary" data-p="retry">${ICON.restart}Réessayer</button><button class="btn ghost" data-p="vlc">Ouvrir dans VLC</button></div></div>`;
      wake(true);
      playIcon();
    } else s.innerHTML = '';
  }

  /* ---------- événements vidéo ---------- */
  v.addEventListener('playing', () => { clearTimeout(S.stallT); S.stalls = 0; if (el.dataset.state === 'loading') state(''); playIcon(); });
  v.addEventListener('canplay', () => { if (el.dataset.state === 'loading' && !v.paused) state(''); });
  v.addEventListener('waiting', () => {
    if (el.hidden) return;
    state('loading');
    clearTimeout(S.stallT);
    S.stallT = setTimeout(() => {
      if (el.hidden || el.dataset.state !== 'loading') return;
      if (++S.stalls > 3) { fail('Le flux ne répond plus'); return; }
      toast('Reconnexion au flux…');
      S.startAt = pos();
      retry();
    }, S.kind === 'live' ? 12000 : engine === 'tx' ? 10000 : 25000);
  });
  v.addEventListener('pause', playIcon);
  v.addEventListener('play', playIcon);
  v.addEventListener('loadedmetadata', () => {
    tech(); fillAudio();
    // Son ou image illisible (AC3, DTS, MPEG-2…) : la lecture « marche » mais sans son ou sans image
    if (engine && engine !== 'tx' && txOk && S.txFor !== S.url) {
      if (engine === 'native' && v.audioTracks && v.audioTracks.length === 0) { toTx('aucune piste audio lisible'); return; }
      clearTimeout(S.audioChk);
      const url = S.url, eng = engine;
      let t0 = -1;
      const chk = () => {
        if (engine !== eng || S.url !== url) return;
        if (v.paused || v.readyState < 3) { S.audioChk = setTimeout(chk, 1000); return; }
        if (t0 < 0) { t0 = v.currentTime; S.audioChk = setTimeout(chk, 2500); return; } // on attend 2,5 s de vraie lecture
        if (v.currentTime - t0 < 1.5) { S.audioChk = setTimeout(chk, 1000); return; }
        if (v.webkitAudioDecodedByteCount === 0) toTx('aucun son décodé');
        else if (v.videoHeight === 0 && v.webkitVideoDecodedByteCount === 0) toTx('aucune image décodée');
      };
      S.audioChk = setTimeout(chk, 500);
    }
  });
  v.addEventListener('error', async () => {
    if (engine === 'tx' && v.getAttribute('src')) {
      if (retryTxVideo()) return;
      fail(v.error?.message || 'Conversion impossible', 'codec');
      return;
    }
    if (engine !== 'native' || !v.getAttribute('src')) return;
    const e = v.error, url = S.url;
    if ((e?.code === 3 || e?.code === 4) && toTx('erreur ' + e.code)) return;
    let code = e?.code === 4 ? 'codec' : 0;
    // Le navigateur ne donne pas le code HTTP : on le vérifie pour un message juste (403/404 ≠ format)
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctl.signal });
      clearTimeout(t); ctl.abort();
      if (r.status >= 400) code = r.status;
    } catch { }
    if (S.url === url) fail(e?.message || 'MEDIA_ERR ' + (e?.code || ''), code);
  });
  v.addEventListener('ended', () => {
    // Flux converti interrompu avant la fin réelle : on reprend où on en était
    if (engine === 'tx' && S.tx && isFinite(len()) && pos() < len() - 15) { startTx(pos(), S.tx.a); return; }
    saveProgress();
    if (S.kind === 'episode' && S.epIdx < S.eps.length - 1) { toast('Épisode suivant'); playEp(S.series, S.eps, S.epIdx + 1, 0); }
    else if (S.kind === 'live') retry();
    else if (S.kind === 'vod' || S.kind === 'episode') close();
  });

  /* ---------- ouverture ---------- */
  function show() {
    if (!el.hidden) return;
    S.lastFocus = document.activeElement;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    clearInterval(tickT); clearInterval(saveT);
    tickT = setInterval(tick, 1000);
    saveT = setInterval(saveProgress, 5000);
    const vol = Store.get('vol', { v: 1, m: false });
    v.volume = vol.v; v.muted = vol.m; volUi();
    try { navigator.wakeLock?.request('screen').then(l => { S.lock = l; }).catch(() => { }); } catch { }
    wake();
  }

  function open(o) {
    show();
    closeReplay();
    if (o.kind === 'live') playLive(o.ch, o.list);
    else if (o.kind === 'vod') playVod(o.item, o.url, o.startAt);
    else if (o.kind === 'episode') playEp(o.series, o.eps, o.idx, o.startAt);
    else if (o.kind === 'replay') playReplay(o.ch, o.prog, o.list);
    $('#pClose').focus({ preventScroll: true });
  }

  function playLive(ch, list, delay = 0) {
    saveProgress();
    S.kind = 'live'; S.ch = ch; S.item = null; S.prog = null;
    if (list && list.length) S.list = list;
    if (!S.list.includes(ch)) S.list = [ch];
    S.idx = S.list.indexOf(ch);
    S.fmt = pickFmt(); S.alt = false; S.epg = []; S.stalls = 0;
    Lib.pushRecent(ch.id);
    flashZap(ch.num || '');
    osd(); renderStrip();
    clearTimeout(S.zapT);
    destroy(); state('loading');
    const go = () => { if (S.ch === ch && S.kind === 'live') start(API.liveUrl(ch, S.fmt), { live: true }); };
    if (delay) S.zapT = setTimeout(go, delay); else go();
    API.shortEpg(ch).then(l => { if (S.ch === ch && S.kind === 'live') { S.epg = l; osd(); } });
  }

  function playReplay(ch, prog, list) {
    saveProgress();
    S.kind = 'replay'; S.ch = ch; S.prog = prog; S.item = null;
    if (list && list.length) S.list = list;
    if (!S.list.includes(ch)) S.list = [ch];
    S.idx = S.list.indexOf(ch);
    osd(); renderStrip();
    start(API.replayUrl(ch, prog), { live: false });
  }

  function playVod(item, url, startAt = 0) {
    saveProgress();
    S.kind = 'vod'; S.item = item; S.ch = null; S.series = null;
    osd();
    start(url || API.vodUrl(item), { startAt });
  }

  function playEp(series, eps, idx, startAt) {
    if (!eps[idx]) return;
    saveProgress();
    S.kind = 'episode'; S.series = series; S.eps = eps; S.epIdx = idx; S.item = eps[idx]; S.ch = null;
    if (startAt == null) {
      const p = Lib.getProg('ep:' + eps[idx].id);
      startAt = p && !p.done ? p.pos : 0;
    }
    osd();
    start(API.epUrl(eps[idx]), { startAt });
  }

  function zapBy(d) {
    if (S.kind === 'episode') { const i = S.epIdx + d; if (S.eps[i]) playEp(S.series, S.eps, i, 0); return; }
    if (S.kind !== 'live' && S.kind !== 'replay') return;
    const L = S.list, i = (S.idx + d + L.length) % L.length;
    playLive(L[i], null, 350);
  }

  /* ---------- affichage (OSD) ---------- */
  const vis = (sel, on) => { $(sel).hidden = !on; };
  function osd() {
    const k = S.kind, live = k === 'live', tv = live || k === 'replay';
    if (tv) { $('#pNum').textContent = S.ch.num || ''; $('#pName').textContent = S.ch.name; }
    else if (k === 'vod') { $('#pNum').textContent = ''; $('#pName').textContent = S.item.name; $('#pProg').textContent = [S.item.year, 'Film'].filter(Boolean).join(' · '); }
    else if (k === 'episode') {
      const ep = S.item;
      $('#pNum').textContent = `S${ep.season}·É${ep.num}`;
      $('#pName').textContent = S.series.name;
      $('#pProg').textContent = ep.title || `Épisode ${ep.num}`;
    }
    if (k === 'replay') $('#pProg').textContent = `Replay · ${S.prog.title} · ${day(S.prog.s)} ${hm(S.prog.s)}`;
    vis('#pPrev', tv || (k === 'episode' && S.epIdx > 0));
    vis('#pNext', tv || (k === 'episode' && S.epIdx < S.eps.length - 1));
    $('#pPrev').textContent = k === 'episode' ? '◀ Ép. préc.' : 'CH −';
    $('#pNext').textContent = k === 'episode' ? 'Ép. suiv. ▶' : 'CH +';
    vis('#pBack', !live); vis('#pFwd', !live);
    vis('#pLive', tv);
    $('#pLive').textContent = live ? 'DIRECT' : 'Revenir au direct';
    $('#pLive').classList.toggle('shift', !live);
    vis('#pReplay', tv && S.ch.archive && API.isXtream());
    vis('#strip', tv);
    $('#pSeek').classList.toggle('can', !live);
    $('#pHint').textContent = tv ? '↑↓ zapper · chiffres = n° de chaîne · Espace pause · F plein écran'
      : '←→ ±10 s · Espace pause · F plein écran';
    playIcon(); tick();
  }

  function tick() {
    if (el.hidden) return;
    if (S.kind === 'live') {
      const now = Date.now(), i = S.epg.findIndex(x => x.s <= now && now < x.e), p = S.epg[i], n = S.epg[i + 1];
      $('#pProg').textContent = p ? p.title + (n ? `  ·  ensuite ${hm(n.s)} ${n.title}` : '') : 'En direct';
      $('#pStart').textContent = p ? hm(p.s) : '';
      $('#pEnd').textContent = p ? hm(p.e) : '';
      $('#pBar').style.width = p ? Math.min(100, (now - p.s) / (p.e - p.s) * 100) + '%' : '0%';
    } else {
      const d = len(), c = pos();
      const ok = isFinite(d) && d > 0;
      if (engine === 'tx' && S.tx) {
        // Avance en mémoire : on suspend ffmpeg au-delà de 90 s et on le relance sous 45 s
        const b = v.buffered, ahead = b.length ? b.end(b.length - 1) - v.currentTime : 0;
        const hold = ahead > 90 ? true : ahead < 45 ? false : S.tx.hold;
        if (hold !== S.tx.hold) { S.tx.hold = hold; window.strato?.txHold?.(hold); }
      }
      $('#pStart').textContent = dur(c);
      $('#pEnd').textContent = ok ? dur(d) : '--:--';
      $('#pBar').style.width = ok ? Math.min(100, c / d * 100) + '%' : '0%';
    }
    tech();
  }

  function tech() {
    const parts = [], h = v.videoHeight, w = v.videoWidth;
    // On se base aussi sur la largeur : un film 1920×800 (format cinéma) est bien du 1080p
    if (h) parts.push(w >= 3500 || h >= 2000 ? '2160p' : w >= 1800 || h >= 1000 ? '1080p' : w >= 1200 || h >= 700 ? '720p' : h + 'p');
    if (engine === 'hls' && hls) { const l = hls.levels?.[hls.currentLevel]; if (l?.bitrate) parts.push((l.bitrate / 1e6).toFixed(1) + ' Mb/s'); }
    if (engine === 'ts' && mp?.statisticsInfo?.speed) parts.push((mp.statisticsInfo.speed * 8 / 1000).toFixed(1) + ' Mb/s');
    if (engine === 'tx') {
      const a = S.txInfo?.audio?.[S.tx?.a];
      const vc = S.txInfo?.video?.codec, n = parts.length;
      if (a && a.codec !== 'aac') parts.push(`Son ${a.codec.toUpperCase().replace('EAC3', 'E-AC3')} → AAC`);
      if (S.txVt || (vc && !['h264', 'hevc'].includes(vc))) parts.push(`Image ${vc ? vc.toUpperCase().replace('MPEG2VIDEO', 'MPEG-2').replace('MPEG4', 'MPEG-4') + ' ' : ''}convertie`);
      if (parts.length === n) parts.push('Lecture optimisée');
    }
    parts.push({ hls: 'HLS', ts: 'MPEG-TS', native: 'Direct' }[engine] || '');
    $('#pTech').textContent = parts.filter(Boolean).join(' · ');
    $('#pTech').hidden = !engine;
  }

  function playIcon() {
    const b = $('#pPlay');
    b.innerHTML = v.paused ? ICON.playBig : ICON.pause;
    b.setAttribute('aria-label', v.paused ? 'Lecture' : 'Pause');
  }

  function fillQual() {
    const q = $('#pQual');
    if (engine !== 'hls' || !hls || hls.levels.length < 2) { q.hidden = true; return; }
    q.innerHTML = '<option value="-1">Auto</option>' + hls.levels.map((l, i) => `<option value="${i}">${l.height ? l.height + 'p' : Math.round(l.bitrate / 1000) + ' kb/s'}</option>`).join('');
    q.value = '-1'; q.hidden = false;
  }
  function fillAudio() {
    const a = $('#pAudio');
    let tracks = [];
    if (engine === 'hls' && hls) tracks = hls.audioTracks.map((t, i) => ({ i, label: t.name || t.lang || 'Piste ' + (i + 1), on: i === hls.audioTrack }));
    else if (engine === 'tx') tracks = (S.txInfo?.audio || []).map((t, i) => ({ i, label: [t.title || langName(t.lang) || 'Piste ' + (i + 1), t.codec.toUpperCase(), t.ch].filter(Boolean).join(' · '), on: i === S.tx?.a }));
    else if (v.audioTracks) tracks = [...v.audioTracks].map((t, i) => ({ i, label: t.label || t.language || 'Piste ' + (i + 1), on: t.enabled }));
    if (tracks.length < 2) { a.hidden = true; return; }
    a.innerHTML = tracks.map(t => `<option value="${t.i}"${t.on ? ' selected' : ''}>🔊 ${esc(t.label)}</option>`).join('');
    a.hidden = false;
  }

  function langName(l) {
    if (!l) return '';
    const m = { fre: 'Français', fra: 'Français', fr: 'Français', eng: 'Anglais', en: 'Anglais', spa: 'Espagnol', ger: 'Allemand', deu: 'Allemand', ita: 'Italien', por: 'Portugais', ara: 'Arabe', jpn: 'Japonais', tur: 'Turc', rus: 'Russe', dut: 'Néerlandais', nld: 'Néerlandais' };
    return m[l.toLowerCase()] || l.toUpperCase();
  }

  function renderStrip() {
    if (S.kind !== 'live' && S.kind !== 'replay') return;
    const L = S.list, i = S.idx, a = Math.max(0, i - 30), b = Math.min(L.length, i + 31);
    $('#strip').innerHTML = L.slice(a, b).map((c, j) => `<button data-si="${a + j}" class="${a + j === i ? 'on' : ''}"><span class="mono">${c.num || ''}</span>${esc(c.name)}</button>`).join('');
    $('#strip .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function flashZap(txt) {
    const z = $('#zap');
    z.textContent = txt;
    z.classList.add('on');
    clearTimeout(zt);
    zt = setTimeout(() => z.classList.remove('on'), 1400);
  }

  function wake(stay) {
    el.classList.remove('idle');
    clearTimeout(idleT);
    if (stay) return;
    idleT = setTimeout(() => {
      if (!v.paused && !el.dataset.state && !$('#replayPanel').classList.contains('on') && !el.contains(document.activeElement?.tagName === 'SELECT' ? document.activeElement : null)) el.classList.add('idle');
    }, 3500);
  }

  /* ---------- replay (catch-up) ---------- */
  async function openReplay() {
    const P = $('#replayPanel'), ch = S.ch;
    P.classList.add('on');
    P.innerHTML = `<div class="rp-head"><div><small>Replay</small><b>${esc(ch.name)}</b></div><button class="pbtn" data-p="rpclose" aria-label="Fermer">${ICON.x}</button></div><div class="spin sm"></div>`;
    let list = [];
    try { list = await API.archive(ch); } catch { }
    if (S.ch !== ch || !P.classList.contains('on')) return;
    S.archive = list;
    let lastDay = '', html = '';
    list.forEach((p, i) => {
      const d = day(p.s);
      if (d !== lastDay) { html += `<h5>${esc(d)}</h5>`; lastDay = d; }
      html += `<button class="rp-item${S.prog && S.prog.s === p.s ? ' on' : ''}" data-ri="${i}"><span class="mono">${hm(p.s)}</span><span>${esc(p.title)}</span></button>`;
    });
    P.querySelector('.spin').outerHTML = html ? `<div class="rp-list">${html}</div>` : '<p class="dim">Aucun programme disponible en replay pour cette chaîne.</p>';
  }
  function closeReplay() { const P = $('#replayPanel'); P.classList.remove('on'); P.innerHTML = ''; }

  /* ---------- progression des films / épisodes ---------- */
  function saveProgress() {
    if (el.hidden || !engine) return;
    const c = pos(), d = len();
    if (!(isFinite(d) && d > 60 && c > 5)) return;
    const done = c / d > 0.94;
    if (S.kind === 'vod') {
      Lib.setProg('vod:' + S.item.id, done ? null : { pos: c, dur: d, name: S.item.name, poster: S.item.poster, id: S.item.id });
    } else if (S.kind === 'episode') {
      const ep = S.item;
      Lib.setProg('ep:' + ep.id, { pos: c, dur: d, done });
      Lib.setProg('ser:' + S.series.id, {
        pos: c, dur: d, done, id: S.series.id, epId: ep.id, season: ep.season, num: ep.num,
        title: ep.title, name: S.series.name, poster: S.series.poster, img: ep.img,
      });
    }
  }

  /* ---------- actions ---------- */
  function togglePlay() {
    if (!engine) return;
    if (v.paused) {
      // en direct, après une longue pause on repart du direct
      if (S.kind === 'live' && S.pausedAt && Date.now() - S.pausedAt > 60000) { S.pausedAt = 0; retry(); return; }
      v.play().catch(() => { });
    } else { S.pausedAt = Date.now(); v.pause(); }
    wake();
  }
  function seek(d) {
    if (S.kind === 'live') return;
    if (S.tx) { txSeek(pos() + d); return; }
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + d));
    tick();
  }
  function volUi() {
    $('#pMute').innerHTML = v.muted || v.volume === 0 ? ICON.mute : ICON.vol;
    $('#pVol').value = v.muted ? 0 : v.volume;
  }
  function saveVol() { Store.set('vol', { v: v.volume, m: v.muted }); volUi(); }
  async function toggleFs() {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await el.requestFullscreen(); } catch { toast('Plein écran indisponible'); }
  }
  async function openVlc() {
    const url = S.url;
    let title = S.kind === 'episode' ? `${S.series.name} S${S.item.season}E${S.item.num}` : (S.item?.name || S.ch?.name || 'Strato TV');
    if (!url) return;
    saveProgress();
    close(); // libère la connexion avant de lancer VLC (comptes à 1 écran)
    const s = Settings.get();
    const r = await window.strato?.openExternal({ url, exe: s.vlc, title, ua: s.ua });
    toast(r?.ok ? 'Lecture lancée dans VLC' : 'VLC est introuvable. Installez-le ou indiquez son chemin dans les Paramètres.');
  }

  function digit(k) {
    const D = API.data();
    if (!D) return;
    S.digits = (S.digits + k).slice(-4);
    flashZap(S.digits);
    clearTimeout(S.digitT);
    S.digitT = setTimeout(() => {
      const n = +S.digits; S.digits = '';
      const c = S.list.find(x => x.num === n) || D.live.find(x => x.num === n);
      if (c) playLive(c, S.list.includes(c) ? null : D.liveByCat.get(c.cat));
      else { flashZap('—'); toast('Aucune chaîne sur ce numéro'); }
    }, S.digits.length >= 4 ? 200 : 1300);
  }

  function close() {
    if (el.hidden) return;
    saveProgress();
    clearTimeout(S.zapT); clearInterval(tickT); clearInterval(saveT);
    destroy();
    closeReplay();
    el.hidden = true;
    el.dataset.state = '';
    document.body.style.overflow = $('#modal').hidden ? '' : 'hidden';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    try { S.lock?.release?.(); } catch { }
    S.lock = null;
    S.lastFocus?.focus?.({ preventScroll: true });
    onCloseCb?.();
  }

  /* ---------- branchements ---------- */
  el.addEventListener('pointermove', () => wake());
  el.addEventListener('pointerdown', () => wake());
  v.addEventListener('dblclick', toggleFs);
  $('#pState').addEventListener('dblclick', toggleFs);
  v.addEventListener('click', () => { if (S.kind !== 'live') togglePlay(); });
  $('#pClose').onclick = close;
  $('#pPrev').onclick = () => zapBy(-1);
  $('#pNext').onclick = () => zapBy(1);
  $('#pPlay').onclick = togglePlay;
  $('#pBack').onclick = () => seek(-10);
  $('#pFwd').onclick = () => seek(10);
  $('#pLive').onclick = () => { if (S.ch) playLive(S.ch); };
  $('#pReplay').onclick = () => ($('#replayPanel').classList.contains('on') ? closeReplay() : openReplay());
  $('#pFs').onclick = toggleFs;
  $('#pVlc').onclick = openVlc;
  $('#pMute').onclick = () => { v.muted = !v.muted; if (!v.muted && v.volume === 0) v.volume = .5; saveVol(); };
  $('#pVol').oninput = e => { v.volume = +e.target.value; v.muted = v.volume === 0; saveVol(); };
  $('#pQual').onchange = e => { if (hls) { hls.currentLevel = +e.target.value; toast('Qualité : ' + e.target.selectedOptions[0].textContent); } };
  $('#pAudio').onchange = e => {
    const i = +e.target.value;
    if (engine === 'tx' && S.tx) { toast('Changement de langue…'); startTx(pos(), i); return; }
    if (engine === 'hls' && hls) hls.audioTrack = i;
    else if (v.audioTracks) [...v.audioTracks].forEach((t, j) => { t.enabled = j === i; });
  };
  $('#pSeek').addEventListener('click', e => {
    if (S.kind === 'live') return;
    const r = e.currentTarget.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    if (S.tx) { if (isFinite(len())) txSeek(f * len()); return; }
    if (!isFinite(v.duration)) return;
    v.currentTime = f * v.duration;
    tick();
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-p],[data-si],[data-ri]');
    if (!b) return;
    if (b.dataset.si) playLive(S.list[+b.dataset.si], null, 0);
    else if (b.dataset.ri) { playReplay(S.ch, S.archive[+b.dataset.ri]); closeReplay(); }
    else if (b.dataset.p === 'retry') retry();
    else if (b.dataset.p === 'vlc') openVlc();
    else if (b.dataset.p === 'rpclose') closeReplay();
  });

  document.addEventListener('keydown', e => {
    if (el.hidden) return;
    wake();
    const tag = e.target.tagName, k = e.key, tv = S.kind === 'live' || S.kind === 'replay';
    if ((tag === 'INPUT' || tag === 'SELECT') && k !== 'Escape') return;
    if (k === 'Escape') {
      e.preventDefault();
      if ($('#replayPanel').classList.contains('on')) closeReplay();
      else if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
      else close();
    } else if (k === 'Backspace') { e.preventDefault(); close(); }
    else if ((k === 'ArrowUp' || k === 'PageUp') && tv) { e.preventDefault(); zapBy(1); }
    else if ((k === 'ArrowDown' || k === 'PageDown') && tv) { e.preventDefault(); zapBy(-1); }
    else if (k === 'ArrowRight' && !tv) { e.preventDefault(); seek(10); }
    else if (k === 'ArrowLeft' && !tv) { e.preventDefault(); seek(-10); }
    else if (k === 'ArrowUp' && !tv) { e.preventDefault(); v.volume = Math.min(1, v.volume + .1); v.muted = false; saveVol(); }
    else if (k === 'ArrowDown' && !tv) { e.preventDefault(); v.volume = Math.max(0, v.volume - .1); saveVol(); }
    else if (k === ' ' || k === 'k') { if (tag === 'BUTTON') return; e.preventDefault(); togglePlay(); }
    else if (k === 'f' || k === 'F') toggleFs();
    else if (k === 'm' || k === 'M') $('#pMute').click();
    else if (/^\d$/.test(k) && tv) digit(k);
    else if (k === 'Tab') {
      const f = [...el.querySelectorAll('button,select,input')].filter(x => x.offsetParent);
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1]?.focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0]?.focus(); }
    }
  });

  return {
    open, close,
    isOpen: () => !el.hidden,
    onClose: cb => { onCloseCb = cb; },
  };
})();
