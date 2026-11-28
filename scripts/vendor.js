// Copie les bibliothèques de lecture (hls.js, mpegts.js) dans src/vendor
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'src', 'vendor');
fs.mkdirSync(out, { recursive: true });

const files = [
  ['node_modules/hls.js/dist/hls.min.js', 'hls.min.js'],
  ['node_modules/mpegts.js/dist/mpegts.js', 'mpegts.js'],
];
for (const [from, to] of files) {
  const src = path.join(root, from);
  if (!fs.existsSync(src)) { console.warn('[vendor] introuvable :', from); continue; }
  fs.copyFileSync(src, path.join(out, to));
  console.log('[vendor]', to);
}
