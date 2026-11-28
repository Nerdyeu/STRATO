// Pont sécurisé entre l'interface et le processus principal
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('strato', {
  cacheRead: key => ipcRenderer.invoke('cache-read', key),
  cacheWrite: (key, data) => ipcRenderer.invoke('cache-write', key, data),
  cacheClear: () => ipcRenderer.invoke('cache-clear'),
  readAccountFile: () => ipcRenderer.invoke('read-account-file'),
  setUA: ua => ipcRenderer.invoke('set-ua', ua),
  openExternal: opts => ipcRenderer.invoke('open-external', opts),
  txAvailable: () => ipcRenderer.invoke('tx-available'),
  txProbe: url => ipcRenderer.invoke('tx-probe', url),
  txUrl: opts => ipcRenderer.invoke('tx-url', opts),
  txStop: () => ipcRenderer.invoke('tx-stop'),
  txHold: on => ipcRenderer.invoke('tx-hold', on),
});
