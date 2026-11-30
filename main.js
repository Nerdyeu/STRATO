// Strato TV — processus principal Electron
const { app, BrowserWindow, ipcMain, shell, session, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');

// Version portable : les données (compte, favoris, cache) sont rangées à côté du .exe,
// pour que le dossier puisse être déplacé (clé USB, autre PC) avec tout dedans.
if (process.env.PORTABLE_EXECUTABLE_DIR) {
  app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Données'));
}

// Lecture automatique sans geste utilisateur + sélection de piste audio (MKV multi-langues)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');

let win;
let defaultUA = '';

const cacheDir = () => path.join(app.getPath('userData'), 'cache');
const safeKey = k => String(k).replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#070B16',
    title: 'Strato TV',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Les serveurs IPTV n'envoient pas d'en-têtes CORS et sont souvent en http :
      // on désactive ces contrôles pour que le lecteur puisse lire les flux directement.
      webSecurity: false,
      backgroundThrottling: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Liens externes (bande-annonce, etc.) → navigateur par défaut
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });

  // Raccourcis fenêtre : F11 plein écran, F12 outils dev, F5 recharger
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
    else if (input.key === 'F5') { win.webContents.reload(); e.preventDefault(); }
  });
}

/* ---------- IPC ---------- */
ipcMain.handle('cache-read', async (_e, key) => {
  try {
    const f = path.join(cacheDir(), safeKey(key) + '.json');
    const st = await fs.promises.stat(f);
    return { data: await fs.promises.readFile(f, 'utf8'), mtime: st.mtimeMs };
  } catch { return null; }
});

ipcMain.handle('cache-write', async (_e, key, data) => {
  try {
    await fs.promises.mkdir(cacheDir(), { recursive: true });
    await fs.promises.writeFile(path.join(cacheDir(), safeKey(key) + '.json'), data, 'utf8');
    return true;
  } catch { return false; }
});

ipcMain.handle('cache-clear', async () => {
  try { await fs.promises.rm(cacheDir(), { recursive: true, force: true }); return true; } catch { return false; }
});

// Compte pré-rempli : fichier « Compte.txt » placé à côté de l'application
function appDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  return app.isPackaged ? path.dirname(process.execPath) : __dirname;
}
ipcMain.handle('read-account-file', async () => {
  try {
    const txt = await fs.promises.readFile(path.join(appDir(), 'Compte.txt'), 'utf8');
    const o = {};
    for (const line of txt.replace(/^﻿/, '').split(/\r?\n/)) {
      const m = line.match(/^\s*([a-zA-Zéèàù_ ]+?)\s*[=:]\s*(.*?)\s*$/);
      if (!m || line.trim().startsWith('#')) continue;
      const k = m[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ\s_]/g, '');
      if (['serveur', 'server', 'adresse'].includes(k)) o.server = m[2];
      else if (['utilisateur', 'user', 'username', 'identifiant', 'login'].includes(k)) o.user = m[2];
      else if (['motdepasse', 'password', 'pass', 'mdp'].includes(k)) o.pass = m[2];
      else if (['m3u', 'lienm3u', 'url'].includes(k)) o.m3u = m[2];
    }
    if (o.m3u || (o.server && o.user && o.pass)) return o;
  } catch { }
  return null;
});

/* ---------- conversion du son à la volée (ffmpeg) ----------
   Le lecteur intégré (Chromium) ne décode ni l'AC3, ni l'E-AC3, ni le DTS, très courants
   dans les .mkv des séries et films. On fait alors passer le fichier par ffmpeg :
   l'image est recopiée telle quelle, seul le son est converti en AAC. */
let customUA = '';
const FF_UA = 'VLC/3.0.20 LibVLC/3.0.20';
let ffPath;
function findFfmpeg() {
  if (ffPath !== undefined) return ffPath;
  const cands = [
    path.join(appDir(), 'ffmpeg.exe'),
    path.join(appDir(), 'ffmpeg', 'ffmpeg.exe'),
    process.resourcesPath && path.join(process.resourcesPath, 'ffmpeg.exe'),
    path.join(__dirname, 'ffmpeg', 'ffmpeg.exe'),
  ];
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d) cands.push(path.join(d, 'ffmpeg.exe'));
  const wg = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const p of fs.readdirSync(wg)) if (/^Gyan\.FFmpeg/i.test(p))
      for (const v of fs.readdirSync(path.join(wg, p))) cands.push(path.join(wg, p, v, 'bin', 'ffmpeg.exe'));
  } catch { }
  ffPath = cands.filter(Boolean).find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
  return ffPath;
}
const ffUA = () => customUA || FF_UA;

// Analyse d'un fichier : durée, pistes vidéo et audio (mise en cache par adresse)
const probes = new Map();
function probe(url) {
  if (probes.has(url)) return probes.get(url);
  const p = new Promise(resolve => {
    const ff = findFfmpeg();
    if (!ff) return resolve(null);
    const proc = spawn(ff, ['-hide_banner', '-nostdin', '-user_agent', ffUA(), '-probesize', '3000000', '-analyzeduration', '3000000', '-i', url], { windowsHide: true });
    let err = '';
    const t = setTimeout(() => proc.kill(), 25000);
    proc.stderr.on('data', d => { err += d; });
    proc.on('error', () => { clearTimeout(t); resolve(null); });
    proc.on('close', () => {
      clearTimeout(t);
      const info = { dur: 0, video: null, audio: [], err: '' };
      const dm = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (dm) info.dur = +dm[1] * 3600 + +dm[2] * 60 + +dm[3];
      let cur = null;
      for (const line of err.split(/\r?\n/)) {
        const m = line.match(/Stream #0:(\d+)(?:\[[^\]]*\])?(?:\((\w+)\))?: (Video|Audio): (\w+)/);
        if (m) {
          cur = null;
          if (m[3] === 'Video' && !/attached pic/.test(line) && !info.video) info.video = cur = { i: +m[1], codec: m[4] };
          else if (m[3] === 'Audio') {
            const ch = (line.match(/Hz, ([^,]+),/) || [])[1] || '';
            info.audio.push(cur = { i: +m[1], codec: m[4], lang: m[2] && m[2] !== 'und' ? m[2] : '', ch, def: /\(default\)/.test(line), title: '' });
          }
          continue;
        }
        if (/^\s*Stream #/.test(line)) { cur = null; continue; }
        const tm = cur && line.match(/^\s+title\s*:\s*(.+)$/);
        if (tm) cur.title = tm[1].trim();
      }
      if (!info.video && !info.audio.length) {
        info.err = (err.split(/\r?\n/).filter(l => /error|refused|denied|forbidden|not found|\b4\d\d\b/i.test(l)).pop() || '').trim();
        probes.delete(url);
      }
      resolve(info);
    });
  });
  probes.set(url, p);
  if (probes.size > 50) probes.delete(probes.keys().next().value);
  return p;
}

// Petit serveur local qui sert le flux converti au lecteur : http://127.0.0.1:<port>/tx?u=…&t=…&a=…&vt=…
let txPort = 0, txProc = null;
const txServer = http.createServer(async (req, res) => {
  const q = new URL(req.url, 'http://127.0.0.1').searchParams;
  const url = q.get('u') || '';
  if (!/^https?:\/\//i.test(url)) { res.writeHead(404); return res.end(); }
  const info = await probe(url);
  if (!info || (!info.video && !info.audio.length)) { res.writeHead(502); return res.end(); }
  if (txProc) { try { txProc.kill(); } catch { } txProc = null; } // une seule connexion au fournisseur à la fois
  const t = Math.max(0, +q.get('t') || 0);
  const a = info.audio[+q.get('a') || 0] || info.audio.find(x => x.def) || info.audio[0];
  const v = info.video;
  // Vidéo recopiée si le navigateur sait la lire, sinon convertie en H.264
  // (le flux de sortie est lu par mpegts.js, qui accepte le H.264 et le HEVC ; tout le reste est converti)
  const vCopy = v && q.get('vt') !== '1' && ['h264', 'hevc'].includes(v.codec);
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-user_agent', ffUA(),
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '4',
    // Pas plus de 15 s sans données du fournisseur : ffmpeg abandonne et le lecteur relance proprement
    '-rw_timeout', '15000000'];
  if (t > 0) args.push('-ss', t.toFixed(2));
  args.push('-i', url);
  if (v) args.push('-map', '0:' + v.i);
  if (a) args.push('-map', '0:' + a.i);
  // Image : recopiée si possible, sinon convertie en H.264 (MPEG-2 des chaînes TV, MPEG-4/Xvid, VC-1, VP9…),
  // avec désentrelacement des images entrelacées (chaînes TV en 1080i / 576i)
  if (v) args.push(...(vCopy ? ['-c:v', 'copy']
    : ['-c:v', 'libx264', '-preset', 'faster', '-crf', '18', '-tune', 'film', '-pix_fmt', 'yuv420p', '-g', '50',
      '-vf', 'bwdif=deint=interlaced,scale=-2:min(ih\\,1080):flags=lanczos']));
  // Son : recopié s'il est déjà en AAC (aucune perte), sinon converti en AAC stéréo
  if (a) args.push(...(a.codec === 'aac' && q.get('vt') !== '1' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '256k', '-ac', '2']));
  args.push('-sn', '-dn', '-avoid_negative_ts', 'make_zero', '-max_muxing_queue_size', '4096', '-f', 'mpegts', 'pipe:1');
  const proc = spawn(findFfmpeg(), args, { windowsHide: true });
  txProc = proc;
  const dbg = process.env.STRATO_DEBUG ? (...m) => console.log('[tx]', ...m) : () => { };
  dbg('start', req.headers.range || '', args.slice(args.indexOf('-ss')).join(' ').slice(0, 60));
  let sent = false;
  proc.stdout.once('data', () => { sent = true; dbg('first bytes'); });
  proc.res = res; proc.held = false;
  proc.stdout.pipe(res);
  proc.stderr.on('data', d => dbg('ffmpeg:', String(d).trim()));
  proc.on('close', c => dbg('exit', c));
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  const stop = () => { try { proc.kill(); } catch { } if (txProc === proc) txProc = null; };
  req.on('close', stop);
  res.on('close', stop);
  proc.on('close', () => { if (txProc === proc) txProc = null; if (!sent) res.destroy(); else res.end(); });
});
txServer.listen(0, '127.0.0.1', () => { txPort = txServer.address().port; });

ipcMain.handle('tx-available', () => !!findFfmpeg());
ipcMain.handle('tx-probe', (_e, url) => probe(String(url || '')));
ipcMain.handle('tx-url', (_e, { url, t = 0, a = 0, vt = false } = {}) =>
  txPort ? `http://127.0.0.1:${txPort}/tx?u=${encodeURIComponent(url)}&t=${(+t || 0).toFixed(2)}&a=${+a || 0}&vt=${vt ? 1 : 0}` : '');
// Le lecteur a assez d'avance : on suspend l'envoi (ffmpeg se met en attente), sinon ffmpeg envoie
// tout le fichier d'un coup, la mémoire du lecteur sature au bout de quelques minutes et l'image se fige.
ipcMain.handle('tx-hold', (_e, on) => {
  const p = txProc;
  if (!p || !p.res || p.held === !!on) return false;
  p.held = !!on;
  if (on) { p.stdout.unpipe(p.res); p.stdout.pause(); } else p.stdout.pipe(p.res);
  return true;
});
ipcMain.handle('tx-stop', () => { if (txProc) { try { txProc.kill(); } catch { } txProc = null; } return true; });

ipcMain.handle('set-ua', (_e, ua) => {
  customUA = (ua && String(ua).trim()) || '';
  const value = (ua && String(ua).trim()) || defaultUA;
  session.defaultSession.setUserAgent(value);
  if (win) win.webContents.setUserAgent(value);
  return value;
});

function findVlc(custom) {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = [
    custom,
    path.join(pf, 'VideoLAN', 'VLC', 'vlc.exe'),
    path.join(pf86, 'VideoLAN', 'VLC', 'vlc.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'VideoLAN', 'VLC', 'vlc.exe'),
  ].filter(Boolean);
  return candidates.find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
}

ipcMain.handle('open-external', (_e, { url, exe, title, ua } = {}) => {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false };
  const bin = findVlc(exe);
  if (!bin) return { ok: false, reason: 'notfound' };
  const args = [url];
  if (title) args.push('--meta-title=' + title);
  if (ua) args.push('--http-user-agent=' + ua);
  try {
    spawn(bin, args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  } catch (err) { return { ok: false, reason: String(err) }; }
});

/* ---------- cycle de vie ---------- */
app.whenReady().then(() => {
  defaultUA = session.defaultSession.getUserAgent();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => { if (txProc) { try { txProc.kill(); } catch { } } });
