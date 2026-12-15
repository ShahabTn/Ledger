// Exposes a small, safe API to the UI. The UI cannot reach Node or the engine directly.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  request: (cmd, params) => ipcRenderer.invoke('engine:request', cmd, params),
  storeGet: () => ipcRenderer.invoke('store:get'),
  storeSet: (patch) => ipcRenderer.invoke('store:set', patch),
  setMock: (on) => ipcRenderer.invoke('engine:setMock', on),
  onEvent: (cb) => ipcRenderer.on('engine-event', (_e, msg) => cb(msg)),
  onLog: (cb) => ipcRenderer.on('engine-log', (_e, text) => cb(text)),
  getWinState: () => ipcRenderer.invoke('win:getState'),
  setPinned: (on) => ipcRenderer.invoke('win:setPinned', on),
  onWinState: (cb) => ipcRenderer.on('win-state', (_e, st) => cb(st)),
  getHotkey: () => ipcRenderer.invoke('hotkey:get'),
  setHotkey: (acc) => ipcRenderer.invoke('hotkey:set', acc),
  onHotkey: (cb) => ipcRenderer.on('hotkey', () => cb()),
  keysGet: () => ipcRenderer.invoke('keys:get'),
  keysSet: (action, acc) => ipcRenderer.invoke('keys:set', action, acc),
  getTheme: () => ipcRenderer.invoke('theme:get'),
  onTheme: (cb) => ipcRenderer.on('theme', (_e, t) => cb(t)),
});
