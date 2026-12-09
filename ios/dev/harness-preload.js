const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('webkit', { messageHandlers: { native: { postMessage: (m) => ipcRenderer.invoke('native', m) } } });
