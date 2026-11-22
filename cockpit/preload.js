// The cockpit's page reaches the main process only through this.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cockpit', {
  getState: () => ipcRenderer.invoke('cockpit:getState'),
  setParams: (patch) => ipcRenderer.invoke('cockpit:setParams', patch),
  setArmed: (on) => ipcRenderer.invoke('cockpit:setArmed', on),
  fire: (side) => ipcRenderer.invoke('cockpit:fire', side),
  engine: (cmd, params) => ipcRenderer.invoke('cockpit:engine', cmd, params),
  setPinned: (on) => ipcRenderer.invoke('cockpit:setPinned', on),
  onState: (cb) => ipcRenderer.on('cockpit-state', (_e, st) => cb(st)),
  onResult: (cb) => ipcRenderer.on('cockpit-result', (_e, r) => cb(r)),
  onLog: (cb) => ipcRenderer.on('cockpit-log', (_e, m) => cb(m)),
  onTheme: (cb) => ipcRenderer.on('theme', (_e, t) => cb(t)),
});
