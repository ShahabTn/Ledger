// Trading Cockpit — main-process half, as a module of Ledger XAU.
//
// A small always-on-top panel that fires market orders straight at MT5:
//   F13 → market BUY        F14 → market SELL        F15 → close every winner
//
// It owns no MT5 session of its own. Orders go through the TP Manager's Python
// engine (tp/tp-main.js), so the two tools share one connection, one terminal
// and one mock setting — two engines would mean two initialize() calls against
// the same terminal and two places that each think they know the truth.
//
// The hotkeys are global: they fire while MT5 is the front window, which is the
// whole point. They are therefore registered only while the cockpit is ARMED,
// and torn down the moment it is disarmed, closed or Ledger quits.
const { BrowserWindow, app, ipcMain, globalShortcut, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const tp = require('../tp/tp-main.js');

const IS_MAC = process.platform === 'darwin';
const HOTKEYS = { F13: 'buy', F14: 'sell', F15: 'close_wins' };

let win = null;
let armed = false;
let registered = [];
let notifyLedger = () => {};
let chain = Promise.resolve();          // orders run one after another, never overlapping

// What the window last told us the order should be. Kept here so a hotkey can
// fire without asking the renderer anything first.
let params = {
  symbol: 'XAUUSD',
  volume: 0.01,
  sl_points: null,
  tp_points: null,
  deviation: 20,
};

// ---------- settings ----------
const storePath = () => path.join(app.getPath('userData'), 'cockpit-settings.json');

function readStore() {
  try { return JSON.parse(fs.readFileSync(storePath(), 'utf8')); } catch { return {}; }
}

function writeStore(data) {
  try {
    fs.mkdirSync(path.dirname(storePath()), { recursive: true });
    fs.writeFileSync(storePath(), JSON.stringify(data, null, 2));
  } catch (_) {}
}

// Ledger's dark-mode switch drives this window too.
let theme = 'dark';
const BG = { dark: '#0f141a', light: '#ECE7DA' };

function setTheme(next) {
  theme = next === 'light' ? 'light' : 'dark';
  if (win && !win.isDestroyed()) {
    try { win.setBackgroundColor(BG[theme]); } catch (_) {}
  }
  toWin('theme', theme);
}

function isPinned() {
  const v = readStore().pinned;
  return typeof v === 'boolean' ? v : true;
}

// ---------- talking to the window ----------
function toWin(channel, payload) {
  try {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  } catch (_) {}
}

function state() {
  return { open: !!(win && !win.isDestroyed()), armed };
}

function publish() {
  const st = state();
  toWin('cockpit-state', st);
  try { notifyLedger(st); } catch (_) {}
}

// ---------- arming ----------
// Disarming can never fail: every key we hold is released, whatever happens.
function unregisterKeys() {
  for (const acc of registered) {
    try { globalShortcut.unregister(acc); } catch (_) {}
  }
  registered = [];
}

function setArmed(on) {
  const want = !!on && !!(win && !win.isDestroyed());
  if (want === armed) { publish(); return state(); }
  if (!want) {
    armed = false;
    unregisterKeys();
    publish();
    return state();
  }
  const failed = [];
  for (const [acc, side] of Object.entries(HOTKEYS)) {
    try {
      const ok = globalShortcut.register(acc, () => fire(side, 'hotkey'));
      if (ok) registered.push(acc);
      else failed.push(acc);
    } catch (_) { failed.push(acc); }
  }
  armed = true;
  if (failed.length) {
    toWin('cockpit-log', {
      level: 'warn',
      text: `${failed.join(', ')} could not be claimed — another app is holding ${failed.length === 1 ? 'it' : 'them'}. The buttons still work.`,
    });
  }
  publish();
  return state();
}

// ---------- firing ----------
function fire(side, source) {
  if (!armed && source === 'hotkey') return;          // keys are dead until armed
  chain = chain.then(async () => {
    try {
      if (side === 'close_wins') {
        const r = await tp.engineRequest('close_wins', { symbol: params.symbol }, 60000);
        toWin('cockpit-result', { side, source, ...r });
        return;
      }
      if (side === 'close_half_wins') {
        // The trail on what is left uses the TP Manager's own saved settings,
        // so both windows pull the stop along in exactly the same way.
        const st = tp.readTpSettings ? tp.readTpSettings() : {};
        const r = await tp.engineRequest('close_half_wins', {
          symbol: params.symbol,
          distance_points: Number(st.lockDistPts) > 0 ? Number(st.lockDistPts) : 2,
          trail_step_points: Number(st.lockStepPts) >= 0 ? Number(st.lockStepPts) : 5,
          too_close: st.lockTooClose || 'minimum',
          trail: true,
        }, 120000);
        toWin('cockpit-result', { side, source, ...r });
        return;
      }
      const r = await tp.engineRequest('market_order', { ...params, side }, 60000);
      toWin('cockpit-result', { side, source, ...r });
    } catch (err) {
      toWin('cockpit-result', { side, source, ok: false, error: String((err && err.message) || err) });
    }
  });
  return chain;
}

// ---------- the window ----------
function openWindow() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return true; }
  win = new BrowserWindow({
    width: 380,
    height: 560,
    minWidth: 340,
    minHeight: 420,
    backgroundColor: BG[theme],
    title: 'Trading Cockpit',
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
  // Closing the window disarms: hotkeys must never outlive what shows them.
  win.on('closed', () => {
    win = null;
    armed = false;
    unregisterKeys();
    publish();
  });
  return true;
}

function closeWindow() {
  if (win && !win.isDestroyed()) win.close();
}

// ---------- IPC: the cockpit's own window ----------
ipcMain.handle('cockpit:theme', () => theme);
ipcMain.handle('cockpit:getState', () => ({
  ...state(),
  params,
  theme,
  pinned: isPinned(),
  platform: process.platform,
  mock: tp.engineIsMock ? tp.engineIsMock() : false,
}));
ipcMain.handle('cockpit:setParams', (_e, patch) => {
  params = { ...params, ...(patch || {}) };
  return params;
});
ipcMain.handle('cockpit:setArmed', (_e, on) => setArmed(on));
ipcMain.handle('cockpit:fire', (_e, side) => fire(side, 'button'));
ipcMain.handle('cockpit:engine', (_e, cmd, p) => tp.engineRequest(cmd, p || {}));
ipcMain.handle('cockpit:setPinned', (_e, on) => {
  writeStore({ ...readStore(), pinned: !!on });
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(!!on, 'floating');
  return isPinned();
});

// ---------- IPC: Ledger's header switch ----------
ipcMain.handle('ck-open', () => { openWindow(); return state(); });
ipcMain.handle('ck-state', () => state());
ipcMain.handle('ck-close', async () => {
  // Armed means live hotkeys. Closing the window drops them, which is a bigger
  // thing than closing a panel, so it is said out loud.
  if (armed) {
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'warning',
      buttons: ['Disarm and close', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      title: 'Cockpit hotkeys are on',
      message: 'F13, F14 and F15 are live right now.',
      detail: 'Closing the window turns them off. Nothing already open on the account is touched.',
    });
    if (r.response === 1) return { ...state(), cancelled: true };
  }
  setArmed(false);
  closeWindow();
  return state();
});

// ---------- what Ledger calls ----------
let wired = false;

function registerCockpit(notify) {
  if (wired) return;
  wired = true;
  if (typeof notify === 'function') notifyLedger = notify;
}

function stopCockpit() {
  setArmed(false);
  unregisterKeys();
  closeWindow();
}

// True while the hotkeys are live — Ledger asks before quitting.
function cockpitArmed() {
  return armed;
}

// Called when the TP Manager points the shared engine at another terminal.
// The hotkeys stay bound to whatever is connected, so an armed cockpit would
// quietly start firing into the new account. Arming is deliberate; it does not
// survive a change of account.
function disarmForAccountChange(info) {
  if (!armed) return;
  setArmed(false);
  toWin('cockpit-log', {
    level: 'warn',
    text: `Account changed to #${info && info.to ? info.to : '?'} — hotkeys turned off. Turn them on again when you mean to trade it.`,
  });
}

module.exports = { registerCockpit, stopCockpit, cockpitArmed, closeCockpitWindow: closeWindow, setCockpitTheme: setTheme, disarmForAccountChange };
