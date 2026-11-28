// Configuration de l'installateur Windows (NSIS) : comme package.json, avec ffmpeg inclus.
// Placez ffmpeg.exe dans le dossier « ffmpeg/ » avant de lancer : npm run dist:installer
const base = require('./package.json').build;
module.exports = {
  ...base,
  win: { ...base.win, target: ['nsis'] },
  extraResources: [
    { from: 'ffmpeg/ffmpeg.exe', to: 'ffmpeg.exe' },
    { from: 'ffmpeg/FFmpeg-LICENCE.txt', to: 'FFmpeg-LICENCE.txt' },
  ],
};
