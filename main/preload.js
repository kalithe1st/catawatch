'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('api', {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  getLot: (id, refresh) => ipcRenderer.invoke('lot:get', id, refresh),
  watch: (id, on) => ipcRenderer.invoke('lot:watch', id, on),
  openLot: (url) => ipcRenderer.invoke('lot:open', url),
  openExternal: (url) => ipcRenderer.invoke('ext:open', url),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  refresh: () => ipcRenderer.invoke('refresh'),
  searchMatch: (id, q) => ipcRenderer.invoke('match:search', id, q),
  setMatch: (id, ov) => ipcRenderer.invoke('match:set', id, ov),
  setCondition: (id, key) => ipcRenderer.invoke('condition:set', id, key),
  results: () => ipcRenderer.invoke('results'),
  onPatch: on('patch'),
  onStatus: on('status'),
  onLotUpdated: on('lot-updated'),
  onFocusLot: on('focus-lot'),
});
