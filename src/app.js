/* Strato TV — interface : connexion, accueil, direct, guide, films, séries, ma liste, recherche */
(() => {
  const { $, $$, MIN, esc, hm, hue, norm, toast, debounce, dur, day, cssUrl } = U;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let accFromFile = false;
  let D = null, view = 'home', lastView = 'home', cleanups = [], modalRefresh = null, SM = null;
  const st = { live: { cat: 'all' }, films: { cat: 'all', sort: 'added' }, series: { cat: 'all', sort: 'added' }, guide: { cat: 'fav', shown: 40 } };
  const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

  /* =====================================================================
     Fond animé (héros et page de connexion) — repris de la maquette
     ===================================================================== */
  const noise = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 160;
    const x = c.getContext('2d'), im = x.createImageData(160, 160);
    for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    x.putImageData(im, 0, 0); return c;
  })();
  function fit(cv, max) {
    const d = Math.min(devicePixelRatio || 1, max), w = Math.round(cv.clientWidth * d), h = Math.round(cv.clientHeight * d);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return [w, h];
  }
  function ambient(ctx, w, h, H, t) {
    const S = Math.min(w, h);
    ctx.fillStyle = `hsl(${H},40%,7%)`; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 3; i++) {
      const x = w * (.5 + .38 * Math.sin(t * .00013 * (i + 1) + i * 2)), y = h * (.5 + .32 * Math.cos(t * .00017 * (i + 1) + i)), r = Math.max(w, h) * (.42 + .12 * i);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `hsla(${H + i * 38},85%,55%,.5)`); g.addColorStop(1, `hsla(${H + i * 38},85%,55%,0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    for (let i = 0; i < 2; i++) {
      ctx.save(); ctx.globalAlpha = .12; ctx.fillStyle = `hsl(${H + 20},80%,75%)`;
      ctx.translate(w * (.45 + i * .3) + Math.sin(t * .0002 + i) * w * .05, 0); ctx.transform(1, 0, -.35, 1, 0, 0);
      ctx.fillRect(0, 0, w * .07, h); ctx.restore();
    }
    const v = ctx.createRadialGradient(w / 2, h / 2, S * .3, w / 2, h / 2, Math.max(w, h) * .75);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.6)'); ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
    ctx.save(); ctx.globalAlpha = .06; ctx.fillStyle = ctx.createPattern(noise, 'repeat');
    ctx.translate(Math.random() * 160, Math.random() * 160); ctx.fillRect(-160, -160, w + 320, h + 320); ctx.restore();
  }
  let heroHue = 225, frameN = 0;
  function loop(ts) {
    requestAnimationFrame(loop);
    if (Player.isOpen() || document.hidden || !$('#intro').hidden || (frameN++ & 1)) return; // ~30 i/s, en pause pendant l'intro
    const t = reduce ? 0 : ts;
    const lc = $('#loginCv');
    if (lc && !$('#login').hidden) { const [w, h] = fit(lc, 1); ambient(lc.getContext('2d'), w, h, 225, t); return; }
    const hc = $('#heroCv');
    if (hc) {
      const r = hc.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) { const [w, h] = fit(hc, 1); ambient(hc.getContext('2d'), w, h, heroHue, t); }
    }
  }

  /* =====================================================================
     Connexion
     ===================================================================== */
  function showLogin(msg) {
    $('#app').hidden = true; $('#loading').hidden = true;
    const L = $('#login'); L.hidden = false;
    const last = Store.get('lastLogin', {});
    let tab = last.type === 'm3u' ? 'm3u' : 'xtream';
    L.innerHTML = `<canvas id="loginCv" aria-hidden="true"></canvas>
    <form class="login-card" id="loginForm" autocomplete="off" novalidate>
      <div class="brand">${ICON.logo}strato<small>TV</small></div>
      <div><h1>Connexion</h1><p class="sub">Entrez les accès fournis par votre fournisseur IPTV.</p></div>
      <div class="tabs" role="tablist">
        <button type="button" role="tab" data-tab="xtream">Xtream Codes</button>
        <button type="button" role="tab" data-tab="m3u">Lien M3U</button>
      </div>
      <div class="fields" data-pane="xtream">
        <label class="field">Adresse du serveur<input id="fServer" placeholder="http://serveur.com:8080" value="${esc(last.server || '')}" spellcheck="false"></label>
        <label class="field">Nom d’utilisateur<input id="fUser" value="${esc(last.user || '')}" spellcheck="false"></label>
        <label class="field">Mot de passe<span class="pw"><input id="fPass" type="password"><button type="button" id="pwToggle">Afficher</button></span></label>
      </div>
      <div class="fields" data-pane="m3u">
        <label class="field">Lien de la liste M3U<input id="fUrl" placeholder="http://serveur.com/get.php?username=…&password=…&type=m3u_plus" value="${esc(last.url || '')}" spellcheck="false">
        <small>Un lien « get.php » est automatiquement converti en compte Xtream (guide TV, replay, fiches films).</small></label>
      </div>
      <p class="err" id="loginErr" role="alert">${esc(msg || '')}</p>
      <button class="btn primary wide" id="loginBtn" type="submit">Se connecter</button>
      <p class="fine">Vos identifiants restent enregistrés uniquement sur cet ordinateur.</p>
    </form>`;
    const setTab = t => {
      tab = t;
      $$('[data-tab]', L).forEach(b => { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', b.dataset.tab === t); });
      $$('[data-pane]', L).forEach(p => { p.hidden = p.dataset.pane !== t; });
    };
    setTab(tab);
    $$('[data-tab]', L).forEach(b => b.onclick = () => setTab(b.dataset.tab));
    $('#pwToggle').onclick = () => { const i = $('#fPass'); i.type = i.type === 'password' ? 'text' : 'password'; $('#pwToggle').textContent = i.type === 'password' ? 'Afficher' : 'Masquer'; };
    (tab === 'xtream' ? (last.server ? (last.user ? $('#fPass') : $('#fUser')) : $('#fServer')) : $('#fUrl')).focus();
    $('#loginForm').onsubmit = async e => {
      e.preventDefault();
      const err = $('#loginErr'), btn = $('#loginBtn');
      err.textContent = ''; btn.disabled = true; btn.textContent = 'Connexion…';
      let acc;
      if (tab === 'xtream') {
        const srv = $('#fServer').value.trim();
        acc = API.parseGetUrl(srv) || { type: 'xtream', server: API.normServer(srv), user: $('#fUser').value.trim(), pass: $('#fPass').value };
      } else {
        const url = $('#fUrl').value.trim();
        acc = API.parseGetUrl(url) || { type: 'm3u', url: /^https?:\/\//i.test(url) || !url ? url : 'http://' + url };
      }
      try {
        await API.login(acc);
        Store.set('account', acc);
        Store.set('lastLogin', { type: acc.type, server: acc.server, user: acc.user, url: acc.url });
        L.hidden = true; L.innerHTML = '';
        await loadData(true);
      } catch (x) {
        err.textContent = x.message || String(x);
        btn.disabled = false; btn.textContent = 'Se connecter';
      }
    };
  }

  /* =====================================================================
     Chargement du catalogue
     ===================================================================== */
  const LOAD_LABELS = { info: 'Compte vérifié', liveCats: 'Catégories TV', live: 'Chaînes en direct', vodCats: 'Catégories films', vod: 'Films', seriesCats: 'Catégories séries', series: 'Séries', parse: 'Lecture de la liste…' };
  async function loadData(force) {
    const L = $('#loading');
    L.hidden = false; $('#app').hidden = true;
    $('#loadErr').innerHTML = ''; $('#loadBar').style.width = '4%';
    $('#loadTxt').textContent = force ? 'Téléchargement des listes… (peut prendre quelques secondes)' : 'Chargement…';
    try {
      D = await API.load({ force, progress: (f, k) => { $('#loadBar').style.width = Math.round(f * 100) + '%'; $('#loadTxt').textContent = (LOAD_LABELS[k] || 'Chargement') + '…'; } });
    } catch (x) {
      $('#loadBar').style.width = '0';
      $('#loadTxt').textContent = x.message || String(x);
      $('#loadErr').innerHTML = `<div class="cta"><button class="btn primary" id="lRetry">${ICON.restart}Réessayer</button>${accFromFile ? '' : '<button class="btn ghost" id="lAcc">Changer de compte</button>'}</div>
        ${accFromFile ? '<p class="fine">Le compte est défini dans le fichier « Compte.txt » du dossier de l’application. Vérifiez-le si l’erreur persiste.</p>' : ''}`;
      $('#lRetry').onclick = () => loadData(force);
      if (!accFromFile) $('#lAcc').onclick = () => logout();
      return;
    }
    Lib.load();
    L.hidden = true; $('#app').hidden = false;
    renderFooter(); updateFavCount();
    go(view === 'search' ? lastView : view);
    const exp = +D.info?.user_info?.exp_date;
    if (exp && exp * 1000 - Date.now() < 7 * 864e5 && exp * 1000 > Date.now()) toast(`Votre abonnement expire le ${new Date(exp * 1000).toLocaleDateString('fr-FR')}`);
  }

  function logout() {
    Player.close(); closeModal();
    Store.del('account'); API.logout(); D = null;
    view = 'home';
    showLogin();
  }

  /* =====================================================================
     Navigation
     ===================================================================== */
  const epgIO = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    epgIO.unobserve(e.target);
    e.target.dataset.grow ? fillGuideRow(e.target) : fillCard(e.target);
  }), { rootMargin: '300px' });

  function go(v, keepScroll) {
    if (!D) return;
    if (v !== 'search') { lastView = v; if ($('#q').value) $('#q').value = ''; }
    cleanups.forEach(f => f()); cleanups = [];
    epgIO.disconnect();
    view = v;
    $$('nav.main [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    const R = { home: renderHome, live: renderLive, guide: renderGuide, films: () => renderVod('films'), series: () => renderVod('series'), fav: renderFav, search: renderSearch }[v] || renderHome;
    const y = scrollY;
    $('#view').innerHTML = '';
    R();
    if (keepScroll) scrollTo(0, y); else if (v !== 'search') scrollTo({ top: 0, behavior: 'instant' });
  }

  // Affiche une longue liste par paquets, au fil du défilement
  function paged(container, items, tpl, step = 60, after) {
    let n = 0;
    const s = document.createElement('div'); s.className = 'sentinel';
    container.after(s);
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '1200px' });
    function more() {
      if (n >= items.length) return;
      const chunk = items.slice(n, n + step); n += chunk.length;
      container.insertAdjacentHTML('beforeend', chunk.map(tpl).join(''));
      after?.(container);
      if (n >= items.length) { io.disconnect(); s.remove(); }
      else requestAnimationFrame(() => { if (s.isConnected && s.getBoundingClientRect().top < innerHeight + 1200) more(); });
    }
    more(); io.observe(s);
    cleanups.push(() => io.disconnect());
  }

  const liveList = cat => cat === 'fav' ? Lib.fav.live.map(id => D.liveById.get(id)).filter(Boolean)
    : cat === 'all' ? D.live
    : cat === 'recent' ? Lib.recent.map(id => D.liveById.get(id)).filter(Boolean)
    : D.liveByCat.get(cat) || [];
  const catName = (cats, id) => cats.find(c => c.id === id)?.name || '';

  /* =====================================================================
     Gabarits
     ===================================================================== */
  function chCard(c) {
    const fav = Lib.isFav('live', c.id), epg = API.isXtream() && !c.url;
    return `<div class="ch-card" role="button" tabindex="0" data-play="${esc(c.id)}"${epg ? ` data-epg="${esc(c.id)}"` : ''} style="--h:${hue(c.name)}">
      <span class="thumb${c.logo ? '' : ' nologo'}">${c.logo ? `<img class="lg" src="${esc(c.logo)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('nologo');this.remove()">` : ''}<span class="logo">${esc(c.name)}</span>
        ${c.archive ? '<span class="badge">REPLAY</span>' : ''}
        <button class="star${fav ? ' on' : ''}" data-fav="live:${esc(c.id)}" aria-label="${fav ? 'Retirer des' : 'Ajouter aux'} favoris">${ICON.star}</button></span>
      <span class="ch-body">
        <span class="ch-row"><span class="num mono">${c.num || ''}</span><span class="nm">${esc(c.name)}</span></span>
        <span class="ch-title${epg ? '' : ' dim'}">${epg ? '&nbsp;' : esc(catName(D.liveCats, c.cat) || 'En direct')}</span>
        <span class="prog"><span class="ps"></span><span class="bar"><i></i></span><span class="pe"></span></span>
        <span class="ch-next"></span>
      </span></div>`;
  }
  async function fillCard(el) {
    const ch = D.liveById.get(el.dataset.epg);
    if (!ch) return;
    const l = await API.shortEpg(ch);
    if (!el.isConnected) return;
    const now = Date.now(), i = l.findIndex(x => x.s <= now && now < x.e), p = l[i], nx = i > -1 ? l[i + 1] : l.find(x => x.s > now);
    const t = $('.ch-title', el);
    if (!p) { t.textContent = nx ? `À ${hm(nx.s)} : ${nx.title}` : 'Pas d’information de programme'; t.classList.add('dim'); return; }
    t.textContent = p.title; t.title = p.title;
    el.classList.add('has-epg');
    $('.ps', el).textContent = hm(p.s); $('.pe', el).textContent = hm(p.e);
    $('.bar i', el).style.width = Math.min(100, (now - p.s) / (p.e - p.s) * 100) + '%';
    const left = Math.max(1, Math.round((p.e - now) / MIN));
    $('.ch-next', el).innerHTML = `encore ${left} min${nx ? ` · ensuite <b>${esc(nx.title)}</b>` : ''}`;
  }
  const observeCards = root => $$('[data-epg]:not([data-eo])', root).forEach(e => { e.dataset.eo = 1; epgIO.observe(e); });

  function poster(x, kind) {
    const h = hue(x.name), fav = Lib.isFav(kind, x.id);
    const pr = kind === 'vod' ? Lib.getProg('vod:' + x.id) : null;
    const isNew = x.added && Date.now() - x.added * 1000 < 10 * 864e5;
    const attr = kind === 'vod' ? 'data-vod' : 'data-series';
    return `<div class="poster" role="button" tabindex="0" ${attr}="${esc(x.id)}" title="${esc(x.name)}">
      <div class="poster-art" style="background:linear-gradient(170deg,hsl(${h},50%,20%),hsl(${h + 20},55%,6%))">
        <span class="shape" style="left:-20%;top:8%;width:110%;aspect-ratio:1;opacity:.5;background:radial-gradient(circle at 40% 40%,hsl(${(h + 150) % 360},90%,62%),hsl(${(h + 150) % 360},80%,40%) 55%,transparent 70%)"></span>
        <span class="t">${esc(x.name)}</span>
        ${x.poster ? `<img src="${esc(x.poster)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <span class="tag">${isNew ? '<span class="badge new">NOUVEAU</span>' : ''}${x.rating ? `<span class="badge">★ ${x.rating.toFixed(1).replace('.', ',')}</span>` : ''}</span>
        <button class="add${fav ? ' saved' : ''}" data-fav="${kind}:${esc(x.id)}" data-icon aria-label="${fav ? 'Retirer de' : 'Ajouter à'} Ma liste">${fav ? ICON.check : ICON.plus}</button>
        ${pr ? `<span class="pp"><i style="width:${Math.min(100, pr.pos / pr.dur * 100)}%"></i></span>` : ''}
      </div>
      <div class="poster-info"><b>${esc(x.name)}</b><span class="mono">${esc(x.year || '')}${kind === 'series' ? (x.year ? ' · ' : '') + 'Série' : ''}</span></div>
    </div>`;
  }

  function resumeCard(o) {
    const img = o.img || o.poster;
    const left = o.done ? 'Épisode suivant' : `reste ${Math.max(1, Math.round((o.dur - o.pos) / 60))} min`;
    const sub = o.key.startsWith('ser:') ? `S${o.season} · É${o.num}${o.title ? ' · ' + o.title : ''}` : 'Film';
    return `<div class="rs-card" role="button" tabindex="0" data-resume="${esc(o.key)}">
      <div class="rs-art" style="${img ? `background-image:${cssUrl(img)}` : `background:hsl(${hue(o.name)},40%,18%)`}">
        <span class="pl">${ICON.play}</span><span class="left mono">${left}</span>
        <span class="pp"><i style="width:${o.done ? 100 : Math.min(100, o.pos / o.dur * 100)}%"></i></span>
      </div>
      <b>${esc(o.name)}</b><span class="dim">${esc(sub)}</span></div>`;
  }

  function sidebar(cats, curId) {
    return `<aside class="cats">
      <label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" style="color:var(--mute);flex:none"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input data-catfilter placeholder="Filtrer les catégories" spellcheck="false"></label>
      <div class="cat-list">${cats.map((c, i) => `${i === 2 ? '<hr>' : ''}<button data-cat="${esc(c.id)}" class="${c.id === curId ? 'on' : ''}" title="${esc(c.name)}"><span>${esc(c.name)}</span><span class="mono">${c.n}</span></button>`).join('')}</div>
    </aside>`;
  }

  const emptyBox = msg => `<div class="empty">${msg}</div>`;

  /* =====================================================================
     Accueil
     ===================================================================== */
  let hi = 0, heroFeats = [];
  function featured() {
    const out = [];
    for (const id of [...Lib.recent, ...Lib.fav.live]) {
      const c = D.liveById.get(id);
      if (c && !out.includes(c)) out.push(c);
      if (out.length >= 5) break;
    }
    if (!out.length) out.push(...D.live.filter(c => c.logo).slice(0, 4));
    if (!out.length) out.push(...D.live.slice(0, 4));
    return out;
  }

  function renderHome() {
    heroFeats = featured();
    if (hi >= heroFeats.length) hi = 0;
    const cont = (() => { const seen = new Set(); return Lib.continueList().filter(o => { const k = o.key.startsWith('ser:') ? o.key : o.key; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 16); })();
    const rec = liveList('recent').slice(0, 16);
    const favs = liveList('fav').slice(0, 16);
    const firstRun = !rec.length && !favs.length && !cont.length;
    let html = '';
    if (heroFeats.length) html += `<section class="hero" id="hero" aria-label="À la une">
      <canvas id="heroCv" aria-hidden="true"></canvas><div class="hero-logo" id="hLogo"></div><div class="hero-shade"></div>
      <div class="hero-in">
        <div class="meta"><span class="tally">EN DIRECT</span><span class="mono" id="hChan"></span><span class="badge" id="hBadge" hidden>REPLAY</span></div>
        <h1 id="hTitle">&nbsp;</h1><p id="hDesc"></p>
        <div class="prog" id="hProg" hidden><span id="hStart"></span><div class="bar"><i id="hBar"></i></div><span id="hEnd"></span></div>
        <div class="cta"><button class="btn primary" id="hWatch">${ICON.play}Regarder en direct</button>
          <button class="btn icon ghost" id="hFav" data-icon aria-label="Favori">${ICON.plus}</button></div>
        <div class="dots" id="hDots" role="tablist">${heroFeats.length > 1 ? heroFeats.map((c, i) => `<button role="tab" data-hi="${i}" aria-label="${esc(c.name)}"></button>`).join('') : ''}</div>
      </div>
      <aside class="next-up" aria-label="Ensuite"><h4 id="hNextHead">Ensuite</h4><ol id="hNext"><li class="dim">—</li></ol></aside>
    </section>`;
    if (firstRun) html += `<section><div class="sec-head"><div><h2>Bienvenue 👋</h2><p class="sub">${D.live.length.toLocaleString('fr-FR')} chaînes, ${D.vod.length.toLocaleString('fr-FR')} films et ${D.series.length.toLocaleString('fr-FR')} séries sont disponibles. Ajoutez vos chaînes en favori (★) pour les retrouver ici.</p></div></div>
      <div class="cta"><button class="btn primary" data-goto="live">Parcourir les chaînes</button>${D.vod.length ? '<button class="btn ghost" data-goto="films">Voir les films</button>' : ''}</div></section>`;
    if (cont.length) html += row('Reprendre la lecture', '', `<div class="row wide">${cont.map(resumeCard).join('')}</div>`);
    if (favs.length) html += row('Mes chaînes favorites', 'live:fav', `<div class="row wide" data-ctx="fav">${favs.map(chCard).join('')}</div>`);
    if (rec.length) html += row('Regardées récemment', '', `<div class="row wide" data-ctx="recent">${rec.map(chCard).join('')}</div>`);
    if (D.vodNew.length) html += row('Films ajoutés récemment', 'films', `<div class="row">${D.vodNew.map(x => poster(x, 'vod')).join('')}</div>`);
    if (D.seriesNew.length) html += row('Séries ajoutées récemment', 'series', `<div class="row">${D.seriesNew.map(x => poster(x, 'series')).join('')}</div>`);
    $('#view').innerHTML = html;
    observeCards($('#view'));
    if (heroFeats.length) {
      updateHero();
      if (!reduce && heroFeats.length > 1) {
        const t = setInterval(() => { if (!Player.isOpen() && $('#modal').hidden && !$('#hero:hover')) { hi = (hi + 1) % heroFeats.length; updateHero(); } }, 10000);
        cleanups.push(() => clearInterval(t));
      }
    }
  }
  const row = (title, goto, body) => `<section><div class="sec-head"><div><h2>${title}</h2></div>${goto ? `<button class="link" data-goto="${goto}">Tout voir →</button>` : ''}</div>${body}</section>`;

  function updateHero() {
    const c = heroFeats[hi];
    if (!c || !$('#hero')) return;
    heroHue = hue(c.name);
    $('#hChan').textContent = `${c.num ? c.num + ' · ' : ''}${c.name}`;
    $('#hBadge').hidden = !c.archive;
    $('#hLogo').innerHTML = c.logo ? `<img src="${esc(c.logo)}" alt="" onerror="this.remove()">` : '';
    $('#hTitle').textContent = c.name;
    $('#hDesc').textContent = catName(D.liveCats, c.cat);
    $('#hProg').hidden = true;
    $('#hNextHead').textContent = 'Ensuite sur ' + c.name;
    $('#hNext').innerHTML = `<li class="dim">${API.isXtream() && !c.url ? 'Chargement…' : 'Guide non disponible'}</li>`;
    $('#hWatch').dataset.play = c.id;
    const fb = $('#hFav'), on = Lib.isFav('live', c.id);
    fb.dataset.fav = 'live:' + c.id; fb.classList.toggle('saved', on); fb.innerHTML = on ? ICON.check : ICON.plus;
    fb.setAttribute('aria-label', on ? 'Retirer des favoris' : 'Ajouter aux favoris');
    $$('#hDots button').forEach((b, j) => { b.classList.toggle('on', j === hi); b.setAttribute('aria-selected', j === hi); });
    API.shortEpg(c).then(l => {
      if (heroFeats[hi] !== c || !$('#hero')) return;
      const now = Date.now(), i = l.findIndex(p => p.s <= now && now < p.e), p = l[i];
      if (p) {
        const parts = p.title.split(/ [·:|-] /);
        $('#hTitle').innerHTML = esc(parts[0]) + (parts[1] ? `<br><em>${esc(parts.slice(1).join(' · '))}</em>` : '');
        $('#hDesc').textContent = p.desc ? (p.desc.length > 260 ? p.desc.slice(0, 257) + '…' : p.desc) : catName(D.liveCats, c.cat);
        $('#hStart').textContent = hm(p.s); $('#hEnd').textContent = hm(p.e);
        $('#hBar').style.width = Math.min(100, (now - p.s) / (p.e - p.s) * 100) + '%';
        $('#hProg').hidden = false;
      }
      const nx = l.slice(i + 1, i + 4);
      $('#hNext').innerHTML = nx.length ? nx.map(x => `<li><span class="mono">${hm(x.s)}</span><span>${esc(x.title)}</span></li>`).join('') : '<li class="dim">Pas d’information</li>';
    });
  }

  /* =====================================================================
     En direct
     ===================================================================== */
  function renderLive() {
    const cats = [{ id: 'fav', name: '★ Favoris', n: Lib.fav.live.length }, { id: 'all', name: 'Toutes les chaînes', n: D.live.length }, ...D.liveCats];
    if (!cats.some(c => c.id === st.live.cat)) st.live.cat = 'all';
    const cur = cats.find(c => c.id === st.live.cat), list = liveList(cur.id);
    $('#view').innerHTML = `<div class="browse">${sidebar(cats, cur.id)}
      <section><div class="sec-head"><div><h2><span class="tally">LIVE</span>${esc(cur.name)}</h2><p class="sub">${list.length.toLocaleString('fr-FR')} chaîne${list.length > 1 ? 's' : ''} · cliquez pour regarder, ★ pour ajouter aux favoris</p></div></div>
      <div class="grid" id="lg" data-ctx="${esc(cur.id)}">${list.length ? '' : emptyBox(cur.id === 'fav' ? 'Aucun favori pour l’instant. Survolez une chaîne et touchez ★.' : 'Aucune chaîne dans cette catégorie.')}</div></section></div>`;
    if (list.length) paged($('#lg'), list, chCard, 60, observeCards);
  }

  /* =====================================================================
     Guide TV
     ===================================================================== */
  const PX = 4;
  let G = null;
  function renderGuide() {
    if (!API.isXtream()) { $('#view').innerHTML = `<section><div class="sec-head"><div><h2>Guide TV</h2></div></div>${emptyBox('Le guide des programmes est disponible avec une connexion Xtream Codes (serveur + identifiant + mot de passe).')}</section>`; return; }
    if (st.guide.cat === 'fav' && !Lib.fav.live.length) st.guide.cat = D.liveCats[0]?.id || 'all';
    const list = liveList(st.guide.cat);
    const now = Date.now(), ws = Math.floor(now / (30 * MIN)) * 30 * MIN - 30 * MIN, we = ws + 8 * 60 * MIN, W = (we - ws) / MIN * PX;
    G = { ws, we, W, progs: new Map() };
    let times = '';
    for (let t = ws; t < we; t += 30 * MIN) times += `<span style="left:${(t - ws) / MIN * PX}px">${hm(t)}</span>`;
    const opts = [['fav', '★ Favoris'], ['all', 'Toutes les chaînes'], ...D.liveCats.map(c => [c.id, `${c.name} (${c.n})`])];
    $('#view').innerHTML = `<section>
      <div class="sec-head"><div><h2>Guide TV</h2><p class="sub">${esc(day(now))}, de <span class="mono">${hm(ws)}</span> à <span class="mono">${hm(we)}</span>. Touchez un programme pour le regarder.</p></div>
        <select class="sel" data-guidecat aria-label="Catégorie">${opts.map(([id, n]) => `<option value="${esc(id)}"${id === st.guide.cat ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="epg" id="epg"><div class="epg-inner">
        <div class="epg-head"><div class="epg-corner">Chaîne</div><div class="epg-times" style="width:${W}px">${times}</div></div>
        <div id="epgRows" data-ctx="${esc(st.guide.cat)}"></div>
        <div class="now-line" style="left:calc(var(--chw) + ${(now - ws) / MIN * PX}px)"><span>${hm(now)}</span></div>
      </div></div>
      ${list.length ? '' : emptyBox('Aucune chaîne dans cette catégorie.')}
    </section>`;
    const rows = $('#epgRows');
    const shown = list.slice(0, 300);
    rows.innerHTML = shown.map(c => `<div class="epg-row" data-grow="${esc(c.id)}">
        <button class="epg-ch" data-play="${esc(c.id)}" style="--h:${hue(c.name)}"><span class="sw">${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span><span><span class="mono">${c.num || ''}</span><b>${esc(c.name)}</b></span></button>
        <div class="epg-track" style="width:${W}px"><span class="epg-load">…</span></div></div>`).join('');
    if (list.length > shown.length) rows.insertAdjacentHTML('afterend', `<p class="sub" style="padding:12px 16px">Affichage des 300 premières chaînes de cette catégorie.</p>`);
    $$('[data-grow]', rows).forEach(r => epgIO.observe(r));
    const epg = $('#epg');
    epg.scrollLeft = Math.max(0, (now - ws) / MIN * PX - 120);
  }
  async function fillGuideRow(r) {
    const ch = D.liveById.get(r.dataset.grow), g = G;
    if (!ch || !g) return;
    const l = await API.shortEpg(ch);
    if (!r.isConnected || G !== g) return;
    const now = Date.now(), tr = $('.epg-track', r);
    const vis = l.filter(p => p.e > g.ws && p.s < g.we);
    g.progs.set(ch.id, vis);
    tr.innerHTML = vis.length ? vis.map((p, i) => {
      const a = Math.max(p.s, g.ws), b = Math.min(p.e, g.we), live = p.s <= now && now < p.e;
      return `<button class="epg-p${live ? ' live' : ''}${p.e <= now ? ' past' : ''}" data-gp="${esc(ch.id)}|${i}" style="left:${(a - g.ws) / MIN * PX + 3}px;width:${Math.max(8, (b - a) / MIN * PX - 6)}px;--pct:${live ? Math.min(100, (now - p.s) / (p.e - p.s) * 100) : 0}%" title="${esc(p.title)}"><b>${esc(p.title)}</b><span>${hm(p.s)} – ${hm(p.e)}</span></button>`;
    }).join('') : '<span class="epg-load">Pas de programme disponible</span>';
  }
  function programModal(ch, p) {
    const now = Date.now(), live = p.s <= now && now < p.e, past = p.e <= now;
    const canReplay = past && ch.archive;
    openModal(`<button class="pbtn m-close" data-close aria-label="Fermer">${ICON.x}</button>
      <div class="m-body" style="padding-top:32px">
        <div class="meta">${live ? '<span class="tally">EN DIRECT</span>' : ''}<span class="mono">${ch.num ? ch.num + ' · ' : ''}${esc(ch.name)}</span></div>
        <h2 style="font-family:var(--f-display);font-size:1.9rem;letter-spacing:-.03em;margin:0;line-height:1.05">${esc(p.title)}</h2>
        <p class="mono dim" style="margin:0">${esc(day(p.s))} · ${hm(p.s)} – ${hm(p.e)} · ${Math.round((p.e - p.s) / MIN)} min</p>
        ${p.desc ? `<p class="plot" style="margin:0;color:#C3CCE2">${esc(p.desc)}</p>` : ''}
        <div class="cta">${live ? `<button class="btn primary" data-play="${esc(ch.id)}">${ICON.play}Regarder en direct</button>` : ''}
          ${canReplay ? `<button class="btn primary" data-replay="${esc(ch.id)}">${ICON.restart}Revoir en replay</button>` : ''}
          ${!live && !past ? `<button class="btn ghost" data-play="${esc(ch.id)}">${ICON.play}Regarder la chaîne</button>` : ''}</div>
      </div>`, 'small');
    SM = { replay: { ch, p } };
  }

  /* =====================================================================
     Films & séries
     ===================================================================== */
  function renderVod(kind) {
    const isF = kind === 'films', S = st[kind], fk = isF ? 'vod' : 'series';
    const all = isF ? D.vod : D.series, byCat = isF ? D.vodByCat : D.seriesByCat, byId = isF ? D.vodById : D.seriesById;
    if (!all.length) {
      $('#view').innerHTML = `<section><div class="sec-head"><div><h2>${isF ? 'Films' : 'Séries'}</h2></div></div>${emptyBox(isF ? 'Aucun film dans votre abonnement.' : (API.isXtream() ? 'Aucune série dans votre abonnement.' : 'Les séries sont disponibles avec une connexion Xtream Codes.'))}</section>`;
      return;
    }
    const cats = [{ id: 'fav', name: '★ Ma liste', n: Lib.fav[fk].length }, { id: 'all', name: isF ? 'Tous les films' : 'Toutes les séries', n: all.length }, ...(isF ? D.vodCats : D.seriesCats)];
    if (!cats.some(c => c.id === S.cat)) S.cat = 'all';
    const cur = cats.find(c => c.id === S.cat);
    let list = S.cat === 'fav' ? Lib.fav[fk].map(id => byId.get(id)).filter(Boolean) : S.cat === 'all' ? all : (byCat.get(S.cat) || []);
    if (S.sort === 'added') list = [...list].sort((a, b) => b.added - a.added);
    else if (S.sort === 'name') list = [...list].sort((a, b) => collator.compare(a.name, b.name));
    else if (S.sort === 'rating') list = [...list].sort((a, b) => b.rating - a.rating);
    else if (S.sort === 'year') list = [...list].sort((a, b) => (+b.year || 0) - (+a.year || 0));
    $('#view').innerHTML = `<div class="browse">${sidebar(cats, cur.id)}
      <section><div class="sec-head"><div><h2>${esc(cur.name)}</h2><p class="sub">${list.length.toLocaleString('fr-FR')} ${isF ? 'film' : 'série'}${list.length > 1 ? 's' : ''}</p></div>
        <select class="sel" data-sort aria-label="Trier">${[['added', 'Ajout récent'], ['name', 'A → Z'], ['rating', 'Mieux notés'], ['year', 'Année'], ['default', 'Ordre du fournisseur']].map(([v, n]) => `<option value="${v}"${S.sort === v ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="pgrid" id="pg">${list.length ? '' : emptyBox(S.cat === 'fav' ? 'Rien pour l’instant. Touchez + sur une affiche pour l’ajouter ici.' : 'Catégorie vide.')}</div></section></div>`;
    if (list.length) paged($('#pg'), list, x => poster(x, fk), 60);
  }

  async function openFilm(id) {
    const f = D.vodById.get(id);
    if (!f) return;
    let info = null;
    const draw = () => { $('#modalCard').innerHTML = filmHtml(f, info); };
    openModal(filmHtml(f, null));
    SM = { film: f }; modalRefresh = draw;
    try { info = await API.vodInfo(f); } catch { info = {}; }
    if (SM?.film === f && !$('#modal').hidden) { SM.info = info; draw(); }
  }
  function filmHtml(f, i) {
    i = i || {};
    const pr = Lib.getProg('vod:' + f.id), fav = Lib.isFav('vod', f.id);
    const bg = i.backdrop || i.poster || f.poster, pst = i.poster || f.poster;
    const rating = i.rating || f.rating;
    const facts = [['Genre', i.genre], ['Durée', i.duration], ['Réalisation', i.director], ['Avec', i.cast]].filter(x => x[1]);
    return `<button class="pbtn m-close" data-close aria-label="Fermer">${ICON.x}</button>
      <div class="m-hero" style="--h:${hue(f.name)};${bg ? `background-image:${cssUrl(bg)}` : ''}">
        ${pst ? `<img class="m-poster" src="${esc(pst)}" alt="" onerror="this.remove()">` : ''}
        <div class="m-head">
          <div class="meta">${i.year || f.year ? `<span class="mono">${esc(i.year || f.year)}</span>` : ''}${rating ? `<span class="badge">★ ${rating.toFixed(1).replace('.', ',')}</span>` : ''}<span class="badge">${esc((i.ext || f.ext || '').toUpperCase() || 'VOD')}</span></div>
          <h2>${esc(f.name)}</h2>
          <div class="cta">
            <button class="btn primary" data-playvod="${esc(f.id)}" data-at="${pr ? pr.pos : 0}">${ICON.play}${pr ? 'Reprendre à ' + dur(pr.pos) : 'Lecture'}</button>
            ${pr ? `<button class="btn ghost" data-playvod="${esc(f.id)}" data-at="0">${ICON.restart}Depuis le début</button>` : ''}
            <button class="btn ghost${fav ? ' saved' : ''}" data-fav="vod:${esc(f.id)}" data-label>${fav ? '✓ Dans ma liste' : '+ Ma liste'}</button>
            ${i.trailer ? `<button class="btn ghost" data-yt="${esc(i.trailer)}">Bande-annonce</button>` : ''}
          </div>
          ${pr ? `<div class="prog mprog"><span>${dur(pr.pos)}</span><span class="bar"><i style="width:${pr.pos / pr.dur * 100}%"></i></span><span>${dur(pr.dur)}</span></div>` : ''}
        </div>
      </div>
      <div class="m-body">
        ${i.plot ? `<p class="plot">${esc(i.plot)}</p>` : (Object.keys(i).length || !API.isXtream() ? '' : '<div class="spin sm"></div>')}
        ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
      </div>`;
  }

  async function openSeries(id) {
    const s = D.seriesById.get(id);
    if (!s) return;
    SM = { series: s, info: null, season: null };
    const draw = () => { if (SM?.series === s) $('#modalCard').innerHTML = seriesHtml(SM); };
    openModal(seriesHtml(SM));
    modalRefresh = draw;
    try {
      const info = await API.seriesInfo(s);
      if (SM?.series !== s) return;
      const last = Lib.getProg('ser:' + s.id);
      SM.info = info;
      SM.season = last && info.seasons.some(x => x.num === String(last.season)) ? String(last.season) : info.seasons[0]?.num;
    } catch (x) { if (SM?.series === s) SM.info = { error: x.message, seasons: [] }; }
    if (!$('#modal').hidden) draw();
  }
  function seriesHtml(M) {
    const s = M.series, i = M.info || {}, fav = Lib.isFav('series', s.id);
    const bg = i.backdrop || i.poster || s.poster, pst = i.poster || s.poster;
    const last = Lib.getProg('ser:' + s.id);
    const season = (i.seasons || []).find(x => x.num === M.season);
    const facts = [['Genre', i.genre || s.genre], ['Réalisation', i.director], ['Avec', i.cast]].filter(x => x[1]);
    let resumeLabel = '';
    if (i.seasons?.length) {
      const flat = i.seasons.flatMap(x => x.eps);
      if (last) {
        const k = flat.findIndex(e => e.id === last.epId);
        const nx = last.done ? flat[k + 1] : flat[k];
        if (nx) resumeLabel = `${last.done ? 'Lecture' : 'Reprendre'} S${nx.season} É${nx.num}`;
      }
      if (!resumeLabel) resumeLabel = `Lecture S${flat[0].season} É${flat[0].num}`;
    }
    return `<button class="pbtn m-close" data-close aria-label="Fermer">${ICON.x}</button>
      <div class="m-hero" style="--h:${hue(s.name)};${bg ? `background-image:${cssUrl(bg)}` : ''}">
        ${pst ? `<img class="m-poster" src="${esc(pst)}" alt="" onerror="this.remove()">` : ''}
        <div class="m-head">
          <div class="meta">${i.year || s.year ? `<span class="mono">${esc(i.year || s.year)}</span>` : ''}${(i.rating || s.rating) ? `<span class="badge">★ ${(i.rating || s.rating).toFixed(1).replace('.', ',')}</span>` : ''}${i.seasons ? `<span class="badge">${i.seasons.length} SAISON${i.seasons.length > 1 ? 'S' : ''}</span>` : ''}</div>
          <h2>${esc(s.name)}</h2>
          <div class="cta">
            ${resumeLabel ? `<button class="btn primary" data-sresume>${ICON.play}${resumeLabel}</button>` : ''}
            <button class="btn ghost${fav ? ' saved' : ''}" data-fav="series:${esc(s.id)}" data-label>${fav ? '✓ Dans ma liste' : '+ Ma liste'}</button>
            ${i.trailer ? `<button class="btn ghost" data-yt="${esc(i.trailer)}">Bande-annonce</button>` : ''}
          </div>
        </div>
      </div>
      <div class="m-body">
        ${i.plot || s.plot ? `<p class="plot">${esc(i.plot || s.plot)}</p>` : ''}
        ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
        ${!M.info ? '<div class="spin sm"></div>' : i.error ? `<p class="err">${esc(i.error)}</p>` : !i.seasons.length ? '<p class="dim">Aucun épisode disponible.</p>' : `
          <div class="seasons">${i.seasons.map(x => `<button class="chip${x.num === M.season ? ' on' : ''}" data-season="${esc(x.num)}">Saison ${esc(x.num)}</button>`).join('')}</div>
          <div class="eps">${(season?.eps || []).map(e => {
            const p = Lib.getProg('ep:' + e.id);
            return `<button class="ep" data-ep="${esc(e.id)}">
              <span class="eimg" style="${e.img ? `background-image:${cssUrl(e.img)}` : ''}">${e.img ? '' : ICON.play}${p ? `<span class="pp"><i style="width:${p.done ? 100 : Math.min(100, p.pos / p.dur * 100)}%"></i></span>` : ''}</span>
              <span class="einfo"><span class="mono">ÉPISODE ${e.num}${e.dur ? ' · ' + esc(e.dur) : ''}${p?.done ? ' · <span class="seen">✓ vu</span>' : ''}</span><b>${esc(e.title || 'Épisode ' + e.num)}</b>${e.plot ? `<p>${esc(e.plot)}</p>` : ''}</span>
            </button>`;
          }).join('')}</div>`}
      </div>`;
  }
  function playEpisodeById(epId, startAt) {
    const flat = SM.info.seasons.flatMap(x => x.eps), idx = flat.findIndex(e => e.id === epId);
    if (idx < 0) return;
    Player.open({ kind: 'episode', series: SM.series, eps: flat, idx, startAt });
  }

  async function resume(key) {
    const o = Lib.getProg(key);
    if (!o) return;
    if (key.startsWith('vod:')) {
      const f = D.vodById.get(o.id || key.slice(4));
      if (!f) { toast('Ce film n’est plus disponible.'); return; }
      Player.open({ kind: 'vod', item: f, url: API.vodUrl(f), startAt: o.pos });
      return;
    }
    const s = D.seriesById.get(o.id || key.slice(4));
    if (!s) { toast('Cette série n’est plus disponible.'); return; }
    toast('Chargement…');
    try {
      const info = await API.seriesInfo(s);
      const flat = info.seasons.flatMap(x => x.eps);
      let idx = flat.findIndex(e => e.id === o.epId);
      if (idx < 0) { openSeries(s.id); return; }
      if (o.done) { if (idx + 1 >= flat.length) { openSeries(s.id); return; } idx++; }
      Player.open({ kind: 'episode', series: s, eps: flat, idx, startAt: o.done ? 0 : o.pos });
    } catch (x) { toast(x.message); }
  }

  /* =====================================================================
     Ma liste & recherche
     ===================================================================== */
  function renderFav() {
    const ch = liveList('fav'), f = Lib.fav.vod.map(id => D.vodById.get(id)).filter(Boolean), s = Lib.fav.series.map(id => D.seriesById.get(id)).filter(Boolean);
    const cont = Lib.continueList().slice(0, 16);
    let html = '';
    if (cont.length) html += row('Reprendre la lecture', '', `<div class="row wide">${cont.map(resumeCard).join('')}</div>`);
    if (ch.length) html += `<section><div class="sec-head"><div><h2>Chaînes favorites</h2><p class="sub">${ch.length} chaîne${ch.length > 1 ? 's' : ''}</p></div></div><div class="grid" data-ctx="fav">${ch.map(chCard).join('')}</div></section>`;
    if (f.length) html += `<section><div class="sec-head"><div><h2>Films</h2></div></div><div class="pgrid">${f.map(x => poster(x, 'vod')).join('')}</div></section>`;
    if (s.length) html += `<section><div class="sec-head"><div><h2>Séries</h2></div></div><div class="pgrid">${s.map(x => poster(x, 'series')).join('')}</div></section>`;
    $('#view').innerHTML = html || `<section><div class="sec-head"><div><h2>Ma liste</h2></div></div>${emptyBox('Rien pour l’instant. Touchez ★ sur une chaîne ou + sur un film ou une série pour les retrouver ici.')}</section>`;
    observeCards($('#view'));
  }

  function renderSearch() {
    const raw = $('#q').value.trim(), q = norm(raw), LIM = 60;
    const find = a => { const out = []; for (const x of a) { if (x._n.includes(q)) { out.push(x); if (out.length >= LIM) break; } } return out; };
    let ch = find(D.live);
    if (/^\d+$/.test(raw)) ch = [...D.live.filter(c => String(c.num) === raw), ...ch.filter(c => String(c.num) !== raw)].slice(0, LIM);
    const f = find(D.vod), s = find(D.series);
    let html = `<section><div class="sec-head"><div><h2>Résultats pour « ${esc(raw)} »</h2><p class="sub">${ch.length + f.length + s.length ? `${ch.length} chaîne(s) · ${f.length} film(s) · ${s.length} série(s)${[ch, f, s].some(x => x.length >= LIM) ? ' — affinez la recherche pour voir plus' : ''}` : 'Aucun résultat.'}</p></div></div></section>`;
    if (ch.length) html += `<section><div class="sec-head"><div><h2>Chaînes</h2></div></div><div class="grid">${ch.map(chCard).join('')}</div></section>`;
    if (f.length) html += `<section><div class="sec-head"><div><h2>Films</h2></div></div><div class="pgrid">${f.map(x => poster(x, 'vod')).join('')}</div></section>`;
    if (s.length) html += `<section><div class="sec-head"><div><h2>Séries</h2></div></div><div class="pgrid">${s.map(x => poster(x, 'series')).join('')}</div></section>`;
    $('#view').innerHTML = html;
    observeCards($('#view'));
  }
  const onSearch = debounce(() => {
    if (!D) return;
    const q = $('#q').value.trim();
    if (q.length < 2) { if (view === 'search') go(lastView); return; }
    go('search');
    scrollTo({ top: 0, behavior: 'instant' });
  }, 220);

  /* =====================================================================
     Fenêtres (modales) & paramètres
     ===================================================================== */
  function openModal(html, cls = '') {
    const m = $('#modal');
    m.hidden = false; m.scrollTop = 0;
    const c = $('#modalCard');
    c.className = 'modal-card ' + cls;
    c.innerHTML = html;
    document.body.style.overflow = 'hidden';
    modalRefresh = null;
    setTimeout(() => $('.m-close', c)?.focus({ preventScroll: true }), 30);
  }
  function closeModal() {
    const m = $('#modal');
    if (m.hidden) return;
    m.hidden = true; $('#modalCard').innerHTML = '';
    document.body.style.overflow = '';
    modalRefresh = null; SM = null;
  }

  function openSettings() {
    const a = API.account(), ui = D?.info?.user_info || {}, s = Settings.get();
    const exp = +ui.exp_date ? new Date(+ui.exp_date * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Non précisée';
    const host = (() => { try { return new URL(a.type === 'xtream' ? a.server : a.url).host; } catch { return '—'; } })();
    openModal(`<button class="pbtn m-close" data-close aria-label="Fermer">${ICON.x}</button>
      <div class="m-body" style="padding-top:32px">
        <h2 style="font-family:var(--f-display);font-size:1.9rem;letter-spacing:-.03em;margin:0">Compte & paramètres</h2>
        <div class="set-grid">
          <div><small>Type</small><b>${a.type === 'xtream' ? 'Xtream Codes' : 'Liste M3U'}</b></div>
          <div><small>Serveur</small><b title="${esc(host)}">${esc(host)}</b></div>
          ${a.user ? `<div><small>Utilisateur</small><b>${esc(a.user)}</b></div>` : ''}
          ${ui.status ? `<div><small>Statut</small><b>${esc(ui.status)}</b></div>` : ''}
          ${a.type === 'xtream' ? `<div><small>Expiration</small><b>${esc(exp)}</b></div>` : ''}
          ${ui.max_connections ? `<div><small>Écrans</small><b>${esc(ui.active_cons ?? 0)} / ${esc(ui.max_connections)} utilisés</b></div>` : ''}
          <div><small>Catalogue</small><b>${D.live.length.toLocaleString('fr-FR')} ch. · ${D.vod.length.toLocaleString('fr-FR')} films · ${D.series.length.toLocaleString('fr-FR')} séries</b></div>
          <div><small>Mis à jour</small><b>${new Date(D.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b></div>
        </div>
        <h3>Lecture</h3>
        <div class="fields">
          <label class="field">Format des chaînes en direct
            <select id="sFmt"><option value="auto">Automatique (recommandé)</option><option value="ts">MPEG-TS (.ts)</option><option value="m3u8">HLS (.m3u8)</option></select>
            <small>Si une chaîne ne démarre pas, essayez l’autre format.</small></label>
          <label class="field">User-Agent personnalisé (facultatif)
            <input id="sUa" value="${esc(s.ua)}" placeholder="ex. VLC/3.0.20 LibVLC/3.0.20" spellcheck="false">
            <small>Certains fournisseurs n’acceptent que certains lecteurs. Laissez vide par défaut.</small></label>
          <label class="field">Chemin de VLC (facultatif)
            <input id="sVlc" value="${esc(s.vlc)}" placeholder="C:\\Program Files\\VideoLAN\\VLC\\vlc.exe" spellcheck="false">
            <small>Les formats non pris en charge (AC3, DTS, MPEG-2, AVI…) sont convertis automatiquement. VLC ne sert plus qu’en tout dernier recours.</small></label>
          <label class="field check"><input type="checkbox" id="sIntro"${s.intro !== false ? ' checked' : ''}> Jouer l’animation du logo au démarrage</label>
        </div>
        <div class="cta">
          <button class="btn primary" id="sSave">Enregistrer</button>
          <button class="btn ghost" id="sReload">${ICON.restart}Actualiser les listes</button>
          ${accFromFile ? '' : '<button class="btn danger" id="sLogout">Se déconnecter</button>'}
        </div>
        ${accFromFile ? '<p class="fine" style="text-align:left">Compte défini dans le fichier « Compte.txt » du dossier de l’application. Modifiez ce fichier pour changer de compte.</p>' : ''}
        <p class="fine" style="text-align:left">Raccourcis : Ctrl+K recherche · F11 plein écran · dans le lecteur : ↑↓ zapper, chiffres = n° de chaîne, Espace pause, F plein écran, Échap retour.</p>
      </div>`, 'small');
    $('#sFmt').value = s.fmt;
    $('#sSave').onclick = async () => {
      await Settings.set({ fmt: $('#sFmt').value, ua: $('#sUa').value.trim(), vlc: $('#sVlc').value.trim(), intro: $('#sIntro').checked });
      toast('Paramètres enregistrés'); closeModal();
    };
    $('#sReload').onclick = () => { closeModal(); loadData(true); };
    if ($('#sLogout')) $('#sLogout').onclick = e => {
      const b = e.currentTarget;
      if (b.dataset.confirm) logout();
      else { b.dataset.confirm = 1; b.textContent = 'Confirmer la déconnexion'; }
    };
  }

  function renderFooter() {
    const ui = D.info?.user_info || {};
    $('#stats').innerHTML = `<div><b class="mono">${D.live.length.toLocaleString('fr-FR')}</b>chaînes</div>
      <div><b class="mono">${D.vod.length.toLocaleString('fr-FR')}</b>films</div>
      <div><b class="mono">${D.series.length.toLocaleString('fr-FR')}</b>séries</div>
      ${ui.max_connections ? `<div><b class="mono">${esc(ui.max_connections)}</b>écran${ui.max_connections > 1 ? 's' : ''} simultané${ui.max_connections > 1 ? 's' : ''}</div>` : ''}`;
    const exp = +ui.exp_date ? ` · abonnement jusqu’au ${new Date(+ui.exp_date * 1000).toLocaleDateString('fr-FR')}` : '';
    $('#footInfo').textContent = `Strato TV${exp} · listes mises à jour le ${new Date(D.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  }
  const updateFavCount = () => {
    const n = Lib.fav.live.length + Lib.fav.vod.length + Lib.fav.series.length;
    $('#favCount').textContent = n;
    $('#favCount').hidden = n === 0;
  };

  /* =====================================================================
     Actions (délégation d'événements)
     ===================================================================== */
  function playChannel(id, ctxEl) {
    const ch = D.liveById.get(id);
    if (!ch) return;
    const ctx = ctxEl?.closest('[data-ctx]')?.dataset.ctx;
    let list = ctx ? liveList(ctx) : null;
    if (!list || !list.includes(ch)) list = D.liveByCat.get(ch.cat) || [ch];
    Player.open({ kind: 'live', ch, list });
  }

  function toggleFav(kind, id) {
    const on = Lib.toggleFav(kind, id);
    toast(on ? (kind === 'live' ? 'Ajoutée aux favoris' : 'Ajouté à Ma liste') : (kind === 'live' ? 'Retirée des favoris' : 'Retiré de Ma liste'));
    $$(`[data-fav="${kind}:${CSS.escape(id)}"]`).forEach(b => {
      b.classList.toggle('on', on);
      if (!b.classList.contains('star')) b.classList.toggle('saved', on);
      if (b.hasAttribute('data-icon')) b.innerHTML = on ? ICON.check : ICON.plus;
      if (b.hasAttribute('data-label')) b.textContent = on ? '✓ Dans ma liste' : '+ Ma liste';
    });
    updateFavCount();
    if (view === 'fav' && $('#modal').hidden) go('fav', true);
  }

  document.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('#player')) return;
    if (t === $('#modal') || t.closest('[data-close]')) { closeModal(); return; }
    let b;
    if ((b = t.closest('[data-fav]'))) { e.stopPropagation(); const i = b.dataset.fav.indexOf(':'); toggleFav(b.dataset.fav.slice(0, i), b.dataset.fav.slice(i + 1)); return; }
    if ((b = t.closest('[data-view]'))) { go(b.dataset.view); return; }
    if ((b = t.closest('[data-goto]'))) {
      const [v, cat] = b.dataset.goto.split(':');
      if (cat) st[v].cat = cat;
      go(v); return;
    }
    if ((b = t.closest('[data-cat]'))) {
      const k = view === 'films' ? 'films' : view === 'series' ? 'series' : 'live';
      const sc = $('.cat-list')?.scrollTop || 0, f = $('[data-catfilter]')?.value || '';
      st[k].cat = b.dataset.cat;
      go(view);
      const cl = $('.cat-list'); if (cl) cl.scrollTop = sc;
      if (f) { const inp = $('[data-catfilter]'); inp.value = f; inp.dispatchEvent(new Event('input')); }
      return;
    }
    if ((b = t.closest('[data-hi]'))) { hi = +b.dataset.hi; updateHero(); return; }
    if ((b = t.closest('[data-play]'))) { playChannel(b.dataset.play, b); return; }
    if ((b = t.closest('[data-gp]'))) {
      const [cid, i] = b.dataset.gp.split('|'), ch = D.liveById.get(cid), p = G?.progs.get(cid)?.[+i];
      if (ch && p) programModal(ch, p);
      return;
    }
    if ((b = t.closest('[data-replay]'))) {
      const r = SM?.replay;
      if (r) { const list = D.liveByCat.get(r.ch.cat); closeModal(); Player.open({ kind: 'replay', ch: r.ch, prog: r.p, list }); }
      return;
    }
    if ((b = t.closest('[data-vod]'))) { openFilm(b.dataset.vod); return; }
    if ((b = t.closest('[data-series]'))) { openSeries(b.dataset.series); return; }
    if ((b = t.closest('[data-playvod]'))) {
      const f = D.vodById.get(b.dataset.playvod);
      if (f) Player.open({ kind: 'vod', item: f, url: API.vodUrl(f, SM?.info?.ext), startAt: +b.dataset.at || 0 });
      return;
    }
    if ((b = t.closest('[data-season]'))) { if (SM) { SM.season = b.dataset.season; modalRefresh?.(); } return; }
    if ((b = t.closest('[data-ep]'))) { if (SM?.info) playEpisodeById(b.dataset.ep); return; }
    if ((b = t.closest('[data-sresume]'))) {
      if (!SM?.info?.seasons?.length) return;
      const flat = SM.info.seasons.flatMap(x => x.eps), last = Lib.getProg('ser:' + SM.series.id);
      let idx = last ? flat.findIndex(e => e.id === last.epId) : 0, at;
      if (idx < 0) idx = 0;
      if (last && last.epId === flat[idx].id) { if (last.done && flat[idx + 1]) { idx++; at = 0; } else if (!last.done) at = last.pos; }
      Player.open({ kind: 'episode', series: SM.series, eps: flat, idx, startAt: at ?? 0 });
      return;
    }
    if ((b = t.closest('[data-resume]'))) { resume(b.dataset.resume); return; }
    if ((b = t.closest('[data-yt]'))) {
      const y = b.dataset.yt;
      window.open(/^https?:/.test(y) ? y : 'https://www.youtube.com/watch?v=' + encodeURIComponent(y), '_blank');
      return;
    }
    if (t.closest('#btnSettings')) { openSettings(); return; }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'q') { onSearch(); return; }
    if (e.target.matches('[data-catfilter]')) {
      const q = norm(e.target.value);
      $$('.cat-list [data-cat]').forEach((b, i) => { b.hidden = i > 1 && q && !norm(b.textContent).includes(q); });
    }
  });
  document.addEventListener('change', e => {
    if (e.target.matches('[data-sort]')) { st[view].sort = e.target.value; go(view); }
    else if (e.target.matches('[data-guidecat]')) { st.guide.cat = e.target.value; go('guide'); }
  });
  document.addEventListener('keydown', e => {
    if (Player.isOpen()) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && D) { e.preventDefault(); $('#q').focus(); $('#q').select(); return; }
    if (e.key === 'Escape') {
      if (!$('#modal').hidden) { closeModal(); return; }
      if (e.target.id === 'q') { $('#q').value = ''; $('#q').blur(); if (view === 'search') go(lastView); return; }
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); }
  });

  Player.onClose(() => {
    if (!D) return;
    modalRefresh?.();
    if (view === 'home') go('home', true);
    else if (view === 'fav') go('fav', true);
  });

  /* ---------- horloge & rafraîchissement ---------- */
  const clock = () => { $('#clock').textContent = hm(Date.now()); };
  setInterval(clock, 1000); clock();
  setInterval(() => {
    if (!D || Player.isOpen()) return;
    $$('#view [data-epg].has-epg, #view [data-epg][data-eo]').forEach(el => { if (el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0) fillCard(el); });
    if (view === 'home') updateHero();
  }, 60000);

  /* =====================================================================
     Démarrage
     ===================================================================== */
  // Animation d'introduction (ruban → logo), jouée pendant que le catalogue charge en arrière-plan
  function playIntro() {
    const el = $('#intro'), v = $('#introVideo');
    if (Settings.get().intro === false) { v.removeAttribute('src'); return; }
    el.hidden = false;
    let done = false;
    const end = e => {
      if (done) return;
      if (e?.type === 'keydown') { e.preventDefault(); e.stopImmediatePropagation(); }
      done = true;
      document.removeEventListener('keydown', end, true);
      el.classList.add('out');
      setTimeout(() => { el.hidden = true; v.pause(); v.removeAttribute('src'); v.load(); }, 650);
    };
    v.addEventListener('ended', end);
    v.addEventListener('error', end);
    el.addEventListener('click', end);
    document.addEventListener('keydown', end, true);
    v.play().catch(end);
    setTimeout(end, 9000);
  }

  (async () => {
    try { await Settings.apply(); } catch { }
    playIntro();
    requestAnimationFrame(loop);
    // Compte défini dans « Compte.txt » (dossier de l'app) : connexion directe, sans page de connexion
    let acc = null;
    try {
      const f = await window.strato?.readAccountFile?.();
      if (f) {
        accFromFile = true;
        acc = f.m3u ? (API.parseGetUrl(f.m3u) || { type: 'm3u', url: f.m3u })
          : (API.parseGetUrl(f.server) || { type: 'xtream', server: API.normServer(f.server), user: f.user, pass: f.pass });
        Store.set('account', acc);
      }
    } catch { }
    if (!acc) acc = Store.get('account', null);
    if (!acc) { showLogin(); return; }
    API.setAccount(acc);
    loadData(false);
  })();
})();
