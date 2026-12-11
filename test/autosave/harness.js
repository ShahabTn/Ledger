// Test helper only — not part of the app.
// Runs the real main.js + preload.js + src/index.html together, with a fake
// Electron, against temp folders. Used to check the "everything is saved"
// behaviour end to end. Not part of the app.
'use strict';
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

function makeHarness(repo, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-h-'));
  const home = path.join(root, 'home');
  const userData = path.join(root, 'userData');
  fs.mkdirSync(path.join(home, 'Documents'), { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  if (opts.kdriveDesktop) fs.mkdirSync(path.join(home, 'kDrive'), { recursive: true });
  if (opts.settings) fs.writeFileSync(path.join(userData, 'ledger-settings.json'), JSON.stringify(opts.settings));

  const handlers = {}, listeners = {};
  let exposed = null;
  const sentToRenderer = [];
  const win = { webContents: { send: (ch, d) => { sentToRenderer.push([ch, d]); (listeners[ch] || []).forEach(cb => cb({}, d)); }, on() {}, setWindowOpenHandler() {} },
    isDestroyed: () => false, loadFile() {}, on() {}, once() {}, show() {}, focus() {}, isMinimized: () => false };
  const electron = {
    app: {
      getPath: n => ({ home, userData, documents: path.join(home, 'Documents'), downloads: path.join(home, 'Downloads'), temp: os.tmpdir() }[n] || root),
      whenReady: () => new Promise(() => {}), on() {}, getName: () => 'Ledger XAU', isPackaged: false,
      commandLine: { appendSwitch() {} }, getVersion: () => '1.0.0',
    },
    BrowserWindow: Object.assign(function () { return win; }, { getAllWindows: () => [win], fromWebContents: () => win }),
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    shell: { openExternal() {}, showItemInFolder() {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBoxSync: () => 0 },
    globalShortcut: { register() {}, unregisterAll() {} },
    ipcMain: { handle: (n, fn) => { handlers[n] = fn; }, on: (n, fn) => { handlers['on:' + n] = fn; }, removeHandler() {} },
    contextBridge: { exposeInMainWorld: (name, api) => { exposed = api; } },
    ipcRenderer: {
      invoke: async (ch, ...args) => {
        const h = handlers[ch]; args = structuredClone(args);
        if (!h) throw new Error('no handler ' + ch);
        const out = await h({ sender: win.webContents }, ...args); return out === undefined ? undefined : structuredClone(out);
      },
      on: (ch, cb) => { (listeners[ch] = listeners[ch] || []).push(cb); },
      send() {}, removeAllListeners() {},
    },
    net: null,
  };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) { return req === 'electron' ? 'electron-fake' : origResolve.call(this, req, ...rest); };
  require.cache['electron-fake'] = { id: 'electron-fake', filename: 'electron-fake', loaded: true, exports: electron };
  for (const k of Object.keys(require.cache)) if (k.startsWith(repo)) delete require.cache[k];
  require(path.join(repo, 'main.js'));
  require(path.join(repo, 'preload.js'));
  return { root, home, userData, handlers, api: exposed, emit: win.webContents.send, sentToRenderer };
}

async function loadRenderer(repo, api, storage) {
  const { JSDOM, VirtualConsole } = require('jsdom');
  let html = fs.readFileSync(path.join(repo, 'src', 'index.html'), 'utf8');
  html = html.replace('<script src="dashboard.js"></script>', '');
  const vc = new VirtualConsole();
  const errors = [], logs = [];
  vc.on('jsdomError', e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on('error', (...a) => errors.push(a.join(' ')));
  vc.on('log', (...a) => logs.push(a.join(' ')));
  vc.on('warn', (...a) => logs.push('WARN ' + a.join(' ')));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/index.html', virtualConsole: vc,
    beforeParse(w) {
      w.ledgerFS = api;
      if (storage) for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
      w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, addEventListener() {}, removeEventListener() {} }));
      w.fetch = async () => ({ ok: false, json: async () => ({}), text: async () => '' });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({}) });
      w.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.scrollTo = () => {};
      w.TextEncoder = require('util').TextEncoder; w.TextDecoder = require('util').TextDecoder;
      w.Element.prototype.scrollIntoView = () => {};
    },
  });
  return { dom, w: dom.window, errors, logs };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = { makeHarness, loadRenderer, sleep };
