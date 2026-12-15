// MT5 TP Manager — main-process half, as a module of Ledger XAU.
//
// This is the TP Manager's own main.js with its window, tray and app-startup
// code removed: inside Ledger the tool lives in the "TP Manager" tab, so Ledger
// owns the window and this file owns only the Python engine, the settings file
// and the IPC the tool's page talks to. Everything else is unchanged, so the
// tool behaves exactly as it did on its own.
//
// Nothing here runs until the page asks for something, and the page is only
// loaded when you open the tab — so with the tab unopened, no engine exists.
const { app, BrowserWindow, dialog, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const readline = require('readline');

const FORCE_MOCK = process.argv.includes('--mock') || process.env.MT5TP_MOCK === '1';

let engine = null;
let nextId = 1;
const pending = new Map();

// ---------- settings / exemptions storage ----------
// Named apart from Ledger's own ledger-settings.json so the two never meet.
const storePath = () => path.join(app.getPath('userData'), 'tp-settings.json');

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(storePath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeStore(data) {
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(data, null, 2));
}

// ---------- Python engine ----------
// Mock mode: forced by --mock, otherwise the saved setting (default: off).
function isMock() {
  if (FORCE_MOCK) return true;
  const saved = readStore().mock;
  return typeof saved === 'boolean' ? saved : false;
}

function findPython() {
  if (process.env.MT5TP_PYTHON) return process.env.MT5TP_PYTHON;
  if (process.platform === 'win32') return 'python';
  // Apps started from Finder don't get the shell PATH, so check the usual places
  const candidates = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'];
  return candidates.find((c) => fs.existsSync(c)) || 'python3';
}

// ---------- macOS: real MT5 through Wine ----------
// MT5 for Mac runs inside Wine. The MetaTrader5 Python package is Windows-only, so on a Mac
// we run engine.py with a *Windows* Python installed inside the same Wine prefix as MT5.
const MT5_APP = '/Applications/MetaTrader 5.app';
const DEFAULT_PREFIX = path.join(os.homedir(), 'Library', 'Application Support', 'net.metaquotes.wine.metatrader5');

function findFile(dir, test, depth = 6) {
  if (depth < 0) return null;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (!e.isDirectory() && test(full, e.name)) return full;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const found = findFile(path.join(dir, e.name), test, depth - 1);
      if (found) return found;
    }
  }
  return null;
}

function findWine(store) {
  const manual = process.env.MT5TP_WINE || store.wineBinary;
  if (manual) return manual;
  for (const name of ['wine64', 'wine']) {
    const f = findFile(path.join(MT5_APP, 'Contents'), (full, n) => n === name && path.basename(path.dirname(full)) === 'bin');
    if (f) return f;
  }
  return ['/opt/homebrew/bin/wine64', '/opt/homebrew/bin/wine', '/usr/local/bin/wine64', '/usr/local/bin/wine']
    .find((c) => fs.existsSync(c)) || null;
}

function findWinePython(prefix, store) {
  const manual = process.env.MT5TP_WINE_PYTHON || store.winePython;
  if (manual) return manual;
  const driveC = path.join(prefix, 'drive_c');
  const fixed = path.join(driveC, 'Python311', 'python.exe');   // where the setup script installs it
  if (fs.existsSync(fixed)) return fixed;
  const searchDirs = [path.join(driveC, 'Program Files'), driveC];
  try {
    for (const u of fs.readdirSync(path.join(driveC, 'users'))) {
      searchDirs.push(path.join(driveC, 'users', u, 'AppData', 'Local', 'Programs', 'Python'));
    }
  } catch {}
  for (const dir of searchDirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names.filter((x) => /^Python3\d+$/i.test(x)).sort().reverse()) {
      const exe = path.join(dir, n, 'python.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

const toWinPath = (p) => 'Z:' + p.replace(/\//g, '\\');

let lastStartError = '';

function engineCommand() {
  const pyDir = app.isPackaged
    ? path.join(process.resourcesPath, 'python')   // outside app.asar: Python can't read inside it
    : path.join(__dirname, 'python');
  const enginePy = path.join(pyDir, 'engine.py');

  if (isMock()) {
    return { cmd: findPython(), args: ['-u', enginePy, '--mock'], env: {} };
  }

  if (process.platform === 'win32') {
    const exe = path.join(process.resourcesPath, 'engine', 'engine.exe');
    if (app.isPackaged && fs.existsSync(exe)) return { cmd: exe, args: [], env: {} };
    return { cmd: findPython(), args: ['-u', enginePy], env: {} };
  }

  // macOS / Linux: real mode through Wine
  const store = readStore();
  const prefix = process.env.MT5TP_WINEPREFIX || store.winePrefix || DEFAULT_PREFIX;
  const wine = findWine(store);
  const winPy = findWinePython(prefix, store);
  if (!fs.existsSync(prefix)) {
    return { error: `MT5 Wine folder not found: ${prefix}. Install MetaTrader 5 for Mac and start it once.` };
  }
  if (!wine) {
    return { error: `Wine not found. Is MetaTrader 5 installed in ${MT5_APP}?` };
  }
  if (!winPy) {
    return { error: 'Windows Python not found inside the MT5 Wine folder. Run once in Terminal: bash scripts/setup-mac-wine.sh' };
  }
  return {
    cmd: wine,
    args: [winPy, '-u', toWinPath(enginePy)],
    env: { WINEPREFIX: prefix, WINEDEBUG: '-all', MT5TP_UNDER_WINE: '1' },
  };
}

// The tool's own window. It is opened and closed by the switch in Ledger's
// header and keeps the look it had as a standalone app.
let win = null;
const getTarget = () => (win && !win.isDestroyed()) ? win.webContents : null;

// How Ledger's own window is told when the tool's window opens or closes, so
// the switch in the header always matches what is really on screen.
let notifyLedger = () => {};

// How many positions the engine is trailing right now. Taken from the engine's
// own trail_update messages as they pass through, so nothing in the tool or in
// the Python had to change for us to know.
let trailCount = 0;

function sendToUI(channel, payload) {
  try {
    const wc = getTarget();
    if (wc && !wc.isDestroyed()) wc.send(channel, payload);
  } catch (_) {}
}

function startEngine() {
  const spec = engineCommand();
  if (spec.error) {
    if (spec.error !== lastStartError) {
      sendToUI('engine-event', { event: 'engine_error', data: { message: spec.error } });
    }
    lastStartError = spec.error;
    return;
  }
  lastStartError = '';
  const { cmd, args } = spec;
  sendToUI('engine-log', `Starting engine: ${cmd} ${args.join(' ')}`);

  const proc = spawn(cmd, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', ...spec.env },
    windowsHide: true,
  });
  engine = proc;

  readline.createInterface({ input: proc.stdout }).on('line', handleEngineLine);
  proc.stderr.on('data', (d) => sendToUI('engine-log', d.toString()));

  proc.on('error', (err) => {
    sendToUI('engine-event', {
      event: 'engine_error',
      data: { message: `Could not start the Python engine (${cmd}): ${err.message}` },
    });
  });

  proc.on('exit', (code) => {
    if (engine !== proc) return;   // an old engine that was replaced on purpose
    engine = null;
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: 'Python engine stopped' });
      pending.delete(id);
    }
    sendToUI('engine-event', { event: 'engine_exit', data: { code } });
  });
}

function handleEngineLine(line) {
  let msg;
  line = line.trim();          // Windows Python (under Wine) ends lines with \r\n
  if (!line) return;
  try {
    msg = JSON.parse(line);
  } catch {
    sendToUI('engine-log', `Unparsable engine output: ${line}`);
    return;
  }
  if (msg.id != null && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(p.timer);
    p.resolve({ ok: msg.ok, data: msg.data, error: msg.error });
  } else if (msg.event) {
    if (msg.event === 'trail_update' && msg.data && Array.isArray(msg.data.tickets)) {
      trailCount = msg.data.tickets.length;
    }
    // The terminal can be pointed at another account from MT5's own Navigator.
    // Nothing tells us; the account simply differs on the next poll.
    if (msg.event === 'positions_update' && msg.data && msg.data.account) {
      noteAccount(msg.data.account.login);
    }
    sendToUI('engine-event', msg);
  }
}

function request(cmd, params = {}, timeoutMs = 30000) {
  if (!engine) startEngine();
  if (!engine) return Promise.resolve({ ok: false, error: lastStartError || 'Engine could not start' });
  return new Promise((resolve) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: `Engine did not answer '${cmd}' in time` });
    }, timeoutMs);
    pending.set(id, { resolve, timer });
    try {
      engine.stdin.write(JSON.stringify({ id, cmd, params }) + '\n');
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      resolve({ ok: false, error: `Could not talk to engine: ${err.message}` });
    }
  });
}

function stopEngine() {
  const proc = engine;
  if (!proc) return;
  engine = null;
  try {
    proc.stdin.write(JSON.stringify({ id: 0, cmd: 'shutdown' }) + '\n');
    proc.stdin.end();
  } catch {}
  setTimeout(() => {
    try { proc.kill(); } catch {}
  }, 1500);
}

// ---------- accounts ----------
// One MT5 terminal holds one account at a time, and switching it is MetaTrader's
// own business — done in its Navigator, not here. What matters on this side is
// NOTICING, because the engine, the open positions and the cockpit's hotkeys all
// follow the terminal wherever it goes.
let onAccountChange = null;
let currentLogin = null;
function setAccountChangeHook(fn) { onAccountChange = fn; }
function activeAccount() { return currentLogin; }

// NOTE: request() never rejects — it resolves to { ok, data, error }.
function noteAccount(login) {
  if (!login || currentLogin === login) return;
  const from = currentLogin;
  currentLogin = login;
  if (from !== null && onAccountChange) {
    try { onAccountChange({ from, to: login }); } catch (_) {}
  }
}

async function engineRequest(cmd, params = {}, timeoutMs) {
  let p = params || {};
  if (cmd === 'connect' && !(p.path || '').trim()) {
    const saved = (readStore().terminalPath || '').trim();
    if (saved) p = { ...p, path: saved };
  }
  const res = await request(cmd, p, timeoutMs);
  const account = res && res.ok && res.data ? res.data.account : null;
  if (cmd === 'connect' && account) noteAccount(account.login);
  if (cmd === 'disconnect') currentLogin = null;
  return res;
}

// ---------- IPC ----------
ipcMain.handle('engine:request', (_e, cmd, params) =>
  engineRequest(cmd, params, cmd === 'apply_tp' || cmd === 'lock_profit' ? 10 * 60 * 1000 : 60000)
);
ipcMain.handle('store:get', () => ({ ...readStore(), mock: isMock(), forceMock: FORCE_MOCK }));
ipcMain.handle('engine:setMock', (_e, on) => {
  writeStore({ ...readStore(), mock: !!on });
  stopEngine();
  startEngine();
  return isMock();
});
ipcMain.handle('store:set', (_e, patch) => {
  const data = { ...readStore(), ...patch };
  writeStore(data);
  return data;
});

// ---------- global hotkey for LOCK PROFIT ----------
// Works even when MT5 is the active window. Default F20: a key QMK keyboards can send
// on both Mac and Windows, and that no other app uses.
const DEFAULT_HOTKEY = 'F20';

function currentHotkey() {
  const h = readStore().hotkey;
  return typeof h === 'string' ? h : DEFAULT_HOTKEY;
}

// Only ever touches its OWN key. The original called unregisterAll(), which
// inside Ledger would have torn down Ledger's Ctrl+Shift+S and Ctrl+Shift+L too.
let registeredHotkey = '';
let lockFallback = null;
function setLockFallback(fn) { lockFallback = typeof fn === 'function' ? fn : null; }

function registerHotkey(acc) {
  if (registeredHotkey) {
    try { globalShortcut.unregister(registeredHotkey); } catch (_) {}
    registeredHotkey = '';
  }
  if (!acc) return { ok: true, hotkey: '' };
  try {
    const ok = globalShortcut.register(acc, () => {
      // TP window open: it decides (second-press option etc.). Closed: the cockpit may
      // handle it, but only while its hotkeys are On.
      if (win && !win.isDestroyed()) sendToUI('hotkey', 'lock');
      else if (lockFallback) { try { lockFallback(); } catch (_) {} }
    });
    if (ok) registeredHotkey = acc;
    return ok ? { ok: true, hotkey: acc } : { ok: false, error: `"${acc}" is used by another app or not allowed` };
  } catch (e) {
    return { ok: false, error: `"${acc}" is not a valid key: ${e.message}` };
  }
}

ipcMain.handle('hotkey:get', () => currentHotkey());
ipcMain.handle('hotkey:set', (_e, acc) => {
  const res = registerHotkey(acc);
  if (res.ok) writeStore({ ...readStore(), hotkey: acc });
  else registerHotkey(currentHotkey());      // keep the old one working
  return res;
});


// ---------- the tool's window ----------
const IS_MAC = process.platform === 'darwin';

// Ledger's dark-mode switch drives this window too, so the two never disagree.
let theme = 'dark';
const BG = { dark: '#0f141a', light: '#ECE7DA' };

function setTheme(next) {
  theme = next === 'light' ? 'light' : 'dark';
  if (win && !win.isDestroyed()) {
    try { win.setBackgroundColor(BG[theme]); } catch (_) {}
    try { win.webContents.send('theme', theme); } catch (_) {}
  }
}
ipcMain.handle('theme:get', () => theme);

function isPinned() {
  const v = readStore().pinned;
  return typeof v === 'boolean' ? v : true;
}

function setPinned(on) {
  writeStore({ ...readStore(), pinned: !!on });
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(!!on, 'floating');
  sendToUI('win-state', { pinned: !!on });
}

ipcMain.handle('win:getState', () => ({ pinned: isPinned(), platform: process.platform }));
ipcMain.handle('win:setPinned', (_e, on) => { setPinned(on); return isPinned(); });

function openWindow() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return true; }
  win = new BrowserWindow({
    // Always the same compact size, as the tool had on its own.
    width: 380,
    height: 600,
    minWidth: 320,
    minHeight: 420,
    backgroundColor: BG[theme],
    title: 'MT5 TP Manager',
    autoHideMenuBar: true,
    alwaysOnTop: isPinned(),
    fullscreenable: false,
    ...(IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: 13 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Closed from its own title bar: tell Ledger so the switch follows.
  win.on('closed', () => { win = null; notifyLedger({ open: false, trailing: trailCount }); });
  return true;
}

function closeWindow() {
  if (win && !win.isDestroyed()) win.close();
}

// ---------- what Ledger calls ----------
let registered = false;

// notify: how to tell Ledger's own window that the tool opened or closed.
function registerTpManager(notify) {
  if (registered) return;
  registered = true;
  if (typeof notify === 'function') notifyLedger = notify;
  const hk = registerHotkey(currentHotkey());
  if (!hk.ok) setTimeout(() => sendToUI('engine-log', `Hotkey: ${hk.error}`), 1500);
}

// The switch in Ledger's header asks for these.
ipcMain.handle('tp-open', () => { openWindow(); return { open: true, trailing: trailCount }; });
ipcMain.handle('tp-state', () => ({ open: !!(win && !win.isDestroyed()), trailing: trailCount }));

// Switching off. If the engine is trailing something, closing without a word
// would leave positions being managed with nothing on screen to show it, so
// the choice is put to the person instead.
ipcMain.handle('tp-close', async () => {
  if (trailCount > 0) {
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'warning',
      buttons: ['Stop it and close', 'Close, keep it running', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      title: 'A profit-lock is still running',
      message: `The stop-loss is being trailed on ${trailCount} position${trailCount === 1 ? '' : 's'}.`,
      detail: 'Closing the window does not stop it by itself. Stop it now, or leave it running in the background?',
    });
    if (r.response === 2) return { open: true, trailing: trailCount, cancelled: true };
    if (r.response === 0) {
      try { await request('trail_stop', {}); } catch (_) {}
      trailCount = 0;
    }
  }
  closeWindow();
  return { open: false, trailing: trailCount };
});

// Quitting Ledger kills the engine with it, so a running trail is worth a word.
// Returns true when it is fine to carry on quitting.
function tpConfirmQuit() {
  if (trailCount <= 0) return true;
  const r = dialog.showMessageBoxSync({
    type: 'warning',
    buttons: ['Quit anyway', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'A profit-lock is still running',
    message: `The stop-loss is being trailed on ${trailCount} position${trailCount === 1 ? '' : 's'}.`,
    detail: 'Quitting Ledger XAU stops it. Your stops stay where they are now, but they will no longer follow the price.',
  });
  return r === 0;
}

// Called when Ledger quits, and when the tab is closed with nothing running.
function stopTpManager() {
  if (registeredHotkey) {
    try { globalShortcut.unregister(registeredHotkey); } catch (_) {}
    registeredHotkey = '';
  }
  stopEngine();
}

// True while the Python engine is alive — Ledger asks before closing the tab,
// so a running profit-lock is never stopped without telling you.
function tpEngineRunning() {
  return !!engine;
}

// engineRequest: the Trading Cockpit talks to MT5 through this same engine,
// so both tools share one session, one connection and one mock setting.
module.exports = {
  registerTpManager, stopTpManager, tpEngineRunning, tpConfirmQuit,
  closeTpWindow: closeWindow,
  engineRequest,
  readTpSettings: readStore,
  setAccountChangeHook,
  activeAccount,
  engineIsMock: isMock,
  setTpTheme: setTheme,
  setLockFallback,
  lockHotkeyGet: currentHotkey,
  lockHotkeySet: (acc) => {
    const res = registerHotkey(acc);
    if (res.ok) writeStore({ ...readStore(), hotkey: acc });
    else registerHotkey(currentHotkey());
    return res;
  },
};
