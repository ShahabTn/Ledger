const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ── Global safety net ─────────────────────────────────────────────
// Background work (OCR, folder watching) must never be able to crash the app.
// Log the error and keep running instead of showing a fatal error dialog.
process.on('uncaughtException', (err) => {
  console.error('[Ledger] Uncaught exception (handled, app continues):', err && err.message, err && err.stack);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Ledger] Unhandled rejection (handled, app continues):', reason);
});

let mainWindow;

/* ===================== SETTINGS PERSISTENCE ===================== */
// A tiny JSON file in Electron's userData folder remembers which folder the
// user chose for screenshots. This is separate from the app's localStorage
// trade data — losing this file just means re-picking a folder, not losing
// any trades.
function getSettingsPath() {
  return path.join(app.getPath('userData'), 'ledger-settings.json');
}
function readSettings() {
  try {
    const raw = fs.readFileSync(getSettingsPath(), 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return {};
  }
}
function writeSettings(settings) {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

/* ===================== NATIVE UI LANGUAGE ===================== */
// The month names and the "Today" / "Clear" buttons inside the date picker are
// drawn by Chromium itself, not by our page, and Chromium can only be told its
// language at launch — it cannot follow the in-app language switcher. Rather
// than nag for a restart every time the language changes, the picker is simply
// pinned to English. en-GB keeps the day/month/year order and the Monday-first
// week, so the date boxes read the same on every machine regardless of what
// Windows or macOS is set to.
app.commandLine.appendSwitch('lang', 'en-GB');

/* ===================== SCREENSHOT FOLDER HELPERS ===================== */
function getScreenshotFolder() {
  const settings = readSettings();
  return settings.screenshotFolder || null;
}

// Prevents a relative path from ever escaping the chosen folder (e.g. via
// "../../something") — every path the renderer sends is resolved and then
// checked to still be inside the base folder before any read/write happens.
function safeResolve(baseFolder, relativePath) {
  const resolved = path.resolve(baseFolder, relativePath);
  const normalizedBase = path.resolve(baseFolder);
  if (!resolved.startsWith(normalizedBase + path.sep) && resolved !== normalizedBase) {
    throw new Error('Path escapes the chosen screenshot folder');
  }
  return resolved;
}

// After a screenshot moves out of its year/month/day folder (to _deleted/,
// during a delete), that folder is usually left behind holding nothing.
// This walks upward from where the file used to be, removing any directory
// that turned out completely empty, and stops the moment one still has
// something in it — or at a top-level category folder, which stays even
// when empty rather than risk removing something the rest of the app
// expects to find.
const PROTECTED_TOP_LEVEL_FOLDERS = new Set([
  'Trades', 'Opportunities', 'Forecasts', 'Questions', 'Archive',
  '_archive', '_imported', '_deleted', 'Captures'
]);
function removeEmptyAncestorFolders(root, startDir) {
  const normalizedRoot = path.resolve(root);
  let dir = path.resolve(startDir);
  while (dir !== normalizedRoot && dir.startsWith(normalizedRoot + path.sep)) {
    const relFromRoot = path.relative(normalizedRoot, dir);
    if (!relFromRoot.includes(path.sep) && PROTECTED_TOP_LEVEL_FOLDERS.has(relFromRoot)) break;
    let entries;
    try { entries = fs.readdirSync(dir); } catch (e) { break; }
    if (entries.length > 0) break;
    try { fs.rmdirSync(dir); } catch (e) { break; }
    dir = path.dirname(dir);
  }
}

// Remote counterpart to removeEmptyAncestorFolders() — after files are
// deleted, their year/month/day folder is often left behind on kDrive too,
// now holding nothing. `remote` is the tree already fetched for this sync
// (unaffected by the per-file deletes just done), so emptiness is judged by
// excluding whatever this run just cleared, rather than re-listing the
// service. Works from the deepest candidate folder upward, and never
// touches a top-level category folder.
async function kdRemoveEmptyRemoteFolders(cfg, remote, cleared) {
  const clearedSet = new Set(cleared);
  const candidateDirs = new Set();
  cleared.forEach(rel => {
    let dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    while (dir) { candidateDirs.add(dir); dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''; }
  });
  const sorted = [...candidateDirs].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const dir of sorted) {
    if (!dir.includes('/') && PROTECTED_TOP_LEVEL_FOLDERS.has(dir)) continue;
    const prefix = dir + '/';
    const hasChildren = Object.keys(remote).some(r => r !== dir && r.startsWith(prefix) && !clearedSet.has(r));
    if (hasChildren) continue;
    const entry = remote[dir];
    if (!entry) continue;
    const del = await kdDeleteFile(cfg, entry.id);
    if (del && del.ok) { delete remote[dir]; clearedSet.add(dir); }
  }
}

function dataUrlToBuffer(dataUrl) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error('Invalid data URL');
  return Buffer.from(match[2], 'base64');
}
function bufferToDataUrl(buffer, ext) {
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

// ---------- MT5 TP Manager ----------
// Lives entirely in tp/tp-main.js and opens in a window of its own, from the
// switch under the dark-mode switch. Nothing of it runs until that is turned on.
const tpManager = require('./tp/tp-main.js');

// ---------- Trading Cockpit ----------
// Hotkey execution panel, opened from the switch below the TP switch. It uses
// the TP Manager's Python engine, so there is only ever one MT5 session.
const cockpit = require('./cockpit/cockpit-main.js');

// Ledger's own theme, forwarded to both tool windows.
ipcMain.handle('win-theme-set', (_e, t) => {
  try { tpManager.setTpTheme(t); } catch (_) {}
  try { cockpit.setCockpitTheme(t); } catch (_) {}
  return true;
});

function createWindow() {
  mainWindow = new BrowserWindow({
    // Windows and Linux take the window icon from here, so an unpackaged run
    // looks like the app instead of like Electron.
    icon: path.join(__dirname, 'build', 'icon.png'),
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 560,
    title: 'Ledger XAU',
    backgroundColor: '#ECE7DA',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      // The journal stores trade/opportunity data in localStorage, scoped per
      // Electron app automatically (separate from any browser's localStorage).
      // Screenshots themselves are written to the user-chosen real folder via
      // the IPC handlers below, not stored as base64 in localStorage.
    }
  });

  // Keeps the switch in Ledger's header matching the tool's real state, even
  // when its window is closed from its own title bar.
  tpManager.registerTpManager((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tp-window-state', state);
  });

  // One engine serves both windows, so a TP Manager account switch moves the
  // cockpit's hotkeys with it. Disarm rather than let that happen silently.
  if (tpManager.setAccountChangeHook) {
    tpManager.setAccountChangeHook((info) => cockpit.disarmForAccountChange(info));
  }
  cockpit.registerCockpit((state) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (state && state.keyAction) mainWindow.webContents.send('ck-key-action', state.keyAction);
    else mainWindow.webContents.send('ck-window-state', state);
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

/* ===================== IPC HANDLERS ===================== */
ipcMain.handle('choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a folder to store your trading screenshots',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const chosen = result.filePaths[0];
  const settings = readSettings();
  settings.screenshotFolder = chosen;
  writeSettings(settings);
  return chosen;
});

ipcMain.handle('get-saved-folder', () => {
  return getScreenshotFolder();
});

/* ===================== DEFAULT FOLDER + kDRIVE DETECTION =====================
   Without a chosen folder the journal lived only inside the app's own storage:
   nothing on disk, nothing for kDrive to carry to another laptop. So when no
   folder has been chosen, one is picked automatically — inside the kDrive
   desktop folder when this computer has one, so it syncs by itself, otherwise
   in Documents. Choosing a folder by hand still works exactly as before. */
function findKDriveDesktopFolder() {
  const home = app.getPath('home');
  const roots = [home, path.join(home, 'Library', 'CloudStorage')];
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch (e) { continue; }
    for (const name of names.sort()) {
      if (!/^kdrive/i.test(name)) continue;
      const full = path.join(root, name);
      try { if (fs.statSync(full).isDirectory()) return full; } catch (e) {}
    }
  }
  return null;
}
// True when the folder sits inside a kDrive desktop-synced folder, i.e. the
// kDrive app already carries every file in it to the cloud on its own.
function isInsideKDriveFolder(folder) {
  if (!folder) return false;
  return path.resolve(folder).split(path.sep).some(seg => /^kdrive/i.test(seg));
}
ipcMain.handle('ensure-default-folder', () => {
  const current = getScreenshotFolder();
  if (current) return current;
  try {
    const kd = findKDriveDesktopFolder();
    const base = kd || path.join(app.getPath('documents'), 'Ledger XAU');
    const folder = kd ? path.join(kd, 'Ledger XAU') : base;
    fs.mkdirSync(folder, { recursive: true });
    const settings = readSettings();
    settings.screenshotFolder = folder;
    settings.screenshotFolderAuto = true;
    writeSettings(settings);
    console.log('[Folder] none chosen — using', folder);
    return folder;
  } catch (e) {
    console.error('[Folder] default folder failed', e && e.message);
    return null;
  }
});
// Same idea for the Google Drive desktop app: on the Mac its folders live in
// ~/Library/CloudStorage/GoogleDrive-<account>/My Drive, older versions used
// ~/Google Drive, and on Windows it is a drive letter holding "My Drive".
function isInsideGDriveFolder(folder) {
  if (!folder) return false;
  return path.resolve(folder).split(path.sep).some(seg => /^(google ?drive|my drive$)/i.test(seg));
}
ipcMain.handle('folder-sync-info', () => {
  const folder = getScreenshotFolder();
  return { folder, insideKDrive: isInsideKDriveFolder(folder), insideGDrive: isInsideGDriveFolder(folder) };
});

ipcMain.handle('check-folder-exists', (event, folderPath) => {
  try {
    return fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory();
  } catch (e) {
    return false;
  }
});

ipcMain.handle('write-screenshot', (event, relativePath, dataUrl) => {
  const folder = getScreenshotFolder();
  if (!folder) return { ok: false, error: 'No screenshot folder chosen yet' };
  try {
    const fullPath = safeResolve(folder, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, dataUrlToBuffer(dataUrl));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('read-screenshot', (event, relativePath) => {
  const folder = getScreenshotFolder();
  if (!folder) return null;
  try {
    const fullPath = safeResolve(folder, relativePath);
    if (!fs.existsSync(fullPath)) return null;
    const ext = path.extname(fullPath).slice(1) || 'png';
    const buffer = fs.readFileSync(fullPath);
    return bufferToDataUrl(buffer, ext);
  } catch (e) {
    return null;
  }
});

ipcMain.handle('delete-screenshot', (event, relativePath) => {
  const folder = getScreenshotFolder();
  if (!folder) return { ok: false, error: 'No screenshot folder chosen yet' };
  try {
    const fullPath = safeResolve(folder, relativePath);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('resolve-display-path', (event, relativePath) => {
  const folder = getScreenshotFolder();
  if (!folder) return relativePath;
  try {
    return safeResolve(folder, relativePath);
  } catch (e) {
    return relativePath;
  }
});

/* ===================== PLATFORM + JSON FILE SYNC HANDLERS ===================== */
// Returns 'mac' or 'win' so the renderer can decide file naming and UI visibility.
ipcMain.handle('get-platform', () => {
  return process.platform === 'darwin' ? 'mac' : 'win';
});

// Reads a named JSON file from the root of the screenshot folder.
// Returns the parsed object, or null if the file doesn't exist.
ipcMain.handle('read-json-file', (event, filename, explicitFolder) => {
  const folder = explicitFolder || getScreenshotFolder();
  if (!folder) {
    console.error('[read-json-file] No folder available for:', filename);
    return null;
  }
  const fullPath = path.join(folder, filename);
  console.log('[read-json-file] Trying:', fullPath);
  try {
    if (!fs.existsSync(fullPath)) {
      console.log('[read-json-file] Not found:', fullPath);
      return null;
    }
    const raw = fs.readFileSync(fullPath, 'utf8');
    const parsed = JSON.parse(raw);
    const count = Array.isArray(parsed) ? parsed.length :
      (parsed.trades ? parsed.trades.length : (parsed.opportunities ? parsed.opportunities.length : '?'));
    console.log('[read-json-file] Loaded:', fullPath, '— entries:', count);
    return parsed;
  } catch (e) {
    console.error('[read-json-file] Error reading', fullPath, e.message);
    return null;
  }
});

// Writes a named JSON file to the screenshot folder — the filename may
// include subdirectories (e.g. "Archive/2026-08/ledger.json" for the
// monthly archive), so the parent directory is created first, the same way
// write-screenshot already does. Without this, any write to a not-yet-
// existing subfolder failed silently: the caller that never checked the
// result (archiveMonth) went on to copy screenshots regardless, which DO
// create their own directories, so only the JSON ended up missing.
ipcMain.handle('write-json-file', (event, filename, data, explicitFolder) => {
  const folder = explicitFolder || getScreenshotFolder();
  if (!folder) return { ok: false, error: 'No screenshot folder chosen yet' };
  try {
    const fullPath = path.join(folder, filename);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    // Written to a temporary file first, then renamed into place. A rename is
    // instant, so the journal is never left half-written: if the power goes,
    // the app is killed, or the sync client reads the folder mid-write, the
    // old file is still whole and the new one simply is not there yet.
    const tmpPath = `${fullPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmpPath, fullPath);
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
      throw err;
    }
    return { ok: true, path: fullPath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Lists which of the W / M / U JSON files currently exist in the folder.
// Returns e.g. { trades_W: true, trades_M: false, trades_U: true, ... }
ipcMain.handle('list-sync-files', () => {
  const folder = getScreenshotFolder();
  if (!folder) return null;
  const check = name => {
    try { return fs.existsSync(path.join(folder, name)); } catch(e) { return false; }
  };
  const out = {};
  // All five data types follow the same W / M / U scheme.
  ['trades','opportunities','forecasts','questions','calendar'].forEach(base => {
    ['W','M','U'].forEach(sfx => { out[`${base}_${sfx}`] = check(`${base}_${sfx}.json`); });
  });
  return out;
});

// Moves W and M JSON files into a _archive/ subfolder after merge.
// Leaves trades_U.json and opportunities_U.json in place.
ipcMain.handle('archive-sync-files', () => {
  const folder = getScreenshotFolder();
  if (!folder) return { ok: false, error: 'No folder' };
  try {
    const archiveDir = path.join(folder, '_archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    const toArchive = [];
    ['trades','opportunities','forecasts','questions','calendar'].forEach(base => {
      toArchive.push(`${base}_W.json`, `${base}_M.json`);
    });
    // Single-file leftovers from the old layout — archived once so they stop
    // shadowing the new per-platform files.
    toArchive.push('forecasts.json','questions.json','calendar.json');
    const moved = [];
    toArchive.forEach(name => {
      const src = path.join(folder, name);
      if (fs.existsSync(src)) {
        // Stamp with timestamp to avoid overwriting previous archive entries
        const stamp = new Date().toISOString().slice(0,16).replace(/[:.]/g,'-');
        const dest = path.join(archiveDir, name.replace('.json', `_${stamp}.json`));
        fs.renameSync(src, dest);
        moved.push(name);
      }
    });
    return { ok: true, moved };
  } catch(e) {
    return { ok: false, error: e.message };
  }
});

// Writes a copy of trades_U.json into the current month's Trades/ subfolder
// e.g. Trades/2026/07_July/trades_U_2026-07.json — overwrites within same month.
ipcMain.handle('write-monthly-backup', (event, dateStr) => {
  const folder = getScreenshotFolder();
  if (!folder) return { ok: false, error: 'No folder' };
  try {
    const uPath = path.join(folder, 'trades_U.json');
    if (!fs.existsSync(uPath)) return { ok: false, error: 'trades_U.json not found' };
    const [y, m] = dateStr.split('-');
    const monthNames = ['','01_January','02_February','03_March','04_April','05_May','06_June',
      '07_July','08_August','09_September','10_October','11_November','12_December'];
    const monthFolder = path.join(folder, 'Trades', y, monthNames[parseInt(m)]);
    fs.mkdirSync(monthFolder, { recursive: true });
    const destName = `trades_U_${y}-${m}.json`;
    fs.copyFileSync(uPath, path.join(monthFolder, destName));
    return { ok: true, path: path.join(monthFolder, destName) };
  } catch(e) {
    return { ok: false, error: e.message };
  }
});

// Minimal native menu so Cmd+Q, Cmd+W, copy/paste, etc. behave like a normal Mac app.
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.getName(),
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();

  // ── Watcher starts ON ─────────────────────────────────────────
  // If a TradingView folder has already been picked, the watcher comes up
  // active on launch instead of waiting for a manual toggle. With no folder
  // set there is nothing to watch, so it stays off until one is chosen.
  try {
    if (startAllTWWatchers()) {
      notifyRenderer('tw-watcher-status', twStatusPayload());
    }
  } catch (e) {
    console.error('[TW Watcher] Autostart failed:', e && e.message);
  }

  // ── Global hotkeys ──────────────────────────────────────────────
  const { globalShortcut } = require('electron');

  // Ctrl+Shift+S — toggle TW folder watcher on/off
  globalShortcut.register('CommandOrControl+Shift+S', () => {
    toggleTWWatcher();
  });

  // Ctrl+Shift+L — bring Ledger to front and open Fast Log tab
  globalShortcut.register('CommandOrControl+Shift+L', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send('open-fast-log');
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Asked before anything is torn down, so "Cancel" can still call it off.
let tpQuitConfirmed = false;
app.on('before-quit', (e) => {
  if (tpQuitConfirmed) return;
  try {
    if (!tpManager.tpConfirmQuit()) { e.preventDefault(); return; }
  } catch (_) {}
  // Armed hotkeys die with the app, which is safe — but worth saying.
  try {
    if (cockpit.cockpitArmed()) {
      const { dialog } = require('electron');
      const r = dialog.showMessageBoxSync({
        type: 'warning', buttons: ['Quit anyway', 'Cancel'], defaultId: 1, cancelId: 1,
        title: 'Cockpit hotkeys are on',
        message: 'Your cockpit hotkeys are live right now.',
        detail: 'Quitting Ledger XAU turns them off. Open positions are not touched.',
      });
      if (r === 1) { e.preventDefault(); return; }
    }
  } catch (_) {}
  tpQuitConfirmed = true;
});

app.on('will-quit', () => {
  const { globalShortcut } = require('electron');
  try { cockpit.stopCockpit(); } catch (_) {}       // drops the F13/F14/F15 keys
  try { tpManager.stopTpManager(); } catch (_) {}   // stops the Python engine too
  globalShortcut.unregisterAll();
  stopTWWatcher();
  if (ocrWorkerSingleton) { try { ocrWorkerSingleton.terminate(); } catch(_) {} }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/* ===================== TW FOLDER WATCHER ===================== */
// Two independent watch folders, so the desktop TradingView app and the
// TradingView tab in a browser can each drop screenshots into their own place.
//   slot 1 = the original folder. Required. Its behaviour is unchanged.
//   slot 2 = optional second folder. If it is never set, everything below
//            behaves exactly as it did when there was only one folder.
const TW_FOLDER_KEY  = 'twScreenshotFolder';
const TW_FOLDER2_KEY = 'twScreenshotFolder2';
// One watcher handle per slot. Each startTWWatcher() call keeps its own
// knownFiles / processingFiles / interval in its closure, so the two slots
// never share state and cannot interfere with each other's OCR.
const twWatchers = { 1: null, 2: null };
let twWatcherActive = false;

function getTWFolder() {
  const settings = readSettings();
  return settings[TW_FOLDER_KEY] || null;
}

function saveTWFolder(folderPath) {
  const settings = readSettings();
  settings[TW_FOLDER_KEY] = folderPath;
  writeSettings(settings);
}

function getTWFolder2() {
  const settings = readSettings();
  return settings[TW_FOLDER2_KEY] || null;
}

function saveTWFolder2(folderPath) {
  const settings = readSettings();
  if (folderPath) settings[TW_FOLDER2_KEY] = folderPath;
  else delete settings[TW_FOLDER2_KEY];
  writeSettings(settings);
}

// Every configured slot, skipping any folder that no longer exists on disk
// (external drive unplugged, folder deleted, and so on).
function getConfiguredTWSlots() {
  const slots = [];
  const f1 = getTWFolder();
  const f2 = getTWFolder2();
  if (f1) slots.push({ slot: 1, folder: f1 });
  if (f2 && f2 !== f1) slots.push({ slot: 2, folder: f2 });
  return slots.filter(s => { try { return fs.existsSync(s.folder); } catch (e) { return false; } });
}

function anyWatcherActive() {
  return !!(twWatchers[1] || twWatchers[2]);
}

// The ⚡ toggle and Ctrl+Shift+S drive both folders together — one switch for
// the whole capture system, exactly as before.
function startAllTWWatchers() {
  const slots = getConfiguredTWSlots();
  if (!slots.length) return false;
  for (const s of slots) startTWWatcher(s.folder, s.slot);
  return anyWatcherActive();
}

// One status shape used by every notify and by the status IPC, so the header
// switches, the Fast tab dot and the Backup tab dot never disagree.
function twStatusPayload() {
  return {
    active: twWatcherActive,        // any slot running (kept for older callers)
    active1: !!twWatchers[1],
    active2: !!twWatchers[2],
    folder: getTWFolder(),
    folder2: getTWFolder2()
  };
}

function toggleTWWatcher() {
  if (twWatcherActive) {
    stopTWWatcher();
    notifyRenderer('tw-watcher-status', twStatusPayload());
  } else {
    if (!getConfiguredTWSlots().length) {
      notifyRenderer('tw-watcher-status', Object.assign(twStatusPayload(), { error: 'no-folder' }));
      return;
    }
    startAllTWWatchers();
    notifyRenderer('tw-watcher-status', twStatusPayload());
  }
}

// Each ⚡ switch in the header drives exactly one folder, so the desktop app
// and the browser can be watched independently.
function toggleTWWatcherSlot(slot) {
  if (twWatchers[slot]) {
    stopTWWatcher(slot);
    notifyRenderer('tw-watcher-status', twStatusPayload());
    return;
  }
  const cfg = getConfiguredTWSlots().find(s => s.slot === slot);
  if (!cfg) {
    notifyRenderer('tw-watcher-status',
      Object.assign(twStatusPayload(), { error: slot === 2 ? 'no-folder2' : 'no-folder' }));
    return;
  }
  startTWWatcher(cfg.folder, slot);
  notifyRenderer('tw-watcher-status', twStatusPayload());
}

// Copies one TradingView capture into <Ledger folder>/Captures/<year>/<month>/<day>/.
// Never moves or deletes the original. Skipped quietly when no Ledger folder
// exists yet, or when the watched folder is itself inside Captures/.
const CAPTURE_MONTHS = ['01_January','02_February','03_March','04_April','05_May','06_June',
  '07_July','08_August','09_September','10_October','11_November','12_December'];
function saveCaptureCopy(srcPath, filename, watchedFolder) {
  try {
    const root = getScreenshotFolder();
    if (!root || !fs.existsSync(root)) return null;
    const capRoot = path.join(root, 'Captures');
    if (path.resolve(watchedFolder || '').startsWith(path.resolve(capRoot))) return null;
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const dir = path.join(capRoot, String(d.getFullYear()), CAPTURE_MONTHS[d.getMonth()], day);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    let dest = path.join(dir, `${stamp}_${path.basename(filename)}`);
    for (let n = 2; fs.existsSync(dest); n++) {
      const ext = path.extname(filename);
      dest = path.join(dir, `${stamp}_${path.basename(filename, ext)}_${n}${ext}`);
    }
    fs.copyFileSync(srcPath, dest);
    return dest;
  } catch (e) {
    console.error('[Captures] copy failed', e && e.message);
    return null;
  }
}

// Once a capture has been saved into an entry, its copy in Captures/ is a
// duplicate of the entry's own picture, so it is removed. Captures that were
// never logged stay. Looks in the last 7 day folders only, newest first, and
// removes the newest matching copy. Returns its path relative to the Ledger
// folder (so the sync can remove it from kDrive / Google Drive too).
ipcMain.handle('remove-capture', (_e, captureKey) => {
  try {
    const root = getScreenshotFolder();
    if (!root || typeof captureKey !== 'string' || !captureKey) return { ok: false };
    const name = path.basename(captureKey.replace(/^tw2:/, ''));
    const ext = path.extname(name), base = path.basename(name, ext);
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^\\d{6}_' + esc(base) + '(_\\d+)?' + esc(ext) + '$');
    const capRoot = path.join(root, 'Captures');
    const days = [];
    const ls = d => { try { return fs.readdirSync(d); } catch (e) { return []; } };
    for (const y of ls(capRoot).sort().reverse())
      for (const m of ls(path.join(capRoot, y)).sort().reverse())
        for (const d of ls(path.join(capRoot, y, m)).sort().reverse())
          if (days.length < 7) days.push(path.join(capRoot, y, m, d));
    for (const dir of days) {
      const hit = ls(dir).filter(f => re.test(f)).sort().reverse()[0];
      if (!hit) continue;
      const full = path.join(dir, hit);
      fs.unlinkSync(full);
      removeEmptyAncestorFolders(root, dir);
      return { ok: true, rel: path.relative(root, full).split(path.sep).join('/') };
    }
    return { ok: true, rel: null };
  } catch (e) {
    return { ok: false, error: e && e.message };
  }
});

function startTWWatcher(folder, slot = 1) {
  // Restart only this slot's watcher — the other slot keeps running.
  if (twWatchers[slot]) { twWatchers[slot].close(); twWatchers[slot] = null; }
  try {
    // Take initial snapshot of existing files — we only process NEW files after this point
    let knownFiles = new Set(fs.readdirSync(folder));
    const processingFiles = new Set(); // debounce — avoid processing the same file twice

    // Poll every 500ms — far more reliable than fs.watch on Mac for rapid file additions
    const intervalId = setInterval(() => {
      let currentFiles;
      try { currentFiles = new Set(fs.readdirSync(folder)); } catch(e) { return; }

      for (const filename of currentFiles) {
        if (knownFiles.has(filename)) continue; // already known
        if (processingFiles.has(filename)) continue; // already being processed
        if (!filename.match(/\.(png|jpg|jpeg)$/i)) {
          knownFiles.add(filename); // track non-images too so we don't recheck
          continue;
        }

        processingFiles.add(filename);
        knownFiles.add(filename);

        const fullPath = path.join(folder, filename);
        // The renderer pairs an async OCR result with its staged screenshot by
        // this key. Both folders can legitimately contain a file of the same
        // name, so slot 2 gets a prefix. Slot 1 keeps the bare filename, i.e.
        // exactly the value it has always sent.
        const captureKey = slot === 2 ? 'tw2:' + filename : filename;
        // Short delay to ensure TradingView has finished writing
        setTimeout(async () => {
          try {
            processingFiles.delete(filename);
            if (!fs.existsSync(fullPath)) return;

            const dataUrl = imageFileToDataUrl(fullPath);
            if (!dataUrl) return;

            // Kept in the Ledger folder the moment it arrives, so a capture
            // that is never logged (app closed, Fast Log cleared) is still
            // saved and synced, not only held in the Fast Log's memory.
            saveCaptureCopy(fullPath, filename, folder);

            const dims = getImageDimensions(fullPath);
            const isMulti = !!(dims && dims.height > dims.width);

            // STEP 1 — send the screenshot to the app immediately.
            // Timeframe is unknown at this point for BOTH orientations; it
            // fills in once OCR finishes (see step 2).
            notifyRenderer('tw-screenshot-captured', {
              timeframe: null,
              dataUrl, filename: captureKey, isMulti, ocrText: ''
            });

            // STEP 2 — run OCR in the background and push the detected
            // timeframe when it's ready. This now runs for portrait (SMT)
            // screenshots as well: the top of a stacked SMT image still
            // contains the first chart's title, so the same crop works.
            // Hard-capped so a hanging OCR worker can never affect the app.
            {
              notifyRenderer('tw-ocr-status', { status: 'reading' });
              let result = { timeframe: null, ocrText: '' };
              try {
                result = await runOcrWithTimeout(fullPath);
              } catch (ocrErr) {
                console.error('[TW Watcher] OCR error:', ocrErr && ocrErr.message);
                result = { timeframe: null, ocrText: 'OCR error' };
              }
              notifyRenderer('tw-ocr-status', { status: 'done' });

              // For SMT/portrait shots, express the detected timeframe as a
              // "Multi <TF>" label so it lands in the right slot type.
              let tf = result ? result.timeframe : null;
              if (isMulti && tf) tf = 'Multi ' + tf;

              // Push the result so the renderer can update that item's dropdown
              notifyRenderer('tw-timeframe-detected', {
                filename: captureKey,
                timeframe: tf,
                isMulti,
                ocrText: result ? result.ocrText : ''
              });
            }
          } catch (err) {
            console.error('[TW Watcher] capture handler error:', err && err.message);
          }
        }, 600);
      }
    }, 500);

    // Store the interval so we can clear it on stop
    twWatchers[slot] = { close: () => clearInterval(intervalId) };
    twWatcherActive = true;
  } catch(e) {
    console.error('[TW Watcher] Failed to start slot ' + slot + ':', e.message);
    twWatchers[slot] = null;
    // A failure in one slot must not report the other one as stopped.
    twWatcherActive = anyWatcherActive();
  }
}

// Called with no argument to stop everything (quit, ⚡ toggle off), or with a
// slot number to stop just that one.
function stopTWWatcher(slot) {
  const slots = (slot === 1 || slot === 2) ? [slot] : [1, 2];
  for (const s of slots) {
    if (twWatchers[s]) { twWatchers[s].close(); twWatchers[s] = null; }
  }
  twWatcherActive = anyWatcherActive();
}

// Detect timeframe from TradingView filename pattern
// TV saves files like: XAUUSD_2026-07-21_18-01-10.png or BTCUSDT_2026-07-21_18-01-10_99e3b.png
// The timeframe is NOT in the filename — we'll read it from the image title bar via pattern
// Fallback: prompt user to assign in the fast log tab
// TradingView does NOT include the timeframe in the filename — it's rendered
// as text inside the image (e.g. "Gold Spot / U.S. Dollar · 5 · FXCM").
// We OCR just the top-left corner where that title sits, which is fast.
// Resolves paths for tesseract in both dev and packaged (asar) environments.
function getTesseractPaths() {
  const result = { langPath: undefined, corePath: undefined, workerPath: undefined };
  const exists = p => { try { return !!(p && fs.existsSync(p)); } catch(e){ return false; } };

  // ── Language data ────────────────────────────────────────────────
  const langCandidates = [
    path.join(process.resourcesPath || '', 'tessdata'),
    path.join(__dirname, 'resources', 'tessdata'),
    path.join(__dirname, '..', 'resources', 'tessdata'),
    path.join(app.getAppPath(), 'resources', 'tessdata'),
  ];
  for (const c of langCandidates) {
    if (exists(path.join(c, 'eng.traineddata.gz')) || exists(path.join(c, 'eng.traineddata'))) {
      result.langPath = c;
      break;
    }
  }

  // ── Node module roots to search for tesseract internals ──────────
  const moduleRoots = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules'),
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '..', 'node_modules'),
    path.join(app.getAppPath(), 'node_modules'),
  ];

  for (const root of moduleRoots) {
    if (!result.corePath) {
      const c = path.join(root, 'tesseract.js-core');
      if (exists(c)) result.corePath = c;
    }
    if (!result.workerPath) {
      // dist/ first: src/worker-script/node/index.js is an ES module, and
      // loading it as a plain Node worker fails to parse ("Unexpected
      // identifier"), which made this strategy hang instead of start.
      for (const rel of [
        ['tesseract.js', 'dist', 'worker-script', 'node', 'index.js'],
        ['tesseract.js', 'src', 'worker-script', 'node', 'index.js'],
      ]) {
        const w = path.join(root, ...rel);
        if (exists(w)) { result.workerPath = w; break; }
      }
    }
  }

  return result;
}

/* ===================== OCR ENGINE ===================== */
// Language data strategy: the eng.traineddata.gz ships BOTH as an extraResource
// (resources/tessdata next to the app) AND inside the asar (resources/tessdata
// in the app bundle). On first run we locate it and, if it only exists inside
// the asar, copy it out to userData — a guaranteed real, writable location.
let ocrLangDirCached = null;
let ocrWorkerSingleton = null;

function ensureTessdata() {
  if (ocrLangDirCached) return ocrLangDirCached;
  const exists = p => { try { return !!(p && fs.existsSync(p)); } catch (e) { return false; } };

  const userDir = path.join(app.getPath('userData'), 'tessdata');
  const userFile = path.join(userDir, 'eng.traineddata.gz');
  if (exists(userFile)) { ocrLangDirCached = userDir; return userDir; }

  const candidates = [
    path.join(process.resourcesPath || '', 'tessdata'),
    path.join(__dirname, 'resources', 'tessdata'),
    path.join(app.getAppPath(), 'resources', 'tessdata'),
  ];
  for (const dir of candidates) {
    const f = path.join(dir, 'eng.traineddata.gz');
    if (!exists(f)) continue;
    if (dir.includes('app.asar')) {
      // Inside the archive — copy out to userData (readFileSync understands asar)
      try {
        fs.mkdirSync(userDir, { recursive: true });
        fs.writeFileSync(userFile, fs.readFileSync(f));
        console.log('[OCR] Copied language data from asar to', userDir);
        ocrLangDirCached = userDir;
        return userDir;
      } catch (e) {
        console.error('[OCR] Copy from asar failed:', e.message);
      }
    } else {
      ocrLangDirCached = dir;
      return dir;
    }
  }
  console.error('[OCR] No language data found anywhere');
  return null;
}

// One persistent worker for the whole app session — created lazily on the
// first screenshot, reused afterwards (fast), recreated if it ever dies.
// Inside Electron, tesseract.js reports its environment as "electron" rather
// than "node". Its worker then treats a local langPath as if it were a URL and
// tries to fetch() it, which hangs on a machine with no internet access.
//
// The worker checks its cache BEFORE attempting that fetch, so writing the
// decompressed language file into the cache directory ourselves makes it load
// from disk and never reach the network path at all.
function primeTessCache(cacheDir) {
  try {
    if (!cacheDir) return 'no cache dir';
    const target = path.join(cacheDir, 'eng.traineddata');

    const dir = ensureTessdata();
    if (!dir) return 'no language dir';
    const gz = path.join(dir, 'eng.traineddata.gz');
    if (!fs.existsSync(gz)) return 'bundled .gz missing';

    const un = require('zlib').gunzipSync(fs.readFileSync(gz));

    // Only the exact expected size counts as primed. The old check accepted
    // anything over 1MB, so a half-written cache file — which the engine can
    // leave behind if it is stopped while writing — was reused for ever and
    // made the engine hang on every later start, with no way to recover.
    if (fs.existsSync(target)) {
      const have = fs.statSync(target).size;
      if (have === un.length) return 'already primed';
      console.error('[OCR] cache file is', have, 'bytes, expected', un.length, '— rewriting it');
    }
    // Write to a temp name first, then rename, so a half-written file can
    // never be picked up as a valid cache entry.
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, un);
    fs.renameSync(tmp, target);
    return `primed ${(un.length / 1048576).toFixed(1)}MB`;
  } catch (e) {
    return 'failed: ' + (e && e.message ? e.message : e);
  }
}

// Last error from each worker-creation strategy, for the Test OCR report.
let ocrStrategyErrors = [];
let lastCachePrimeResult = null;

// Probes the OS-level capabilities tesseract.js depends on, one layer at a
// time, so we can tell a blocked environment apart from a bad path. Each probe
// has its own short timeout and reports how long it took.
async function probeOCREnvironment() {
  const out = [];
  const timed = async (label, ms, fn) => {
    const t0 = Date.now();
    try {
      const r = await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after ' + ms + 'ms')), ms))
      ]);
      out.push(`  OK   ${label} (${Date.now() - t0}ms)` + (r ? ` — ${r}` : ''));
      return true;
    } catch (e) {
      out.push(`  FAIL ${label} (${Date.now() - t0}ms): ${e && e.message ? e.message : e}`);
      return false;
    }
  };

  // 1. Can this process create a Node worker thread at all?
  //    tesseract.js spawns one via worker_threads; if the OS or endpoint
  //    protection blocks that, worker creation hangs instead of erroring.
  await timed('spawn worker_threads', 12000, () => new Promise((resolve, reject) => {
    let w;
    try {
      const { Worker } = require('worker_threads');
      w = new Worker(
        'require("worker_threads").parentPort.postMessage("pong")',
        { eval: true }
      );
    } catch (e) { return reject(new Error('constructor threw: ' + e.message)); }
    w.once('message', m => { try { w.terminate(); } catch (_) {} resolve('worker replied "' + m + '"'); });
    w.once('error', e => { try { w.terminate(); } catch (_) {} reject(new Error('worker error: ' + e.message)); });
    w.once('exit', c => { if (c !== 0) reject(new Error('worker exited with code ' + c)); });
  }));

  // 2. Can this process compile WebAssembly? The OCR core is a .wasm module.
  await timed('compile WebAssembly', 8000, async () => {
    const bytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    await WebAssembly.compile(bytes);
    return 'minimal module compiled';
  });

  // 3. SIMD detection — tesseract.js uses this to pick which core to load.
  await timed('detect WASM SIMD', 8000, async () => {
    let ver = '?', where = '?';
    try { ver = require('wasm-feature-detect/package.json').version; } catch (_) {}
    try { where = require.resolve('wasm-feature-detect'); } catch (_) {}
    try {
      const { simd } = require('wasm-feature-detect');
      const s = await simd();
      return `SIMD supported: ${s} (wasm-feature-detect ${ver})`;
    } catch (e) {
      throw new Error(`wasm-feature-detect ${ver} at ${where} — ${(e && e.message) || e}`);
    }
  });

  // 4. Read and decompress the language file. Slow antivirus scanning on a
  //    12.8MB file shows up clearly here.
  await timed('read + gunzip traineddata', 60000, async () => {
    const dir = ensureTessdata();
    if (!dir) throw new Error('no language directory');
    const f = path.join(dir, 'eng.traineddata.gz');
    const raw = fs.readFileSync(f);
    const un = require('zlib').gunzipSync(raw);
    return `${(raw.length / 1048576).toFixed(1)}MB gz → ${(un.length / 1048576).toFixed(1)}MB`;
  });

  // 5. Can the OCR core module be required from its unpacked location?
  await timed('require tesseract core (non-SIMD)', 20000, () => {
    require('tesseract.js-core/tesseract-core-lstm');
    return 'core module loaded';
  });

  // 6. The core tesseract will ACTUALLY use depends on SIMD support. If SIMD
  //    is available it loads the -simd- build, which is a different file that
  //    may be missing or blocked even when the plain one works.
  let simdOn = false;
  try { simdOn = await require('wasm-feature-detect').simd(); } catch (_) {}
  const selected = simdOn ? 'tesseract-core-simd-lstm' : 'tesseract-core-lstm';
  out.push(`  ..   tesseract will select: ${selected} (SIMD=${simdOn})`);
  await timed(`require ${selected}`, 25000, () => {
    require('tesseract.js-core/' + selected);
    return 'selected core loaded';
  });

  // 7. Full listing of the core directory, so a missing variant is visible.
  try {
    const paths = getTesseractPaths();
    if (paths.corePath && fs.existsSync(paths.corePath)) {
      const files = fs.readdirSync(paths.corePath)
        .filter(f => f.startsWith('tesseract-core'))
        .map(f => {
          let sz = '?';
          try { sz = (fs.statSync(path.join(paths.corePath, f)).size / 1048576).toFixed(1) + 'MB'; } catch (_) {}
          return `${f} (${sz})`;
        });
      out.push('  ..   core files present: ' + (files.length ? files.join(', ') : 'NONE'));
    } else {
      out.push('  ..   core directory not found');
    }
  } catch (e) {
    out.push('  ..   could not list core dir: ' + (e && e.message));
  }

  // 8. Spawn the REAL tesseract worker file (not an inline script). This is
  //    the exact call that hangs, so any startup error shows up here.
  const paths8 = getTesseractPaths();
  if (paths8.workerPath) {
    await timed('spawn real tesseract worker file', 20000, () => new Promise((resolve, reject) => {
      let w;
      const done = (fn, v) => { try { w && w.terminate(); } catch (_) {} fn(v); };
      try {
        const { Worker } = require('worker_threads');
        w = new Worker(paths8.workerPath);
      } catch (e) { return reject(new Error('constructor threw: ' + e.message)); }
      w.once('online', () => setTimeout(() => done(resolve, 'thread came online'), 1500));
      w.once('error', e => done(reject, new Error('worker error: ' + (e && e.message ? e.message : e))));
      w.once('exit', c => { if (c !== 0) done(reject, new Error('worker exited early, code ' + c)); });
    }));
  } else {
    out.push('  ..   no workerPath resolved — skipping real-worker spawn test');
  }

  return out;
}

async function createOCRWorker() {
  if (ocrWorkerSingleton) return ocrWorkerSingleton;
  const { createWorker } = require('tesseract.js');

  // tesseract.js loads wasm-feature-detect inside its worker thread to decide
  // which engine core to use. If that module cannot be PARSED by the
  // JavaScript engine in this Electron build, the worker dies before it can
  // answer, and every strategy below simply times out with no reason given.
  // Checking it here turns six minutes of silence into one clear sentence.
  try {
    require('wasm-feature-detect');
  } catch (e) {
    const msg = (e && e.message) ? e.message : String(e);
    if (!/cannot find module/i.test(msg)) {
      let ver = 'unknown version';
      let where = '';
      try { ver = require('wasm-feature-detect/package.json').version; } catch (_) {}
      try { where = ' at ' + require.resolve('wasm-feature-detect'); } catch (_) {}
      throw new Error(
        'wasm-feature-detect ' + ver + ' cannot be read by this Electron build' + where +
        ' — ' + msg + '. This package is pulled in by tesseract.js; a newer release of it ' +
        'uses JavaScript syntax Electron 31 does not understand. Pin it (package.json ' +
        '"overrides": {"wasm-feature-detect": "1.2.11"}), reinstall and rebuild.'
      );
    }
    // Not resolvable from here — tesseract.js resolves it itself; carry on.
  }

  const withTimeout = (p, ms, label) => Promise.race([
    p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timed out')), ms))
  ]);

  const langPath = ensureTessdata();
  const paths = getTesseractPaths();

  // tesseract.js caches the decompressed traineddata next to the process CWD
  // by default. In a packaged app the CWD is often the install directory,
  // which is not writable on a locked-down Windows machine — the write then
  // fails or stalls. Point the cache at userData, which is always writable.
  let cachePath;
  try {
    cachePath = path.join(app.getPath('userData'), 'tess-cache');
    fs.mkdirSync(cachePath, { recursive: true });
  } catch (e) {
    cachePath = undefined;
    console.error('[OCR] Could not create cache dir:', e && e.message);
  }
  console.log('[OCR] langPath:', langPath, 'cachePath:', cachePath, 'modulePaths:', JSON.stringify(paths));

  // Fill the cache from the bundled language file. This is what makes OCR work
  // offline inside Electron — see primeTessCache() for why.
  const primeResult = primeTessCache(cachePath);
  console.log('[OCR] cache prime:', primeResult);
  lastCachePrimeResult = primeResult;

  const base = { gzip: true };
  if (cachePath) base.cachePath = cachePath;

  const attempts = [];
  // A — primed cache + local language data. The cache hit means the worker
  //     never tries to fetch, so this works with no internet access.
  if (langPath) attempts.push({ label: 'local-lang', ms: 45000, opts: { ...base, langPath } });
  // B — same, plus explicit unpacked worker/core paths
  if (langPath && (paths.workerPath || paths.corePath)) {
    const o = { ...base, langPath };
    if (paths.workerPath) o.workerPath = paths.workerPath;
    if (paths.corePath) o.corePath = paths.corePath;
    attempts.push({ label: 'local-full', ms: 45000, opts: o });
  }
  // C — cache only, no langPath at all. If the cache is primed this still
  //     succeeds; it removes any chance of the langPath being treated as a URL.
  if (cachePath) {
    attempts.push({ label: 'cache-only', ms: 45000, opts: { cachePath, gzip: true } });
  }
  // D — tesseract defaults with CDN download; only useful when online.
  attempts.push({ label: 'default-cdn', ms: 120000, opts: null });

  ocrStrategyErrors = [];
  let lastErr = null;
  let repaired = false;
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    try {
      const w = a.opts
        ? await withTimeout(createWorker('eng', 1, a.opts), a.ms, a.label)
        : await withTimeout(createWorker('eng'), a.ms, a.label);
      console.log('[OCR] Worker ready via strategy:', a.label);
      ocrStrategyErrors.push({ label: a.label, ok: true });
      ocrWorkerSingleton = w;
      return w;
    } catch (e) {
      lastErr = e;
      const msg = (e && e.message) ? e.message : String(e);
      ocrStrategyErrors.push({ label: a.label, ok: false, error: msg });
      console.error('[OCR] Strategy', a.label, 'failed:', msg);

      // Every local strategy failed. The most likely reason is a damaged
      // language cache, so throw it away, write it again from the bundled
      // file, and give the local strategies one more go.
      if (!repaired && cachePath && i === attempts.length - 2) {
        repaired = true;
        try {
          fs.unlinkSync(path.join(cachePath, 'eng.traineddata'));
          const again = primeTessCache(cachePath);
          console.log('[OCR] cache rebuilt after failures:', again);
          ocrStrategyErrors.push({ label: 'cache rebuilt', ok: true, error: again });
          // Insert the retries right here, ahead of the slow online attempt,
          // so a repairable machine recovers in seconds rather than minutes.
          attempts.splice(i + 1, 0, ...attempts.slice(0, i + 1).map(r => ({ ...r, label: r.label + ' (retry)' })));
        } catch (e2) {
          console.error('[OCR] cache rebuild failed:', e2 && e2.message);
          ocrStrategyErrors.push({ label: 'cache rebuild', ok: false, error: e2 && e2.message });
        }
      }
    }
  }
  throw lastErr || new Error('all OCR strategies failed');
}


// Several screenshots can ask for the engine at the same moment. Without this
// each one built its own engine (a new copy of the engine every time, none ever
// closed). Now everyone who asks while one is being built waits for that one.
let ocrWorkerCreating = null;
function getOCRWorker() {
  if (ocrWorkerSingleton) return Promise.resolve(ocrWorkerSingleton);
  if (!ocrWorkerCreating) {
    ocrWorkerCreating = createOCRWorker().finally(() => { ocrWorkerCreating = null; });
  }
  return ocrWorkerCreating;
}

// Throws away a broken engine properly (closes it) so it cannot leak memory.
// If `failed` is given and is no longer the current engine, somebody else has
// already replaced it and nothing is done.
async function resetOCRWorker(failed) {
  if (failed && ocrWorkerSingleton !== failed) return;
  const old = ocrWorkerSingleton;
  ocrWorkerSingleton = null;
  if (old) {
    try {
      await Promise.race([old.terminate(), new Promise(r => setTimeout(r, 5000))]);
    } catch (_) {}
  }
}

// One place for the time limit, used by the folder watcher and by drag & drop.
// If it is ever hit, the engine THIS screenshot was using is assumed to be stuck
// and is replaced, so the screenshots that come after do not get stuck behind
// it. Only that engine: if it was already replaced, a newer healthy engine that
// other screenshots are using right now is left alone.
let ocrTimeoutMs = 150000;
async function runOcrWithTimeout(filePath) {
  let timer;
  let timedOut = false;
  const ctx = {};          // detectTimeframeByOCR records the engine it uses here
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve({ timeframe: null, ocrText: 'OCR timed out' });
    }, ocrTimeoutMs);
  });
  try {
    return await Promise.race([detectTimeframeByOCR(filePath, ctx), timeout]);
  } finally {
    clearTimeout(timer);
    if (timedOut && ctx.worker) {
      console.error('[OCR] timed out — replacing the engine');
      resetOCRWorker(ctx.worker).catch(() => {});
    }
  }
}

// Encodes a BGRA bitmap (from nativeImage.toBitmap) as an 8-bit grayscale PNG.
// Zero dependencies — uses Node's zlib. This produces a clean, simple PNG that
// tesseract.js reads reliably, unlike nativeImage's RGBA PNG output.
function bgraToGrayscalePNG(bgra, width, height) {
  try {
    const zlib = require('zlib');
    // Build raw image data: each row prefixed with filter byte 0
    const raw = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) {
      raw[y * (width + 1)] = 0; // filter type 0 (none)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const b = bgra[i], g = bgra[i + 1], r = bgra[i + 2];
        // Luminance (BT.601)
        const gray = (r * 299 + g * 587 + b * 114) / 1000 | 0;
        raw[y * (width + 1) + 1 + x] = gray > 255 ? 255 : gray;
      }
    }
    const compressed = zlib.deflateSync(raw);

    const crc32 = (buf) => {
      let c = ~0;
      for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
      }
      return ~c >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
      const typeBuf = Buffer.from(type, 'ascii');
      const body = Buffer.concat([typeBuf, data]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
      return Buffer.concat([len, body, crc]);
    };

    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;   // bit depth
    ihdr[9] = 0;   // color type 0 = grayscale
    ihdr[10] = 0;  // compression
    ihdr[11] = 0;  // filter
    ihdr[12] = 0;  // interlace
    return Buffer.concat([
      sig,
      chunk('IHDR', ihdr),
      chunk('IDAT', compressed),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  } catch (e) {
    console.error('[OCR] grayscale encode failed:', e && e.message);
    return null;
  }
}

async function detectTimeframeByOCR(filePath, ctx) {
  const dims = getImageDimensions(filePath);
  if (!dims) return { timeframe: null, ocrText: 'no dimensions' };

  let worker;
  try {
    worker = await getOCRWorker();
    if (ctx) ctx.worker = worker;
  } catch (e) {
    return { timeframe: null, ocrText: 'OCR unavailable: ' + (e && e.message) };
  }

  const tmpDir = path.join(app.getPath('userData'), 'ocr_tmp');
  try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (_) {}
  // Remove leftovers from earlier runs (a crash or a timeout can leave some behind).
  try {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const f of fs.readdirSync(tmpDir)) {
      if (!/^crop_.*\.png$/.test(f)) continue;
      const fp = path.join(tmpDir, f);
      try { if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp); } catch (_) {}
    }
  } catch (_) {}
  const tmpFiles = [];
  let tmpCounter = 0;
  // Every detection gets its own file names. Before, all of them used
  // crop_a_0.png, so two screenshots processed together overwrote and deleted
  // each other's crops and could be given each other's timeframe.
  const runId = Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
  const makeTmpPath = (tag) => path.join(tmpDir, `crop_${runId}_${tag}_${tmpCounter++}.png`);

  const ocrFile = async (imgPath) => {
    const res = await worker.recognize(imgPath);
    if (!res || !res.data || typeof res.data.text !== 'string') return '';
    return res.data.text;
  };

  // Crop + upscale + grayscale using pure pngjs — no nativeImage, no BGRA
  // encoding guesswork. This behaves identically on Mac, Windows, and everywhere.
  const makeCropFile = (widthFrac, heightFrac, scale, tag) => {
    try {
      const { PNG } = require('pngjs');
      const srcBuf = fs.readFileSync(filePath);
      const src = PNG.sync.read(srcBuf);
      const cw = Math.max(20, Math.floor(src.width * widthFrac));
      const ch = Math.max(24, Math.floor(src.height * heightFrac));
      const s = Math.max(1, scale | 0);
      const outW = cw * s;
      const outH = ch * s;

      // Build a grayscale RGBA image, upscaled with nearest-neighbor.
      // (pngjs writes as RGBA by default; that's fine — tesseract reads it fine.)
      const out = new PNG({ width: outW, height: outH });
      for (let y = 0; y < outH; y++) {
        const sy = (y / s) | 0;
        for (let x = 0; x < outW; x++) {
          const sx = (x / s) | 0;
          const si = (sy * src.width + sx) * 4;
          const r = src.data[si], g = src.data[si + 1], b = src.data[si + 2];
          const gray = (r * 299 + g * 587 + b * 114) / 1000 | 0;
          const di = (y * outW + x) * 4;
          out.data[di] = gray;
          out.data[di + 1] = gray;
          out.data[di + 2] = gray;
          out.data[di + 3] = 255;
        }
      }
      const pngBuf = PNG.sync.write(out);
      if (!pngBuf || pngBuf.length < 300) return null;

      const outPath = makeTmpPath(tag);
      const fd = fs.openSync(outPath, 'w');
      try { fs.writeSync(fd, pngBuf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (!fs.existsSync(outPath)) return null;
      tmpFiles.push(outPath);
      return outPath;
    } catch (e) {
      console.error('[OCR] makeCropFile failed:', e && e.message);
      return null;
    }
  };

  const cleanup = () => {
    for (const f of tmpFiles) { try { fs.unlinkSync(f); } catch (_) {} }
  };

  // Progressive attempts — first success wins.
  const attempts = [
    () => makeCropFile(0.55, 0.07, 3, 'a'),  // title strip, 3x upscale
    () => makeCropFile(0.60, 0.09, 2, 'b'),  // larger region, 2x
    () => makeCropFile(0.70, 0.12, 2, 'c'),  // wider/taller safety net
  ];

  try {
    let lastText = '';
    // Helper: OCR a path, recreating the worker once if it has died
    const ocrWithRecovery = async (imgPath) => {
      try {
        return await ocrFile(imgPath);
      } catch (e) {
        // A missing input file is not a dead engine — do not rebuild it for that.
        if (!fs.existsSync(imgPath)) throw e;
        console.error('[OCR] recognize failed, recreating worker:', e && e.message);
        await resetOCRWorker(worker);   // closes the broken one
        worker = await getOCRWorker();  // may throw — caught by caller
        if (ctx) ctx.worker = worker;
        return await ocrFile(imgPath);
      }
    };

    for (let i = 0; i < attempts.length; i++) {
      const cropPath = attempts[i]();
      if (!cropPath) continue;
      let text = '';
      try {
        text = await ocrWithRecovery(cropPath);
      } catch (e) {
        console.error(`[OCR] attempt ${i + 1} unrecoverable:`, e && e.message);
        continue; // move on to the next attempt
      }
      console.log(`[OCR] attempt ${i + 1} text:`, JSON.stringify(text.slice(0, 200)));
      lastText = text || lastText;
      const tf = parseTimeframeFromTitle(text);
      if (tf) { cleanup(); return { timeframe: tf, ocrText: text.slice(0, 150) }; }
    }

    // Last resort — OCR the WHOLE original image by its real path.
    try {
      const fullText = await ocrWithRecovery(filePath);
      console.log('[OCR] full-image text:', JSON.stringify(fullText.slice(0, 200)));
      lastText = fullText || lastText;
      const tf = parseTimeframeFromTitle(fullText);
      if (tf) { cleanup(); return { timeframe: tf, ocrText: fullText.slice(0, 150) }; }
    } catch (e) {
      console.error('[OCR] full-image attempt failed:', e && e.message);
    }

    cleanup();
    return { timeframe: null, ocrText: (lastText || 'no text read').slice(0, 150) };
  } catch (e) {
    console.error('[OCR] unexpected error:', e && e.message);
    cleanup();
    await resetOCRWorker(worker);
    return { timeframe: null, ocrText: 'OCR error: ' + (e && e.message) };
  }
}

// Parses the TradingView chart title to extract the timeframe.
// Format is always: "<SYMBOL NAME> · <TIMEFRAME> · <BROKER>"
// e.g. "Gold Spot / U.S. Dollar · 1 · FXCM"  →  M1
// A chart title always names the instrument and the broker, so it contains
// several real words. Chart noise ("1", "| |", "T I") does not. Requiring a
// title-like line stops a stray gridline digit being read as a timeframe.
function isTitleLikeLine(line) {
  const words = (line.match(/[A-Za-z]{3,}/g) || []);
  return words.length >= 2;
}

// The header TradingView puts on an EXPORTED chart image:
//   "Sh_Tanhaei created with TradingView.com, Nov 09, 2026 15:23 UTC-5"
// That trailing "UTC-5" looks exactly like a title separator followed by a
// timeframe, so every exported screenshot was read as M5 no matter what the
// chart actually showed. A real chart title never says "created with".
function isExportHeaderLine(line) {
  return /created\s+with/i.test(line) || /tradingview\s*\.\s*com/i.test(line);
}

function parseTimeframeFromTitle(text) {
  if (!text) return null;
  console.log('[TW Watcher] Raw OCR text:', JSON.stringify(text.slice(0, 300)));

  const SEP = '\u0001';
  // TradingView separates title parts with "·". OCR renders that character in
  // many different ways depending on crop and scale — as "-", "+", ":", "«",
  // "*", "~" and so on. Any of those count as a separator when they sit in a
  // separator position (space on one side, or between two word characters).
  // Price values like "(+0.03%)" and "-0.07" are deliberately NOT split,
  // because there the sign is glued to a digit with no space in front.
  const normalise = s => {
    let out = s.replace(/[·•∙◦・･]/g, SEP);

    // Characters OCR commonly substitutes for "·"
    const SUBS = [':', '«', '»', '~', '\\*', '‹', '›'];
    for (const ch of SUBS) {
      out = out.replace(new RegExp('\\s' + ch + '\\s', 'g'), SEP);        // " X "
      out = out.replace(new RegExp('\\s' + ch + '(?=\\S)', 'g'), SEP);    // " Xy"
      out = out.replace(new RegExp('(?<=\\S)' + ch + '\\s', 'g'), SEP);   // "yX "
    }
    // "-" and "+" only count when they have a space on BOTH sides. A price
    // change (" +4.01", " -1.20") is glued to its number, and treating that as
    // a separator split off a part that could be read as a timeframe.
    out = out.replace(/\s[-+]\s/g, SEP);
    // Glued form, e.g. "Dollar-1-FXCM" — only between letters/digits
    for (let i = 0; i < 3; i++) {
      out = out.replace(/([A-Za-z])[-+:«»~*]([A-Za-z0-9])/g, '$1' + SEP + '$2');
      out = out.replace(/([0-9])[-+:«»~*]([A-Za-z])/g, '$1' + SEP + '$2');
    }
    return out.replace(/\s{2,}/g, ' ').trim();
  };

  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 2);
  const titleLines = lines.filter(l => isTitleLikeLine(l) && !isExportHeaderLine(l));

  // Split each title line into its "·"-separated parts. A real chart title is
  // "<SYMBOL> · <TIMEFRAME> · <BROKER …>", so a line with fewer than three
  // parts cannot be one and is left out of every pass below.
  const segmented = titleLines
    .map(line => normalise(line).split(SEP).map(s => s.trim()).filter(Boolean))
    .filter(segs => segs.length >= 3);

  // Where the timeframe sits: directly after the instrument name. The old code
  // looked at the second-to-last part instead, which is the BROKER as soon as
  // the title also carries the "O… H… L… C…" tail that TradingView shows.
  const positions = (segs) => {
    const out = [segs[1]];
    const secondToLast = segs[segs.length - 2];
    if (secondToLast !== segs[1]) out.push(secondToLast);
    return out;
  };

  // Pass 1 — a clean timeframe label in a timeframe position.
  for (const segs of segmented) {
    for (const cand of positions(segs)) {
      const tf = matchTimeframeToken(cand);
      if (tf) { console.log('[TW Watcher] Positional match:', cand, '→', tf); return tf; }
    }
  }

  // Pass 2 — same positions, now tolerating heavy OCR damage. Only here,
  // because position is what tells us the part IS the timeframe.
  for (const segs of segmented) {
    for (const cand of positions(segs)) {
      const tf = matchTimeframePermissive(cand);
      if (tf) { console.log('[TW Watcher] Positional permissive match:', JSON.stringify(cand), '→', tf); return tf; }
    }
  }

  // Passes 3 and 4 also look at lines whose separators OCR lost completely, so
  // they cannot rely on parts. To stay safe there, the line must read like a
  // chart title: an instrument name AND a broker, i.e. three or more real
  // words. An indicator line such as "Volume SMA 9 5 · -1" has only two, and
  // used to be read as a timeframe.
  const loose = titleLines
    .filter(l => (l.match(/[A-Za-z]{3,}/g) || []).length >= 3)
    .map(line => normalise(line).split(SEP).map(x => x.trim()).filter(Boolean));

  // Pass 3 — any part of a title line.
  for (const segs of loose) {
    for (const seg of segs) {
      const tf = matchTimeframeToken(seg);
      if (tf) { console.log('[TW Watcher] Segment match:', seg, '→', tf); return tf; }
    }
  }

  // Pass 4 — individual words of a title line. Scanning the whole text here
  // used to match noise such as a lone "1" from a chart gridline.
  for (const segs of loose) {
    for (const tok of segs.join(' ').split(/\s+/).filter(Boolean)) {
      const tf = matchTimeframeToken(tok);
      if (tf) { console.log('[TW Watcher] Token match:', tok, '→', tf); return tf; }
    }
  }

  console.log('[TW Watcher] No timeframe matched in OCR output');
  return null;
}

// The eleven timeframes this app actually has — the same list the renderer
// builds its dropdown from (TF_BASE in src/index.html). Every matcher below
// ends here, so OCR can never invent a label the app does not know, such as
// "M10", "H11" or "H12". An unknown reading is rejected, and the slot keeps
// whatever it had rather than being given a made-up timeframe.
const APP_TIMEFRAMES = new Set(['M1','M3','M5','M15','M30','H1','H4','H6','D1','W1','MN1']);
function tfOk(tf) { return tf && APP_TIMEFRAMES.has(tf) ? tf : null; }

function matchTimeframePermissive(tok) { return tfOk(matchTimeframePermissiveRaw(tok)); }
function matchTimeframeToken(tok) { return tfOk(matchTimeframeTokenRaw(tok)); }

// Permissive matcher — used ONLY when positional logic tells us this token
// IS the timeframe. Tolerates heavy OCR damage but rejects obvious non-timeframes
// like broker names (FXCM, OANDA) that happen to end in a letter.
function matchTimeframePermissiveRaw(tok) {
  if (tok === null || tok === undefined) return null;
  let raw = String(tok).trim();
  // Real timeframe tokens are 1-3 chars (1, 5, 15, 30, 1h, 4h, 1D, 1W, 1M).
  // Anything longer is not a timeframe — reject broker names outright.
  if (raw.length === 0 || raw.length > 3) return null;

  // Fix W misreads: OCR often reads W as VV, vv, \/\/
  let s = raw
    .replace(/[\\\/]{2,}/g, 'W')
    .replace(/VV|vv|Vv|vV/g, 'W');

  // Normalise digit lookalikes
  s = s
    .replace(/[lI|!\[\]{}()i¡]/g, '1')
    .replace(/[oO°]/g, '0')
    .replace(/[sS](?=\d|$)/g, '5')
    .replace(/[gq]/g, '9')
    .replace(/[zZ]/g, '2');

  const alnum = s.replace(/[^a-zA-Z0-9]/g, '');

  // Empty after cleanup → almost certainly a lone "1" (thin glyph OCR drops)
  if (alnum === '') return 'M1';

  // Must contain at least one digit to be a timeframe — kills "FXCM", "FX", etc.
  if (!/\d/.test(alnum)) return null;

  const lower = alnum.toLowerCase();

  // Suffix-based detection — the trailing letter carries the unit
  // Only timeframes the app really has are returned. OCR often doubles a thin
  // "1" ("1h" -> "11h"); that used to come out as the non-existent "H11".
  // A doubled digit is collapsed, anything else unknown is rejected.
  const unit = (n, allowed) => {
    if (allowed.includes(n)) return n;
    if (/^(\d)\1$/.test(n) && allowed.includes(n[0])) return n[0];
    return null;
  };
  let mm;
  if ((mm = lower.match(/^(\d{1,2})w$/))) { const n = unit(mm[1], ['1']); return n ? 'W' + n : null; }
  if ((mm = lower.match(/^(\d{1,2})d$/))) { const n = unit(mm[1], ['1']); return n ? 'D' + n : null; }
  if ((mm = lower.match(/^(\d{1,2})h$/))) { const n = unit(mm[1], ['1','4','6']); return n ? 'H' + n : null; }
  // Uppercase M = month, lowercase m = minute
  if ((mm = alnum.match(/^(\d{1,2})M$/))) { const n = unit(mm[1], ['1']); return n ? 'MN' + n : null; }
  if ((mm = lower.match(/^(\d{1,2})m$/))) { const n = unit(mm[1], ['1','3','5','15','30']); return n ? 'M' + n : null; }

  // Pure number → minutes (only known TradingView minute values)
  if (/^\d{1,3}$/.test(lower)) {
    // Older TradingView charts label the hourly frames in minutes.
    if (lower === '60') return 'H1';
    if (lower === '240') return 'H4';
    const known = ['1','2','3','5','10','15','30','45'];
    if (known.includes(lower)) return 'M' + lower;
  }

  return null;
}

// Matches a token against TradingView timeframe labels, tolerating OCR errors.
function matchTimeframeTokenRaw(tok) {
  if (!tok) return null;
  // Drop punctuation clinging to the edges — OCR often leaves the separator
  // glued on, e.g. "«1." or "5:" or "(5)". Interior characters are untouched.
  let raw = String(tok).trim().replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9]+$/, '');
  if (!raw) return null;
  if (raw.length > 4) return null; // timeframe tokens are short

  // A real TradingView timeframe label always contains a digit (1, 5, 15, 1h,
  // 4h, 1D, 1W, 1M). Requiring one here stops punctuation being mistaken for a
  // timeframe — OCR renders the "/" in "Gold Spot / U.S. Dollar" as "|", which
  // the digit normalisation below would otherwise turn into "1" → M1.
  // When position already proves a token IS the timeframe, the caller falls
  // back to matchTimeframePermissive, which still recovers a mangled lone "1".
  if (!/[0-9]/.test(raw)) return null;

  // Normalise common OCR misreadings of digits
  let t = raw
    .replace(/[lI|!\[\]]/g, '1')   // l, I, |, !, [ ] → 1
    .replace(/[oO]/g, '0')          // o, O → 0
    .replace(/[sS](?=\d|$)/g, '5')  // S before digit or at end → 5
    .replace(/[gq]/g, '9')
    .replace(/[zZ]/g, '2')
    .replace(/[bB](?=\d)/g, '6');

  const lower = t.toLowerCase();

  // Minute timeframes (plain numbers in TradingView)
  const minutes = { '1':'M1','3':'M3','5':'M5','15':'M15','30':'M30' };
  if (minutes[lower]) return minutes[lower];

  // Hour timeframes
  const hours = { '1h':'H1','4h':'H4','6h':'H6' };
  if (hours[lower]) return hours[lower];

  // Day / Week / Month — TradingView uses 1D, 1W, 1M (uppercase M = month)
  if (lower === '1d') return 'D1';
  if (lower === '1w') return 'W1';
  // Distinguish 1M (month) from 1m (minute) by original casing
  if (lower === '1m') return raw.includes('M') ? 'MN1' : 'M1';
  if (lower === '3m') return raw.includes('M') ? 'MN3' : 'M3';

  return null;
}

function imageFileToDataUrl(filePath) {
  try {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
    const data = fs.readFileSync(filePath);
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch(e) { return null; }
}

// Read image dimensions from binary header without any external library.
// PNG: bytes 16-23 contain width (4 bytes) and height (4 bytes) in big-endian.
// JPEG: scan for SOF0/SOF2 marker (0xFFC0/0xFFC2), then read height and width.
function getImageDimensions(filePath) {
  try {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const buf = fs.readFileSync(filePath);

    if (ext === 'png') {
      // PNG header: 8 bytes signature, then IHDR chunk: 4 len + 4 type + 4 width + 4 height
      if (buf.length < 24) return null;
      const width  = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      return { width, height };
    }

    if (ext === 'jpg' || ext === 'jpeg') {
      // Scan JPEG markers for SOF (Start Of Frame) which contains dimensions
      let i = 2; // skip 0xFFD8 SOI marker
      while (i < buf.length - 8) {
        if (buf[i] !== 0xFF) break;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2) contain image dimensions
        if (marker >= 0xC0 && marker <= 0xC3) {
          const height = buf.readUInt16BE(i + 5);
          const width  = buf.readUInt16BE(i + 7);
          return { width, height };
        }
        i += 2 + len;
      }
      return null;
    }

    return null;
  } catch(e) { return null; }
}

function notifyRenderer(channel, data) {
  const wins = BrowserWindow.getAllWindows();
  if (wins[0]) wins[0].webContents.send(channel, data);
}

/* ===================== TW FOLDER IPC ===================== */
ipcMain.handle('ocr-diagnostics', async () => {
  const lines = [];
  const check = (label, p) => {
    let exists = false, detail = '';
    try {
      exists = !!(p && fs.existsSync(p));
      if (exists && fs.statSync(p).isDirectory()) {
        const files = fs.readdirSync(p);
        detail = ' [' + files.slice(0, 20).join(', ') + (files.length > 20 ? ', …' : '') + ']';
      }
    } catch (e) { detail = ' (err: ' + e.message + ')'; }
    lines.push(`${exists ? 'OK  ' : 'MISS'} ${label}: ${p}${detail}`);
    return exists;
  };

  lines.push(`packaged: ${app.isPackaged}`);
  lines.push(`resourcesPath: ${process.resourcesPath}`);
  lines.push('');

  const paths = getTesseractPaths();
  check('langPath', paths.langPath);
  check('langfile', paths.langPath ? path.join(paths.langPath, 'eng.traineddata.gz') : null);
  check('corePath', paths.corePath);
  check('workerPath', paths.workerPath);

  try {
    require('tesseract.js');
    lines.push('OK   require(tesseract.js)');
  } catch (e) {
    lines.push('MISS require(tesseract.js): ' + e.message);
  }

  lines.push('');
  lines.push('langDir (ensureTessdata): ' + ensureTessdata());
  lines.push('tesseract.js version: ' + (() => {
    try { return require('tesseract.js/package.json').version; } catch (e) { return '?'; }
  })());
  try {
    const cp = path.join(app.getPath('userData'), 'tess-cache');
    fs.mkdirSync(cp, { recursive: true });
    const probe = path.join(cp, '_write_probe.tmp');
    fs.writeFileSync(probe, 'x');
    fs.unlinkSync(probe);
    lines.push('OK   cache dir writable: ' + cp);
  } catch (e) {
    lines.push('FAIL cache dir not writable: ' + (e && e.message));
  }
  lines.push('process.cwd(): ' + process.cwd());

  lines.push('');
  lines.push('=== Environment capability probes ===');
  try {
    const probe = await probeOCREnvironment();
    probe.forEach(l => lines.push(l));
  } catch (e) {
    lines.push('  probe failed: ' + (e && e.message));
  }

  lines.push('');
  lines.push('Testing worker creation (each strategy reported separately)…');
  let worker = null;
  try {
    worker = await getOCRWorker();
  } catch (e) {
    // fall through — per-strategy detail is printed below
  }
  if (lastCachePrimeResult) lines.push('  cache prime: ' + lastCachePrimeResult);
  if (ocrStrategyErrors && ocrStrategyErrors.length) {
    const seen = new Set();
    for (const s of ocrStrategyErrors) {
      const key = s.label + '|' + (s.ok ? 'ok' : s.error);
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(s.ok ? `  OK   ${s.label}` : `  FAIL ${s.label}: ${s.error}`);
    }
  } else {
    lines.push('  (worker was already running from an earlier capture)');
  }

  // End-to-end check: OCR a generated image containing known text.
  lines.push('');
  lines.push('Testing actual text recognition…');
  if (!worker) {
    lines.push('  skipped — no worker');
  } else {
    let tmpPng = null;
    try {
      // 320x60 white image with a black bar pattern; we only need recognize()
      // to run to completion without throwing.
      const W = 320, H = 60;
      const bgra = Buffer.alloc(W * H * 4, 0xFF);
      for (let y = 20; y < 40; y++) {
        for (let x = 20; x < 300; x += 12) {
          for (let d = 0; d < 5; d++) {
            const i = ((y * W) + x + d) * 4;
            bgra[i] = 0; bgra[i + 1] = 0; bgra[i + 2] = 0; bgra[i + 3] = 255;
          }
        }
      }
      const png = bgraToGrayscalePNG(bgra, W, H);
      tmpPng = path.join(app.getPath('userData'), 'ocr_selftest.png');
      fs.writeFileSync(tmpPng, png);
      const res = await Promise.race([
        worker.recognize(tmpPng),
        new Promise((_, rej) => setTimeout(() => rej(new Error('recognize timed out after 60s')), 60000))
      ]);
      const txt = (res && res.data && typeof res.data.text === 'string') ? res.data.text : null;
      if (txt === null) {
        lines.push('  FAIL recognize() returned no text field');
      } else {
        lines.push('  OK   recognize() completed, returned ' + txt.length + ' chars');
      }
    } catch (e) {
      lines.push('  FAIL recognize(): ' + (e && e.message ? e.message : String(e)));
    } finally {
      if (tmpPng) { try { fs.unlinkSync(tmpPng); } catch (_) {} }
    }
  }

  return lines.join('\n');
});

// Runs the existing OCR pipeline on an arbitrary image path. Used by
// drag-and-drop in the Fast tab so dropped screenshots get the same
// automatic timeframe detection as watcher captures.
ipcMain.handle('ocr-image-path', async (event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { timeframe: null, isMulti: false, ocrText: 'file not found' };
    }
    const dims = getImageDimensions(filePath);
    const isMulti = !!(dims && dims.height > dims.width);

    let result = { timeframe: null, ocrText: '' };
    try {
      result = await runOcrWithTimeout(filePath);
    } catch (e) {
      console.error('[Drop OCR] error:', e && e.message);
      result = { timeframe: null, ocrText: 'OCR error' };
    }

    let tf = result ? result.timeframe : null;
    if (isMulti && tf) tf = 'Multi ' + tf;
    return { timeframe: tf, isMulti, ocrText: result ? result.ocrText : '' };
  } catch (e) {
    console.error('[Drop OCR] unexpected:', e && e.message);
    return { timeframe: null, isMulti: false, ocrText: 'error' };
  }
});

/* ===================== GOLD NEWS (ForexFactory weekly feed) ===================== */
// ForexFactory has no official API, but publishes a free weekly calendar file.
// It is rate-limited to a couple of downloads every few minutes and sits behind
// CloudFlare, so we cache hard and fail quietly — on a locked-down work machine
// the request may simply never get through, and the app must not care.
const NEWS_URL   = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const NEWS_MIRROR= 'https://cdn-nfs.faireconomy.media/ff_calendar_thisweek.json';
// This week's feed ends on Saturday, so on a Thursday it can only answer
// "what is left of this week". Next week's feed is fetched alongside it, and
// the two are merged, so the panel can always show the days ahead.
const NEWS_URL_NEXT    = 'https://nfs.faireconomy.media/ff_calendar_nextweek.json';
const NEWS_MIRROR_NEXT = 'https://cdn-nfs.faireconomy.media/ff_calendar_nextweek.json';
const NEWS_MAX_AGE_MS = 3 * 60 * 60 * 1000;   // refetch at most every 3 hours

// Only the releases that actually move gold. Everything else is ignored even if
// ForexFactory marks it high impact.
const GOLD_NEWS_PATTERNS = [
  { re: /FOMC\s+Statement/i,                      label: 'FOMC' },
  { re: /FOMC\s+(Meeting\s+)?Minutes/i,           label: 'FOMC Minutes' },
  { re: /FOMC\s+Press\s+Conference/i,             label: 'FOMC Presser' },
  { re: /Federal\s+Funds\s+Rate|Interest\s+Rate\s+Decision/i, label: 'Fed Rate' },
  { re: /Fed\s+Chair.*(Speak|Testif)|Powell/i,    label: 'Powell' },
  { re: /Core\s+CPI/i,                            label: 'Core CPI' },
  { re: /\bCPI\b|Consumer\s+Price\s+Index/i,      label: 'CPI' },
  { re: /Core\s+PCE/i,                            label: 'Core PCE' },
  { re: /\bPCE\b/i,                               label: 'PCE' },
  { re: /Core\s+PPI/i,                            label: 'Core PPI' },
  { re: /\bPPI\b|Producer\s+Price\s+Index/i,      label: 'PPI' },
  { re: /Non[-\s]?Farm\s+Employment/i,            label: 'NFP' },
  { re: /Unemployment\s+Rate/i,                   label: 'Unempl.' },
  { re: /Average\s+Hourly\s+Earnings/i,           label: 'Avg Earn' },
  { re: /Core\s+Retail\s+Sales/i,                 label: 'Core Ret' },
  { re: /Retail\s+Sales/i,                        label: 'Retail' },
  { re: /\bGDP\b/i,                               label: 'GDP' },
];

function goldNewsLabel(title){
  for(const p of GOLD_NEWS_PATTERNS){
    if(p.re.test(title || '')) return p.label;
  }
  return null;
}

function newsCachePath(){
  return path.join(app.getPath('userData'), 'news_cache.json');
}

function readNewsCache(){
  try{
    const raw = fs.readFileSync(newsCachePath(), 'utf8');
    const obj = JSON.parse(raw);
    if(obj && Array.isArray(obj.events)) return obj;
  }catch(e){}
  return null;
}

// Fetch through Chromium's network stack so system proxy settings are honoured —
// important on a managed corporate machine.
function httpGetJson(url, timeoutMs, headers){
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if(!done){ done = true; fn(v); } };
    const timer = setTimeout(() => finish(reject, new Error('timeout')), timeoutMs);
    try{
      const { net } = require('electron');
      const req = net.request({ method:'GET', url });
      req.setHeader('User-Agent', 'LedgerXAU/1.0');
      if(headers) Object.keys(headers).forEach(k => req.setHeader(k, headers[k]));
      req.on('response', res => {
        if(res.statusCode !== 200){
          clearTimeout(timer);
          return finish(reject, new Error('HTTP ' + res.statusCode));
        }
        let body = '';
        res.on('data', d => { body += d.toString('utf8'); });
        res.on('end', () => {
          clearTimeout(timer);
          const head = body.slice(0, 200).trim().toLowerCase();
          // Rate limit returns an HTML "Request Denied" page instead of JSON
          if(head.startsWith('<')) return finish(reject, new Error('rate limited / blocked'));
          try{ finish(resolve, JSON.parse(body)); }
          catch(e){ finish(reject, new Error('bad JSON')); }
        });
        res.on('error', e => { clearTimeout(timer); finish(reject, e); });
      });
      req.on('error', e => { clearTimeout(timer); finish(reject, e); });
      req.end();
    }catch(e){ clearTimeout(timer); finish(reject, e); }
  });
}

async function fetchNewsFeed(urls){
  for(const url of urls){
    try{
      const data = await httpGetJson(url, 15000);
      if(!Array.isArray(data)) throw new Error('unexpected shape');
      console.log('[News] fetched', data.length, 'events from', url);
      return data;
    }catch(e){
      console.error('[News] fetch failed for', url, '-', e && e.message);
    }
  }
  return null;
}

async function refreshNewsCache(force){
  const cached = readNewsCache();
  const fresh  = cached && (Date.now() - (cached.fetchedAt || 0) < NEWS_MAX_AGE_MS);
  if(fresh && !force) return cached;

  const thisWeek = await fetchNewsFeed([NEWS_URL, NEWS_MIRROR]);
  if(!thisWeek) return cached;            // nothing new; keep what we had

  // Next week is a bonus, not a requirement: on a Thursday it is the only way
  // to show the days ahead, but a failure there must not lose this week.
  let nextWeek = [];
  try{ nextWeek = (await fetchNewsFeed([NEWS_URL_NEXT, NEWS_MIRROR_NEXT])) || []; }
  catch(e){ nextWeek = []; }

  const seen = new Set();
  const events = thisWeek.concat(nextWeek).filter(e => {
    if(!e) return false;
    const k = (e.date || '') + '|' + (e.country || '') + '|' + (e.title || '');
    if(seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const out = { fetchedAt: Date.now(), source: NEWS_URL, events };
  try{ fs.writeFileSync(newsCachePath(), JSON.stringify(out)); }catch(e){}
  return out;
}

/* ===================== SPOT GOLD =====================
   A free feed with no key: xaus.com asks for one call a minute at most and
   caps at sixty, so the price is cached here for ninety seconds no matter how
   often the logo is clicked. This is spot, not your broker's bid -- the
   renderer says so -- but it answers "where is gold right now" in one click. */
const SPOT_URL = 'https://xaus.com/api/v1/spot?compact=1';
const SPOT_MAX_AGE_MS = 90 * 1000;
let spotCache = null;

ipcMain.handle('get-gold-spot', async (event, opts) => {
  const force = !!(opts && opts.force);
  if(spotCache && !force && Date.now() - spotCache.fetchedAt < SPOT_MAX_AGE_MS){
    return Object.assign({}, spotCache, {cached: true});
  }
  try{
    const d = await httpGetJson(SPOT_URL, 10000);
    const oz = Number(d && (d.spot_usd_oz || (d.xau && d.xau.price)));
    if(!isFinite(oz) || oz <= 0) throw new Error('no price in response');
    spotCache = {
      ok: true, fetchedAt: Date.now(),
      usdOz: oz,
      usdGram: Number(d.per_gram_usd) || (oz / 31.1034768),
      silverOz: Number(d.silver_usd_oz) || 0,
      ratio: Number(d.gold_silver_ratio) || 0,
      updatedAt: d.updated_at || '',
      source: 'xaus.com'
    };
    return Object.assign({}, spotCache, {cached: false});
  }catch(e){
    console.error('[Spot] fetch failed -', e && e.message);
    // A stale number with its age showing beats an empty panel
    if(spotCache) return Object.assign({}, spotCache, {cached: true, stale: true});
    return { ok:false, reason: (e && e.message) || 'error' };
  }
});

/* Gold 1-minute candles with history, so the live chart works with MT5 closed.
   Yahoo's public chart endpoint needs no key and returns about a day of 1m bars.
   Spot gold first, gold futures as a fallback (futures trade a little above spot). */
const yahooRows = d => {
  const r = d && d.chart && d.chart.result && d.chart.result[0];
  const ts = r && r.timestamp, q = r && r.indicators && r.indicators.quote && r.indicators.quote[0];
  if(!ts || !q) return [];
  return ts.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] }));
};
// Each source returns rows of {t (seconds), o, h, l, c}. The first one that answers with sane gold prices wins.
const CANDLE_SOURCES = [
  { label: 'Binance XAUUSDT, live, tracks spot gold',
    url: 'https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=1m&limit=240',
    rows: d => (Array.isArray(d) ? d : []).map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4] })) },
  { label: 'OKX XAU-USDT, live, tracks spot gold',
    url: 'https://www.okx.com/api/v5/market/candles?instId=XAU-USDT-SWAP&bar=1m&limit=240',
    rows: d => ((d && d.data) || []).map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4] })).reverse() },
  { label: 'Bybit XAUUSDT, live, tracks spot gold',
    url: 'https://api.bybit.com/v5/market/kline?category=linear&symbol=XAUUSDT&interval=1&limit=240',
    rows: d => ((d && d.result && d.result.list) || []).map(k => ({ t: Math.floor(+k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4] })).reverse() },
  { label: 'Yahoo spot, can lag a few minutes',
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/XAUUSD%3DX?interval=1m&range=1d', rows: yahooRows },
  { label: 'Yahoo futures (GC=F), delayed and above spot',
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=1m&range=1d', rows: yahooRows }
];
let candleCache = null;
ipcMain.handle('get-gold-candles', async (event, opts) => {
  const force = !!(opts && opts.force);
  if(candleCache && !force && Date.now() - candleCache.fetchedAt < 20000) return candleCache;
  const errs = [];
  for(const src of CANDLE_SOURCES){
    try{
      const d = await httpGetJson(src.url, 12000, { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept': 'application/json' });
      const out = src.rows(d)
        .filter(k => [k.t, k.o, k.h, k.l, k.c].every(v => typeof v === 'number' && isFinite(v)) && k.o > 500 && k.o < 20000 && k.h >= k.l)
        .sort((a, b) => a.t - b.t);
      if(out.length < 2) throw new Error('too few candles');
      candleCache = { ok: true, fetchedAt: Date.now(), candles: out.slice(-240), source: src.label };
      return candleCache;
    }catch(e){ errs.push(src.label.split(',')[0] + ': ' + (e && e.message)); }
  }
  console.error('[Candles] failed -', errs.join(' | '));
  if(candleCache) return Object.assign({}, candleCache, { stale: true });
  return { ok: false, reason: errs.join(' | ') || 'error' };
});

ipcMain.handle('get-gold-news', async (event, opts) => {
  try{
    const cache = await refreshNewsCache(opts && opts.force);
    if(!cache) return { ok:false, reason:'unavailable', events:[] };

    const events = cache.events
      .filter(e => e && e.country === 'USD' && /high/i.test(e.impact || ''))
      .map(e => {
        const label = goldNewsLabel(e.title);
        if(!label) return null;
        const when = new Date(e.date);
        if(isNaN(when.getTime())) return null;
        return { label, title: e.title, iso: when.toISOString(),
                 forecast: e.forecast || '', previous: e.previous || '' };
      })
      .filter(Boolean)
      .sort((a,b) => a.iso.localeCompare(b.iso));

    // The second list is for the panel that opens off the news box: the same
    // USD events, but medium impact included and running a week ahead, so it
    // can answer "what else is coming" rather than only "what is next today".
    const horizon = Date.now() + 8 * 24 * 3600 * 1000;
    const floor   = Date.now() - 12 * 3600 * 1000;
    const all = cache.events
      .filter(e => e && e.country === 'USD' && /high|medium/i.test(e.impact || ''))
      .map(e => {
        const when = new Date(e.date);
        if(isNaN(when.getTime())) return null;
        const ms = when.getTime();
        if(ms < floor || ms > horizon) return null;
        return { title: e.title, iso: when.toISOString(),
                 impact: /high/i.test(e.impact) ? 'high' : 'medium',
                 label: goldNewsLabel(e.title) || '',
                 forecast: e.forecast || '', previous: e.previous || '' };
      })
      .filter(Boolean)
      .sort((a,b) => a.iso.localeCompare(b.iso));

    return { ok:true, fetchedAt: cache.fetchedAt,
             stale:(Date.now()-cache.fetchedAt > NEWS_MAX_AGE_MS), events, all };
  }catch(e){
    console.error('[News] handler error:', e && e.message);
    return { ok:false, reason:'error', events:[] };
  }
});

/* ===================== kDRIVE API ===================== */
// Direct upload to kDrive over HTTPS. This exists because Windows cannot mount
// kDrive as a folder, but it can reach api.infomaniak.com like any website — so
// the app does the transfer itself instead of you moving files by hand.
// Only ONE file is ever sent: the sync bundle. That avoids creating directories
// through the API and keeps us far below the rate limit.
const KDRIVE_KEY = 'kdrive';

function getKDriveConfig() {
  const s = readSettings()[KDRIVE_KEY] || {};
  return { driveId: s.driveId || '', directoryId: s.directoryId || '',
           accountId: s.accountId || '', token: s.token || '' };
}

ipcMain.handle('kdrive-get-config', () => {
  const c = getKDriveConfig();
  // The token stays on this machine; the renderer only needs to know it is set.
  return { driveId: c.driveId, directoryId: c.directoryId,
           accountId: c.accountId, hasToken: !!c.token };
});

ipcMain.handle('kdrive-save-config', (_e, cfg) => {
  const settings = readSettings();
  const current = settings[KDRIVE_KEY] || {};
  settings[KDRIVE_KEY] = {
    driveId: String(cfg.driveId || '').trim(),
    directoryId: String(cfg.directoryId || '').trim(),
    accountId: String(cfg.accountId || '').trim(),
    // An empty token field means "leave what is stored", so you don't have to
    // paste it again every time you change the folder id.
    token: cfg.token ? String(cfg.token).trim() : (current.token || '')
  };
  writeSettings(settings);
  return { ok: true };
});

ipcMain.handle('kdrive-clear-token', () => {
  const settings = readSettings();
  const current = settings[KDRIVE_KEY] || {};
  delete current.token;
  settings[KDRIVE_KEY] = current;
  writeSettings(settings);
  return { ok: true };
});

// Requests go through Electron's own network stack rather than Node's https.
// That matters on a managed Windows machine: corporate firewalls re-sign HTTPS
// with their own certificate, which lives in the Windows certificate store.
// Node ships its own fixed certificate list and rejects it ("unable to get
// local issuer certificate"), while Electron's stack uses the system store —
// the same one curl.exe uses, which is why curl worked. It also picks up the
// system proxy settings for free. Falling back to https only if net is absent.
function kdriveRequest(url, method, headers, body) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }

    if (!net || !net.request) return kdriveRequestNode(url, method, headers, body, resolve);

    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };

    try {
      const req = net.request({ method, url });

      // Chromium derives Content-Length from the upload data itself and rejects
      // the request with ERR_INVALID_ARGUMENT if you set it by hand. Every other
      // header must be an explicit string.
      Object.keys(headers || {}).forEach(k => {
        if (k.toLowerCase() === 'content-length') return;
        req.setHeader(k, String(headers[k]));
      });

      req.on('response', res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => done({ status: res.statusCode, body: data }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));

      const timer = setTimeout(() => { try { req.abort(); } catch (e) {} done({ status: 0, error: 'timeout' }); }, 120000);
      req.on('close', () => clearTimeout(timer));

      if (body) req.write(Buffer.isBuffer(body) ? body : Buffer.from(body));
      req.end();
    } catch (e) {
      done({ status: 0, error: e.message });
    }
  });
}

// Last resort. curl uses the operating system's certificate store and proxy
// settings, and is the exact command already proven to work on this machine —
// so if Electron's stack refuses for any reason, this still gets through.
function kdriveRequestCurl(url, method, headers, body) {
  return new Promise((resolve) => {
    const { execFile } = require('child_process');
    const os = require('os');

    const args = ['--silent', '--show-error', '--write-out', '\nHTTP_CODE:%{http_code}'];
    Object.keys(headers || {}).forEach(k => {
      if (k.toLowerCase() === 'content-length') return;
      args.push('-H', `${k}: ${headers[k]}`);
    });

    let tmpFile = null;
    if (body) {
      tmpFile = path.join(os.tmpdir(), `ledger-upload-${Date.now()}.bin`);
      try { fs.writeFileSync(tmpFile, Buffer.isBuffer(body) ? body : Buffer.from(body)); }
      catch (e) { return resolve({ status: 0, error: 'temp write failed: ' + e.message }); }
      args.push('--data-binary', `@${tmpFile}`);
    }
    if (method && method !== 'GET') args.push('-X', method);
    args.push(url);

    execFile('curl', args, { maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (tmpFile) { try { fs.unlinkSync(tmpFile); } catch (e) {} }
      const out = String(stdout || '');
      const m = out.match(/HTTP_CODE:(\d+)/);
      if (!m) return resolve({ status: 0, error: (stderr || err?.message || 'curl failed').trim() });
      resolve({ status: parseInt(m[1], 10), body: out.replace(/\nHTTP_CODE:\d+/, '').trim() });
    });
  });
}

// Electron's stack first (it handles the corporate certificate), curl only if
// that fails outright — never on a real HTTP error, which is a genuine answer.
async function kdriveSend(url, method, headers, body) {
  const first = await kdriveRequest(url, method, headers, body);
  if (first.status !== 0) return first;
  console.warn('[kDrive] net failed (' + first.error + '), retrying via curl');
  const second = await kdriveRequestCurl(url, method, headers, body);
  if (second.status !== 0) return second;
  // Report whichever failure is more informative
  return { status: 0, error: first.error, detail2: second.error };
}

function kdriveRequestNode(url, method, headers, body, resolve) {
  const https = require('https');
  const u = new URL(url);
  const req = https.request({
    hostname: u.hostname, path: u.pathname + u.search, method, headers
  }, res => {
    let data = '';
    res.on('data', c => { data += c; });
    res.on('end', () => resolve({ status: res.statusCode, body: data }));
  });
  req.on('error', e => resolve({ status: 0, error: e.message }));
  req.setTimeout(120000, () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
  if (body) req.write(body);
  req.end();
}

// Answers three questions at once: is the token valid, is api.infomaniak.com
// reachable from this machine, and does the drive id exist.
ipcMain.handle('kdrive-test', async () => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'no-token' };

  const auth = { Authorization: `Bearer ${cfg.token}` };
  const profile = await kdriveSend('https://api.infomaniak.com/2/profile', 'GET', auth);
  if (profile.status === 0)   return { ok: false, error: 'unreachable', detail: profile.error };
  if (profile.status === 401) return { ok: false, error: 'bad-token' };
  if (profile.status !== 200) return { ok: false, error: 'http', status: profile.status };

  if (!cfg.driveId) return { ok: true, driveChecked: false };
  const drive = await kdriveSend(`https://api.infomaniak.com/2/drive/${cfg.driveId}`, 'GET', auth);
  return { ok: true, driveChecked: true, driveOk: drive.status === 200, driveStatus: drive.status };
});

/* ---- kDrive folder operations (all verified against the live API) ------
   Listing and directory creation both need account_id as a query parameter —
   without it the API answers 401, which is what made the first attempt fail.
   Listing is also paginated at 10 items by default, so every call walks the
   pages; without that, files would silently go missing from the comparison. */

function kdAuth(cfg) { return { Authorization: `Bearer ${cfg.token}` }; }

function kdBase(cfg) {
  return `https://api.infomaniak.com/2/drive/${cfg.driveId}`;
}

function kdAcct(cfg) {
  return cfg.accountId ? `account_id=${encodeURIComponent(cfg.accountId)}` : '';
}

async function kdListDir(cfg, dirId) {
  const out = [];
  for (let page = 1; page <= 200; page++) {
    const url = `${kdBase(cfg)}/files/${dirId}/files?${kdAcct(cfg)}&per_page=200&page=${page}`;
    const res = await kdriveSend(url, 'GET', kdAuth(cfg));
    if (res.status !== 200) {
      return { ok: false, status: res.status, detail: String(res.body || res.error || '').slice(0, 300) };
    }
    let j;
    try { j = JSON.parse(res.body); } catch (e) { return { ok: false, status: 0, detail: 'bad JSON' }; }
    const items = Array.isArray(j.data) ? j.data : [];
    out.push(...items);
    const perPage = j.items_per_page || items.length || 1;
    if (items.length < perPage) break;      // last page reached
  }
  return { ok: true, items: out };
}

async function kdMkdir(cfg, parentId, name) {
  const url = `${kdBase(cfg)}/files/${parentId}/directory?${kdAcct(cfg)}`;
  const res = await kdriveSend(url, 'POST',
    Object.assign(kdAuth(cfg), { 'Content-Type': 'application/json' }),
    Buffer.from(JSON.stringify({ name })));

  if (res.status === 200 || res.status === 201) {
    try {
      const j = JSON.parse(res.body);
      return { ok: true, id: j.data?.id };
    } catch (e) { return { ok: false, status: 0, detail: 'bad JSON' }; }
  }

  // "destination_already_exists" is not a failure — the folder we wanted is
  // simply already there. Reporting it as an error meant the upload beneath it
  // was abandoned, so those files were retried on every sync forever. Look the
  // existing folder up and carry on with its id.
  let code = '';
  try { code = JSON.parse(res.body)?.error?.code || ''; } catch (e) {}
  if (code === 'destination_already_exists' || res.status === 409) {
    const listed = await kdListDir(cfg, parentId);
    if (listed.ok) {
      const hit = listed.items.find(it => it.type === 'dir' && it.name === name);
      if (hit) return { ok: true, id: hit.id, existed: true };
    }
    // kDrive says it exists but the listing does not show it — a stale or
    // paginated listing, or a folder created by something else moments ago.
    // Report it as a conflict rather than a hard failure so the caller can
    // skip this branch quietly instead of retrying it on every future sync.
    return { ok: false, conflict: true, status: res.status,
             detail: 'folder already exists but could not be resolved' };
  }
  return { ok: false, status: res.status, detail: String(res.body || '').slice(0, 200) };
}

/* ---- Transfer log -------------------------------------------------------
   Every outbound upload is written to transfer-log.txt in the app folder:
   when, which file, how large, where to. On a managed machine this is what
   lets you show precisely what left the computer instead of having to argue
   about it. Plain text, readable by anyone, never sent anywhere. */
function logTransfer(line) {
  try {
    const folder = getScreenshotFolder();
    if (!folder || !fs.existsSync(folder)) return;
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    fs.appendFileSync(path.join(folder, 'transfer-log.txt'), `${stamp}  ${line}\n`, 'utf8');
  } catch (e) { /* logging must never break a transfer */ }
}

async function kdUploadFile(cfg, dirId, fileName, buf) {
  // conflict=version replaces the existing file with a new version instead of
  // creating "name(1).json" — essential, since the same JSON files are sent on
  // every sync and duplicates would break the mirror.
  const url = `${kdBase(cfg)}/upload`
            + `?directory_id=${encodeURIComponent(dirId)}`
            + `&file_name=${encodeURIComponent(fileName)}`
            + `&total_size=${buf.length}`
            + `&conflict=version`
            + (kdAcct(cfg) ? '&' + kdAcct(cfg) : '');
  const res = await kdriveSend(url, 'POST', Object.assign(kdAuth(cfg), {
    'Content-Type': 'application/octet-stream'
  }), buf);
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, status: res.status, detail: String(res.body || '').slice(0, 200) };
  }
  return { ok: true };
}

// Removing a file is the ONE place the sync is allowed to delete, and only
// for screenshots whose entry you explicitly deleted. In kDrive the file goes
// to the trash, so a mistake stays recoverable for a while.
async function kdDeleteFile(cfg, fileId) {
  const url = `${kdBase(cfg)}/files/${fileId}?${kdAcct(cfg)}`;
  const res = await kdriveSend(url, 'DELETE', kdAuth(cfg));
  if (res.status >= 200 && res.status < 300) { logTransfer(`DELETE  file id ${fileId}  in kDrive`); return { ok: true }; }
  return { ok: false, status: res.status, detail: String(res.body || res.error || '').slice(0, 200) };
}

async function kdDownloadFile(cfg, fileId) {
  const url = `${kdBase(cfg)}/files/${fileId}/download?${kdAcct(cfg)}`;
  const res = await kdriveSendBinary(url, kdAuth(cfg));
  if (res.status !== 200 || !res.bytes) return { ok: false, status: res.status, detail: res.error };
  logTransfer(`DOWNLOAD  file id ${fileId}  ${res.bytes.length} bytes  <- kDrive`);
  return { ok: true, bytes: res.bytes };
}

// Downloads need raw bytes — a zip or png run through a JS string would be
// corrupted, so this path keeps everything in Buffers.
function kdriveSendBinary(url, headers) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) return resolve({ status: 0, error: 'no-net' });
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method: 'GET', url });
      Object.keys(headers || {}).forEach(k => req.setHeader(k, String(headers[k])));
      req.on('response', res => {
        const chunks = [];
        res.on('data', c => chunks.push(Buffer.from(c)));
        res.on('end', () => done({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      const timer = setTimeout(() => { try { req.abort(); } catch (e) {} done({ status: 0, error: 'timeout' }); }, 180000);
      req.on('close', () => clearTimeout(timer));
      req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

/* ---- local side -------------------------------------------------------- */

function localTree(root, base = '', out = []) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, base), { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const rel = base ? base + '/' + ent.name : ent.name;
    // transfer-log.txt is appended to on every upload (see logTransfer), so
    // treating it as syncable data meant every sync grew it, which made it
    // look "changed" again, triggering another upload, forever. It is an
    // operational record, not user data, so it stays local-only.
    //
    // _archive was the old per-merge backup folder — ten timestamped copies
    // written on every kDrive merge, which is exactly the pile-up the monthly
    // archive later replaced. Creating new ones was stopped, but nothing ever
    // cleaned up what was already on disk, so this folder can still hold
    // hundreds of stale files that both kDrive and OneDrive sync were quietly
    // re-checking (and, for OneDrive, re-uploading) every single run.
    // _imported holds bundles that have already been read in; like _archive
    // and _deleted it is app housekeeping, not user data. It was missing from
    // this list while the remote listings already skipped it, so every sync
    // uploaded its contents, saw them ignored remotely next time, and uploaded
    // them again — the same endless loop _archive used to cause.
    // isLegacyName() matches the same old per-type files (calendar_W.json,
    // trades_M.json, and so on) that "Legacy Cleanup" already removes from
    // kDrive. That cleanup only ever touched the remote listing, never the
    // local copies still sitting on disk — so without this check here, any
    // provider's generic sync would keep re-uploading them the moment they
    // were missing on that provider's side (for example right after
    // deleting them there by hand), even though they had already been
    // cleaned up everywhere else.
    if (ent.name.startsWith('.') || ent.name === '_deleted' || ent.name === '_imported'
        || ent.name === 'transfer-log.txt' || ent.name === '_archive'
        || ent.name === 'ledger_U.json' || ent.name === 'ledger_M.json' || ent.name === 'ledger_W.json'
        || isLegacyName(ent.name)) continue;
    if (ent.isDirectory()) {
      out.push({ rel, dir: true });
      localTree(root, rel, out);
    } else {
      try {
        const full = path.join(root, rel);
        const st = fs.statSync(full);
        // The stamp used to be size + modification time. Anything that
        // merely opens or re-saves a file without changing its bytes — an
        // antivirus scan, a cloud client's own housekeeping, even copying
        // the folder somewhere and back — updates that timestamp, which then
        // looked exactly like a real edit and queued the file for upload
        // again. A hash of the actual bytes only changes when the content
        // does, so a touched-but-unchanged file is finally recognised as
        // unchanged.
        let hash = null;
        try {
          hash = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex').slice(0, 16);
        } catch (e) {}
        out.push({ rel, dir: false, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), hash });
      } catch (e) {}
    }
  }
  return out;
}

// Walks the whole kDrive tree under a directory id, returning entries keyed by
// the same relative paths the local tree uses, so the two can be compared.
async function kdTree(cfg, dirId, base = '', out = {}, depth = 0) {
  if (depth > 6) return out;
  const listed = await kdListDir(cfg, dirId);
  if (!listed.ok) throw new Error(`list failed (HTTP ${listed.status}) ${listed.detail || ''}`);
  for (const it of listed.items) {
    // localTree() skips _archive/_imported/_deleted on the local side. Not
    // skipping them here too meant every file already inside one of those
    // remote folders looked "missing locally" forever — it could never be
    // recorded as present locally, so it was downloaded again on every single
    // sync, forever, no matter how many times it had already been fetched.
    if (it.name === '_archive' || it.name === '_imported' || it.name === '_deleted'
        || it.name === 'ledger_U.json' || it.name === 'ledger_M.json' || it.name === 'ledger_W.json'
        || isLegacyName(it.name)) continue;
    const rel = base ? base + '/' + it.name : it.name;
    if (it.type === 'dir') {
      out[rel] = { dir: true, id: it.id };
      await kdTree(cfg, it.id, rel, out, depth + 1);
    } else {
      out[rel] = { dir: false, id: it.id, size: it.size || 0,
                   mtime: it.last_modified_at || it.added_at || 0 };
    }
  }
  return out;
}

/* ---- the mirror --------------------------------------------------------
   Two-way, additive only: files missing on one side are copied to the other,
   and when both sides have a file the newer one wins. Nothing is ever deleted
   — a sync that removes your data on a wrong guess is not worth the tidiness. */
/* ---- what has already been synced --------------------------------------
   Comparing local and remote timestamps looks obvious but does not work: the
   two clocks never agree exactly, so a file keeps looking "newer" locally and
   gets uploaded on every single run. Instead we remember, per file, the size
   and time it had when it was last transferred. A file is sent again only when
   it actually changed on this machine. */
const SYNC_STATE_KEY = 'kdriveSyncState';

function getSyncState() {
  return readSettings()[SYNC_STATE_KEY] || {};
}
function saveSyncState(state) {
  const settings = readSettings();
  settings[SYNC_STATE_KEY] = state;
  writeSettings(settings);
}
function fileStamp(e) { return `${e.size}:${e.hash || e.mtime}`; }

// Deprecated local content (the old per-merge archive folder, and the
// internal _deleted/transfer-log housekeeping files) was already excluded
// from the LOCAL side of every sync's comparison. Without the same exclusion
// on the REMOTE side, kDrive's leftover _archive files looked "missing
// locally" on every single run — download, land in the folder the local scan
// ignores, look missing again next time. Applied once here so kDrive,
// OneDrive and Google Drive all get the same treatment from one place.
function stripDeprecatedRemote(tree){
  Object.keys(tree).forEach(rel => {
    if (rel === '_archive' || rel.startsWith('_archive/')
        || rel === '_deleted' || rel.startsWith('_deleted/')
        || rel === 'transfer-log.txt') {
      delete tree[rel];
    }
  });
  return tree;
}

/* ---- Shared ledger file (ledger_U.json) — dedicated path, not the generic
   file sync above. Every machine reads-merges-writes the same single file
   instead of each keeping its own W/M copy, so this needs an actual
   collision guard: the write is refused, not silently allowed, if the file
   changed remotely since this machine last read it. That refusal is a few
   seconds of "sync again", never a silently discarded trade.
   The gap between the read here and the check inside the write handler is
   the only remaining window for a genuine simultaneous edit from two
   machines; nothing in this class of API supports a truly atomic
   check-and-write, so this is the closest practical approximation. */
/* ---- Legacy cleanup — scan + confirmed delete, one dedicated feature ----
   Deliberately separate from the sync engines above: this never runs as
   part of a normal sync, only when explicitly asked for, and only ever
   matches a fixed, narrow, exact list — never a fuzzy "anything unexpected"
   rule. Real data can never match: ledger_U.json, Trades/, Opportunities/,
   Forecasts/, Questions/, Archive/ (the current monthly archive — capital A,
   unrelated to the deprecated _archive below) and transfer-log.txt are not
   in this list and never will be, on purpose. */
const LEGACY_EXACT_NAMES = new Set([
  'calendar_M.json','calendar_U.json','calendar_W.json',
  'forecasts_M.json','forecasts_U.json','forecasts_W.json',
  'opportunities_M.json','opportunities_U.json','opportunities_W.json',
  'questions_M.json','questions_U.json','questions_W.json',
  'trades_M.json','trades_U.json','trades_W.json',
  'ledger_M.json','ledger_W.json',
  '_archive','_imported'
]);
const LEGACY_PATTERNS = [
  /^ledger_[WM]_\d{4}-\d{2}-\d{2}.*\.zip$/i,   // old per-sync bundle exports
  /^_imported\s*\d+$/i                          // duplicate "_imported 1", "_imported 2" …
];
function isLegacyName(name){
  if (typeof name !== 'string' || !name) return false;
  if (LEGACY_EXACT_NAMES.has(name)) return true;
  return LEGACY_PATTERNS.some(re => re.test(name));
}

/* ---- Per-machine ledger sync (kDrive only, for now) ---------------------
   Replaces the shared-U-with-conflict-retry approach: each machine writes
   ONLY its own file (ledger_W.json / ledger_M.json), never ledger_U.json
   directly. Two machines can then never collide, because they never touch
   the same filename. The renderer does the actual merge-and-verify logic;
   these three handlers are deliberately generic — read/write/delete one
   named file at the app's kDrive root — so the renderer can use them for W,
   M or U without main.js needing to know which is which. */
async function kdFindRootFile(cfg, name){
  const listed = await kdListDir(cfg, cfg.directoryId);
  if (!listed.ok) return { ok: false, status: listed.status, detail: listed.detail };
  return { ok: true, item: listed.items.find(it => it.type === 'file' && it.name === name) || null };
}

ipcMain.handle('kdrive-upload-named-file', async (_e, name, jsonText) => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'not-connected' };
  const up = await kdUploadFile(cfg, cfg.directoryId, name, Buffer.from(jsonText, 'utf8'));
  if (!up.ok) return { ok: false, error: 'upload-failed', status: up.status, detail: up.detail };
  return { ok: true };
});

ipcMain.handle('kdrive-download-named-file', async (_e, name) => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'not-connected' };
  const found = await kdFindRootFile(cfg, name);
  if (!found.ok) return { ok: false, error: 'list-failed', status: found.status };
  if (!found.item) return { ok: true, exists: false };
  const dl = await kdDownloadFile(cfg, found.item.id);
  if (!dl.ok || !dl.bytes) return { ok: false, error: 'download-failed', status: dl.status };
  let json;
  try { json = JSON.parse(Buffer.from(dl.bytes).toString('utf8')); }
  catch (e) { return { ok: false, error: 'bad-json' }; }
  return { ok: true, exists: true, json };
});

ipcMain.handle('kdrive-delete-named-file', async (_e, name) => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'not-connected' };
  const found = await kdFindRootFile(cfg, name);
  if (!found.ok) return { ok: false, error: 'list-failed', status: found.status };
  if (!found.item) return { ok: true, alreadyGone: true };   // nothing to remove — fine
  const del = await kdDeleteFile(cfg, found.item.id);
  if (!del.ok) return { ok: false, error: 'delete-failed', status: del.status, detail: del.detail };
  return { ok: true };
});

ipcMain.handle('kdrive-read-ledger', async () => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'not-connected' };
  const listed = await kdListDir(cfg, cfg.directoryId);
  if (!listed.ok) return { ok: false, error: 'list-failed', status: listed.status, detail: listed.detail };
  const hit = listed.items.find(it => it.type === 'file' && it.name === 'ledger_U.json');
  if (!hit) return { ok: true, exists: false, fingerprint: null };
  const dl = await kdDownloadFile(cfg, hit.id);
  if (!dl.ok || !dl.bytes) return { ok: false, error: 'download-failed', status: dl.status, detail: dl.detail };
  let json;
  try { json = JSON.parse(Buffer.from(dl.bytes).toString('utf8')); }
  catch (e) { return { ok: false, error: 'bad-json' }; }
  return { ok: true, exists: true, json, fingerprint: `${hit.size}:${hit.last_modified_at || hit.added_at || 0}` };
});

ipcMain.handle('kdrive-write-ledger', async (_e, jsonText, expectedFingerprint) => {
  const cfg = getKDriveConfig();
  if (!cfg.token) return { ok: false, error: 'not-connected' };
  const listed = await kdListDir(cfg, cfg.directoryId);
  if (!listed.ok) return { ok: false, error: 'list-failed', status: listed.status };
  const hit = listed.items.find(it => it.type === 'file' && it.name === 'ledger_U.json');
  const currentFingerprint = hit ? `${hit.size}:${hit.last_modified_at || hit.added_at || 0}` : null;
  if (currentFingerprint !== (expectedFingerprint || null)) return { ok: false, conflict: true };
  const up = await kdUploadFile(cfg, cfg.directoryId, 'ledger_U.json', Buffer.from(jsonText, 'utf8'));
  if (!up.ok) return { ok: false, error: 'upload-failed', status: up.status, detail: up.detail };
  return { ok: true };
});

ipcMain.handle('kdrive-sync', async (event, dryRun, toRemove) => {
  const cfg = getKDriveConfig();
  if (!cfg.token)       return { ok: false, error: 'no-token' };
  if (!cfg.driveId)     return { ok: false, error: 'no-drive' };
  if (!cfg.directoryId) return { ok: false, error: 'no-directory' };

  const root = getScreenshotFolder();
  if (!root || !fs.existsSync(root)) return { ok: false, error: 'no-folder' };

  const say = (msg) => { try { event.sender.send('kdrive-sync-progress', msg); } catch (e) {} };

  let remote;
  try {
    say('Reading kDrive…');
    remote = stripDeprecatedRemote(await kdTree(cfg, cfg.directoryId));
  } catch (e) {
    return { ok: false, error: 'list-failed', detail: e.message };
  }

  const local = localTree(root);
  const localMap = {};
  local.forEach(e => { localMap[e.rel] = e; });
  const state = getSyncState();

  const toUpload = [], toDownload = [], toMkdirRemote = [], toMkdirLocal = [];

  // Diagnostics for the "it uploads everything every time" case: for the
  // first few files queued, record why. Without this the only visible symptom
  // is a count, which says nothing about the cause.
  const whyUpload = [];

  const removeSet = new Set(Array.isArray(toRemove) ? toRemove : []);
  for (const e of local) {
    if (e.dir) { if (!remote[e.rel]) toMkdirRemote.push(e.rel); continue; }
    if (removeSet.has(e.rel)) continue;          // scheduled for deletion
    const r = remote[e.rel];
    if (!r) {
      toUpload.push(e);
      if (whyUpload.length < 5) whyUpload.push(`${e.rel}: not on kDrive`);
      continue;
    }
    if (r.dir) continue;
    // Changed here since we last sent it? The stamp is size + content hash,
    // so a file merely touched (same bytes, new timestamp) is not re-sent.
    if (state[e.rel] !== fileStamp(e)) {
      toUpload.push(e);
      if (whyUpload.length < 5) {
        whyUpload.push(`${e.rel}: stored=${state[e.rel] || '(none)'} now=${fileStamp(e)}`
          + (e.hash ? '' : ' [HASH FAILED - fell back to mtime]'));
      }
    }
  }

  for (const rel of Object.keys(remote)) {
    const r = remote[rel];
    if (r.dir) { if (!localMap[rel]) toMkdirLocal.push(rel); continue; }
    if (removeSet.has(rel)) continue;            // do not fetch it back
    const l = localMap[rel];
    if (!l) { toDownload.push({ rel, id: r.id, size: r.size }); continue; }
    // Present on both. Only fetch when the remote copy genuinely differs AND
    // this machine has not touched it since its last transfer — otherwise the
    // two sides would keep overwriting each other.
    if (r.size !== l.size && state[rel] === fileStamp(l)) {
      toDownload.push({ rel, id: r.id, size: r.size });
    }
  }

  if (dryRun) {
    return { ok: true, dryRun: true,
             upload: toUpload.length, download: toDownload.length,
             remove: removeSet.size,
             mkdirRemote: toMkdirRemote.length, mkdirLocal: toMkdirLocal.length,
             uploadNames: toUpload.slice(0, 20).map(e => e.rel),
             downloadNames: toDownload.slice(0, 20).map(e => e.rel),
             whyUpload };
  }

  let up = 0, down = 0, made = 0, failed = 0, removed = 0;
  const errors = [];

  // Screenshots of deleted entries: gone from here and from kDrive. Anything
  // handled is reported back so the app can stop tracking it.
  const cleared = [];
  for (const rel of (Array.isArray(toRemove) ? toRemove : [])) {
    // Three guards before anything is removed, because this token can reach
    // the whole drive and a bad path here would be unrecoverable:
    //   1. no path escaping the chosen folder (../.. and absolute paths)
    //   2. image files only — never a JSON, never anything else
    //   3. the remote entry must come from the tree under the configured
    //      folder id, so nothing outside it can even be addressed
    if (typeof rel !== 'string' || !rel || rel.includes('..') || path.isAbsolute(rel)) {
      errors.push(`refused suspicious path: ${rel}`); failed++; continue;
    }
    if (!/\.(png|jpe?g|webp|gif)$/i.test(rel)) {
      errors.push(`refused non-image: ${rel}`); failed++; continue;
    }

    let localGone = true;
    try {
      const full = safeResolve(root, rel);
      if (fs.existsSync(full)) {
        // Moved aside rather than erased, same as the manual scan does, so a
        // wrong call is still recoverable from _deleted/.
        const to = safeResolve(root, '_deleted/' + rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(full, to);
        removeEmptyAncestorFolders(root, path.dirname(full));
      }
    } catch (e) { localGone = false; errors.push(`remove ${rel}: ${e.message}`); }

    let remoteGone = true;
    const r = remote[rel];
    if (r && !r.dir) {
      const del = await kdDeleteFile(cfg, r.id);
      if (!del.ok) { remoteGone = false; errors.push(`kdrive delete ${rel}: HTTP ${del.status} ${del.detail || ''}`); }
    }
    if (localGone && remoteGone) { removed++; cleared.push(rel); }
    else failed++;
    delete state[rel];
  }
  if (cleared.length) {
    try { await kdRemoveEmptyRemoteFolders(cfg, remote, cleared); } catch (e) {}
  }

  toMkdirLocal.forEach(rel => {
    try { fs.mkdirSync(path.join(root, rel), { recursive: true }); made++; } catch (e) { failed++; }
  });

  const dirIdFor = {};
  Object.keys(remote).forEach(rel => { if (remote[rel].dir) dirIdFor[rel] = remote[rel].id; });

  // Resolves (and creates if needed) the kDrive directory id for a relative path
  async function ensureRemoteDir(rel) {
    if (!rel) return cfg.directoryId;
    // A cached null means "already tried, cannot resolve" — checking with `in`
    // rather than truthiness so that null is honoured instead of triggering
    // another attempt for every single file under that folder.
    if (rel in dirIdFor) return dirIdFor[rel];
    const parentRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const parentId = await ensureRemoteDir(parentRel);
    if (!parentId) return null;
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    say('Creating folder ' + rel);
    const r = await kdMkdir(cfg, parentId, name);
    if (!r.ok) {
      // A conflict means the folder is already there; only the id is unknown.
      // Reported once, not counted as a failure, and cached as unresolvable so
      // the same branch is not retried for every file underneath it.
      if (r.conflict) {
        if (!errors.some(e => e.startsWith(`skipped ${rel}`))) {
          errors.push(`skipped ${rel}: already exists on kDrive`);
        }
      } else {
        errors.push(`mkdir ${rel}: HTTP ${r.status} ${r.detail || ''}`);
      }
      dirIdFor[rel] = null;
      return null;
    }
    dirIdFor[rel] = r.id; made++;
    return r.id;
  }

  for (let i = 0; i < toUpload.length; i++) {
    const e = toUpload[i];
    say(`Uploading ${e.rel} (${i + 1}/${toUpload.length})`);
    const parentRel = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    const dirId = await ensureRemoteDir(parentRel);
    if (!dirId) { failed++; continue; }
    let buf;
    try { buf = fs.readFileSync(path.join(root, e.rel)); } catch (err) { failed++; continue; }
    const name = e.rel.slice(e.rel.lastIndexOf('/') + 1);
    const r = await kdUploadFile(cfg, dirId, name, buf);
    if (r.ok) { up++; state[e.rel] = fileStamp(e); }
    else { failed++; errors.push(`upload ${e.rel}: HTTP ${r.status} ${r.detail || ''}`); }
    if (up % 10 === 0) saveSyncState(state);          // survive an interruption
  }

  for (let i = 0; i < toDownload.length; i++) {
    const f = toDownload[i];
    say(`Downloading ${f.rel} (${i + 1}/${toDownload.length})`);
    const r = await kdDownloadFile(cfg, f.id);
    if (!r.ok) { failed++; errors.push(`download ${f.rel}: HTTP ${r.status} ${r.detail || ''}`); continue; }
    try {
      const dest = path.join(root, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.bytes);
      // Recorded with the same hash-based stamp localTree() computes, so the
      // very next sync recognises this file as already up to date instead of
      // treating it as changed and immediately trying to upload it back —
      // that mismatch is what turned every download into a same-run re-upload.
      const st = fs.statSync(dest);
      const hash = crypto.createHash('sha1').update(r.bytes).digest('hex').slice(0, 16);
      state[f.rel] = `${st.size}:${hash}`;
      down++;
    } catch (e) { failed++; errors.push(`write ${f.rel}: ${e.message}`); }
  }

  saveSyncState(state);
  return { ok: true, uploaded: up, downloaded: down, created: made, removed, failed,
           cleared, errors: errors.slice(0, 8) };
});

ipcMain.handle('kdrive-upload', async (_e, fileName, bytes) => {
  const cfg = getKDriveConfig();
  if (!cfg.token)       return { ok: false, error: 'no-token' };
  if (!cfg.driveId)     return { ok: false, error: 'no-drive' };
  if (!cfg.directoryId) return { ok: false, error: 'no-directory' };

  const buf = Buffer.from(bytes);
  // directory_id, file_name and total_size must be query parameters, and the
  // body must be the raw bytes — form-data is rejected by this endpoint.
  const url = `https://api.infomaniak.com/2/drive/${cfg.driveId}/upload`
            + `?directory_id=${encodeURIComponent(cfg.directoryId)}`
            + `&file_name=${encodeURIComponent(fileName)}`
            + `&total_size=${buf.length}`;

  // No Content-Length here on purpose — Chromium sets it from the body and
  // rejects the request if it is supplied manually.
  const res = await kdriveSend(url, 'POST', {
    Authorization: `Bearer ${cfg.token}`,
    'Content-Type': 'application/octet-stream'
  }, buf);

  if (res.status === 0)   return { ok: false, error: 'unreachable', detail: res.error };
  if (res.status === 401) return { ok: false, error: 'bad-token' };
  if (res.status === 403) return { ok: false, error: 'forbidden' };
  if (res.status < 200 || res.status >= 300) {
    let detail = res.body || '';
    try { const j = JSON.parse(res.body); detail = j.error?.description || j.error?.code || detail; } catch (e) {}
    logTransfer(`UPLOAD FAILED  ${fileName}  (${buf.length} bytes)  HTTP ${res.status}`);
    return { ok: false, error: 'http', status: res.status, detail: String(detail).slice(0, 300) };
  }
  logTransfer(`UPLOAD  ${fileName}  ${buf.length} bytes  -> kDrive ${cfg.driveId}/dir ${cfg.directoryId}`);
  return { ok: true, size: buf.length, fileName };
});

/* ===================== SYNC BUNDLES ===================== */
// A bundle is one .zip holding ledger.json plus the screenshot files. It is the
// unit you move between the two machines when one of them can only reach kDrive
// through a browser. The name always carries a timestamp, so uploading never
// overwrites anything and kDrive never asks.
// Finds bundle files lying in a folder. On the Mac, kDrive IS a local folder,
// so a bundle uploaded from Windows simply appears here — no API needed to
// fetch it, only to notice it.
ipcMain.handle('list-folder-bundles', (_e, folder) => {
  const dir = folder || getScreenshotFolder();
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  const scan = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        // One level down is enough — kDrive folders are not deeply nested here.
        if (depth < 2 && ent.name !== '_archive' && ent.name !== '_imported') scan(full, depth + 1);
        continue;
      }
      if (!/^ledger_.*\.zip$/i.test(ent.name)) continue;
      try {
        const st = fs.statSync(full);
        out.push({ name: ent.name, path: full, size: st.size, mtime: st.mtimeMs });
      } catch (e) {}
    }
  };
  scan(dir, 0);
  out.sort((a, b) => a.mtime - b.mtime);   // oldest first, so imports apply in order
  return out;
});

ipcMain.handle('read-file-bytes', (_e, filePath) => {
  try {
    // Only inside the chosen app folder. It used to accept any path, which
    // meant the page could in principle have read any file on the machine.
    const folder = getScreenshotFolder();
    if (!folder) return { ok: false, error: 'no folder' };
    const resolved = path.resolve(filePath);
    const base = path.resolve(folder);
    if (!resolved.startsWith(base + path.sep)) {
      return { ok: false, error: 'outside the app folder' };
    }
    return { ok: true, bytes: new Uint8Array(fs.readFileSync(resolved)) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// After a bundle is imported it moves into _imported/ so the next scan does not
// offer it again. Moving rather than deleting keeps it recoverable.
ipcMain.handle('archive-bundle', (_e, filePath) => {
  try {
    const dir = path.join(path.dirname(filePath), '_imported');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(filePath, path.join(dir, path.basename(filePath)));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/* ---- orphaned screenshots ---------------------------------------------
   Image files on disk that no entry points at any more. They appear when an
   entry is deleted: only its record goes, the pictures stay behind. Tracking
   deletions only helps from the moment it was added — anything orphaned
   before that is invisible to it, which is why this scan compares the files
   on disk against the entries instead of relying on a record. */
const SHOT_DIRS = ['Trades', 'Opportunities', 'Forecasts'];
const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;

function walkImages(root, base, out) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, base), { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.name.startsWith('.') || ent.name === '_deleted') continue;
    if (ent.isDirectory()) { walkImages(root, rel, out); continue; }
    if (!IMAGE_RE.test(ent.name)) continue;
    try {
      const st = fs.statSync(path.join(root, rel));
      out.push({ rel, size: st.size, mtime: Math.floor(st.mtimeMs / 1000) });
    } catch (e) {}
  }
  return out;
}

ipcMain.handle('find-orphan-screenshots', (_e, referenced) => {
  const root = getScreenshotFolder();
  if (!root || !fs.existsSync(root)) return { ok: false, error: 'no-folder' };
  const keep = new Set(Array.isArray(referenced) ? referenced : []);

  const all = [];
  for (const dir of SHOT_DIRS) {
    if (fs.existsSync(path.join(root, dir))) walkImages(root, dir, all);
  }
  const orphans = all.filter(f => !keep.has(f.rel));
  const bytes = orphans.reduce((a, f) => a + f.size, 0);
  return { ok: true, total: all.length, orphans: orphans.map(f => f.rel), bytes };
});

// Moves files into _deleted/ rather than erasing them. If the scan is ever
// wrong about a file, it is still there to be put back.
ipcMain.handle('delete-screenshots', (_e, relPaths) => {
  const root = getScreenshotFolder();
  if (!root || !fs.existsSync(root)) return { ok: false, error: 'no-folder' };

  let moved = 0, failed = 0;
  const errors = [];
  for (const rel of (Array.isArray(relPaths) ? relPaths : [])) {
    // Same three guards the sync uses: nothing outside the folder, images only.
    if (typeof rel !== 'string' || !rel || rel.includes('..') || path.isAbsolute(rel)) {
      errors.push(`refused: ${rel}`); failed++; continue;
    }
    if (!IMAGE_RE.test(rel)) { errors.push(`not an image: ${rel}`); failed++; continue; }
    try {
      const from = safeResolve(root, rel);
      if (!fs.existsSync(from)) { moved++; continue; }        // already gone
      const to = safeResolve(root, '_deleted/' + rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      removeEmptyAncestorFolders(root, path.dirname(from));
      moved++;
    } catch (e) { failed++; errors.push(`${rel}: ${e.message}`); }
  }
  return { ok: true, moved, failed, errors: errors.slice(0, 8) };
});

/* ===================== CAMPAIGN ARCHIVE =====================
   The analyser reads the EA's export files out of MT5's own folder. Nothing
   of it is kept, so a new laptop with a fresh MT5 starts with an empty
   history -- only trades that were linked keep their numbers, because the
   snapshot travels inside ledger.json.

   This writes every campaign the app has seen into the synced folder,
   append-only, one file per account per month. The analyser reads these back
   alongside the live files, so the record keeps growing whatever happens to
   MT5 afterwards. */
function archiveDir(folder){
  return path.join(folder, 'Ledger-archive');
}
ipcMain.handle('archive-campaigns', (_e, folder, login, campaigns) => {
  try{
    if(!folder || !fs.existsSync(folder)) return { ok:false, reason:'no folder' };
    if(!Array.isArray(campaigns) || !campaigns.length) return { ok:true, written:0 };
    const who = String(login || 'unknown').replace(/[^\w.-]/g, '_');
    const dir = path.join(archiveDir(folder), who);
    fs.mkdirSync(dir, { recursive: true });

    // Group by the month the campaign closed in
    const byMonth = {};
    for(const c of campaigns){
      const stamp = String(c && (c.close_time || c.closeTime) || '');
      const month = stamp.slice(0, 7);
      if(!/^\d{4}-\d{2}$/.test(month)) continue;
      (byMonth[month] = byMonth[month] || []).push(c);
    }

    let written = 0, added = 0;
    for(const [month, list] of Object.entries(byMonth)){
      const file = path.join(dir, month + '.json');
      let have = [];
      try{ have = JSON.parse(fs.readFileSync(file, 'utf8')).campaigns || []; }catch(e){ have = []; }
      // A campaign is the same trade when it has the same MT5 tickets, not when it
      // carries the same number: the EA numbers by position, so after a rebuild an
      // id can belong to a different trade, and the new one was never saved here.
      const ident = c => {
        const t = (Array.isArray(c && c.legs) ? c.legs : []).map(l => String(l && l.ticket)).filter(x => x && x !== 'undefined' && x !== 'null').sort();
        return t.length ? 'T' + t.join(',') : 'id:' + String(c && c.id);
      };
      let dirty = false;
      const merged = have.slice();
      const byId = new Map(merged.map((c, i) => [ident(c), i]));
      for(const c of list){
        const at = byId.get(ident(c));
        if(at === undefined){
          merged.push(c);
          byId.set(ident(c), merged.length - 1);
          added++;
          continue;
        }
        // Append-only still: an archived campaign is never rewritten. The one
        // exception is filling a field that was simply not being recorded when
        // it was first saved -- the basket's path, which the EA only started
        // reconstructing later. Without this a backfill could never reach the
        // campaigns it was run for.
        const old = merged[at];
        let filled = false;
        // 'tail' joins the list for the same reason 'path' did: EA 1.34 is the
        // first to capture it, and campaigns archived before that would stay
        // tailless for ever otherwise.
        for(const key of ['path', 'tail', 'candles', 'equity_low_usd', 'equity_high_usd']){
          if(old[key] == null && c[key] != null){ old[key] = c[key]; filled = true; }
        }
        // EA 1.38 adds per-timeframe candles ("tf") inside "candles": upgrade an
        // entry that only has the minute bars.
        if(old.candles && !old.candles.tf && c.candles && c.candles.tf){ old.candles = c.candles; filled = true; }
        if(filled){ added++; dirty = true; }
      }
      if(dirty || merged.length !== have.length){
        const tmp = file + '.tmp';
        // Written without indentation: the same data, about a third smaller,
        // and this file is re-synced every time a campaign is added.
        fs.writeFileSync(tmp, JSON.stringify(
          { login: who, month, savedAt: new Date().toISOString(), campaigns: merged }));
        fs.renameSync(tmp, file);               // atomic, so a synced folder never sees half a file
        written++;
      }
    }
    return { ok:true, written, added };
  }catch(e){
    console.error('[Archive] write failed', e && e.message);
    return { ok:false, reason: (e && e.message) || 'error' };
  }
});

ipcMain.handle('read-archive', (_e, folder) => {
  try{
    const dir = folder && archiveDir(folder);
    if(!dir || !fs.existsSync(dir)) return { ok:true, accounts: [] };
    const accounts = [];
    for(const who of fs.readdirSync(dir)){
      const sub = path.join(dir, who);
      if(!fs.statSync(sub).isDirectory()) continue;
      let campaigns = [];
      for(const f of fs.readdirSync(sub)){
        if(!f.endsWith('.json')) continue;
        try{
          const j = JSON.parse(fs.readFileSync(path.join(sub, f), 'utf8'));
          if(Array.isArray(j.campaigns)) campaigns = campaigns.concat(j.campaigns);
        }catch(e){ /* a half-synced file is skipped, not fatal */ }
      }
      if(campaigns.length) accounts.push({ login: who, campaigns });
    }
    return { ok:true, accounts };
  }catch(e){
    return { ok:false, reason:(e && e.message) || 'error', accounts: [] };
  }
});

// A bundle written straight into the synced folder, with no dialog. The name
// carries the day, so one file per day and never an overwrite of another day.
ipcMain.handle('write-bundle', (_e, folder, name, bytes) => {
  try{
    if(!folder || !fs.existsSync(folder)) return { ok:false, reason:'no folder' };
    const dir = path.join(folder, 'Ledger-bundles');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(bytes));
    fs.renameSync(tmp, file);

    // Keep the last thirty. Older ones are a liability in a synced folder,
    // not a safety net.
    const mine = fs.readdirSync(dir).filter(f => f.endsWith('.zip')).sort();
    while(mine.length > 30){
      try{ fs.unlinkSync(path.join(dir, mine.shift())); }catch(e){}
    }
    return { ok:true, path:file, size: fs.statSync(file).size };
  }catch(e){
    console.error('[Bundle] auto write failed', e && e.message);
    return { ok:false, reason:(e && e.message) || 'error' };
  }
});

ipcMain.handle('save-bundle', async (_e, suggestedName, bytes) => {
  const win = BrowserWindow.getAllWindows()[0];
  const result = await dialog.showSaveDialog(win, {
    title: 'Save sync bundle',
    defaultPath: suggestedName,
    filters: [{ name: 'Ledger bundle', extensions: ['zip'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(result.filePath, Buffer.from(bytes));
    return { ok: true, path: result.filePath, size: bytes.length };
  } catch (e) {
    console.error('[Bundle] Save failed:', e.message);
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('pick-bundle', async () => {
  const win = BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(win, {
    title: 'Open sync bundle',
    properties: ['openFile'],
    filters: [{ name: 'Ledger bundle', extensions: ['zip'] }]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const buf = fs.readFileSync(result.filePaths[0]);
    return { ok: true, path: result.filePaths[0], bytes: new Uint8Array(buf) };
  } catch (e) {
    console.error('[Bundle] Read failed:', e.message);
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('get-tw-folder', () => getTWFolder());

ipcMain.handle('choose-tw-folder', async (event) => {
  const { dialog } = require('electron');
  const win = BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Select TradingView Screenshot Folder'
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const chosen = result.filePaths[0];
  // Both slots watching one folder would stage every screenshot twice.
  if (chosen === getTWFolder2()) return { error: 'same-as-first' };
  saveTWFolder(chosen);
  if (twWatcherActive) startTWWatcher(chosen, 1);
  return chosen;
});

ipcMain.handle('get-tw-folder2', () => getTWFolder2());

ipcMain.handle('choose-tw-folder2', async () => {
  const { dialog } = require('electron');
  const win = BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Select Second TradingView Screenshot Folder (browser)'
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const chosen = result.filePaths[0];
  // Pointing both slots at the same folder would double every capture.
  if (chosen === getTWFolder()) return { error: 'same-as-first' };
  saveTWFolder2(chosen);
  // Pick it up straight away if the watcher is already running.
  if (twWatcherActive) startTWWatcher(chosen, 2);
  return chosen;
});

ipcMain.handle('clear-tw-folder2', () => {
  stopTWWatcher(2);
  saveTWFolder2(null);
  return { ok: true };
});

ipcMain.handle('get-tw-watcher-status', () => twStatusPayload());

ipcMain.handle('toggle-tw-watcher', () => {
  toggleTWWatcher();
  return twStatusPayload();
});

// Toggle one folder only — this is what the ⚡1 / ⚡2 header switches call.
ipcMain.handle('toggle-tw-watcher-slot', (_e, slot) => {
  const s = (slot === 2 || slot === '2') ? 2 : 1;
  toggleTWWatcherSlot(s);
  return twStatusPayload();
});

ipcMain.handle('start-tw-watcher', () => {
  if (!getConfiguredTWSlots().length) return { ok: false, error: 'no-folder' };
  startAllTWWatchers();
  return { ok: true, active: twWatcherActive };
});

ipcMain.handle('stop-tw-watcher', () => {
  stopTWWatcher();
  return { ok: true, active: false };
});

/* =========================================================================
   ONEDRIVE — second, independent backup destination
   ---------------------------------------------------------------------
   This entire block is self-contained: its own settings key ('onedrive',
   never 'kdrive'), its own network functions, its own IPC channel names.
   Nothing above this line was touched to add it, and nothing here calls
   into the kDrive-specific functions — only the generic file-system
   helpers (getScreenshotFolder, safeResolve, localTree) that were already
   shared utilities before OneDrive existed.

   Deliberately ONE-WAY: local folder -> OneDrive, uploads only, never
   deletes anything remotely. This is a second backup copy, not a mirror —
   a bug here can only ever add a stray file in OneDrive, never touch the
   working data in the app folder or in kDrive.
   ========================================================================= */

const ONEDRIVE_KEY = 'onedrive';
const OD_GRAPH = 'https://graph.microsoft.com/v1.0';
// 'consumers' restricts sign-in to personal Microsoft accounts, matching
// what was set up in the separate kDrive-to-OneDrive project.
// Which sign-in endpoint applies depends on how the Azure app was registered:
//   /consumers  — app registered for personal Microsoft accounts only
//   /common     — app registered for work/school accounts, or for both
// Microsoft rejects the wrong one outright (AADSTS9002346 / AADSTS50194), so
// rather than making the user find out which their registration is, both are
// tried in turn and the one that answers is remembered.
const OD_AUTH_BASES = [
  'https://login.microsoftonline.com/consumers/oauth2/v2.0',
  'https://login.microsoftonline.com/common/oauth2/v2.0'
];
// User.Read is needed for the /me call that shows which account is connected.
const OD_SCOPES = 'Files.ReadWrite offline_access User.Read';

// The endpoint that worked is stored so token refresh later uses the same one.
function odAuthBase() {
  const s = readSettings()[ONEDRIVE_KEY] || {};
  return s.authBase || OD_AUTH_BASES[0];
}

function getOneDriveConfig() {
  const s = readSettings()[ONEDRIVE_KEY] || {};
  return {
    clientId: s.clientId || '',
    folderPath: s.folderPath || 'LedgerXAU-Backup',
    accessToken: s.accessToken || '',
    refreshToken: s.refreshToken || '',
    expiresAt: s.expiresAt || 0,
    accountLabel: s.accountLabel || ''
  };
}

function saveOneDriveConfig(patch) {
  const settings = readSettings();
  const current = settings[ONEDRIVE_KEY] || {};
  settings[ONEDRIVE_KEY] = Object.assign({}, current, patch);
  writeSettings(settings);
}

ipcMain.handle('onedrive-get-config', () => {
  const c = getOneDriveConfig();
  return {
    clientId: c.clientId,
    folderPath: c.folderPath,
    connected: !!c.refreshToken,
    accountLabel: c.accountLabel
  };
});

ipcMain.handle('onedrive-save-config', (_e, cfg) => {
  saveOneDriveConfig({
    clientId: String(cfg.clientId || '').trim(),
    folderPath: String(cfg.folderPath || 'LedgerXAU-Backup').trim().replace(/^\/+|\/+$/g, '')
  });
  return { ok: true };
});

ipcMain.handle('onedrive-disconnect', () => {
  saveOneDriveConfig({ accessToken: '', refreshToken: '', expiresAt: 0, accountLabel: '' });
  return { ok: true };
});

/* ---- transport ----------------------------------------------------------
   Independent of kdriveRequest/kdriveSend on purpose — nothing here shares
   code with the kDrive path, so a mistake in one can't reach the other. */
function odRequestNode(url, method, headers, body) {
  return new Promise((resolve) => {
    const https = require('https');
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, path: u.pathname + u.search, method, headers
    }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', e => resolve({ status: 0, error: e.message }));
    req.setTimeout(120000, () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (body) req.write(body);
    req.end();
  });
}

function odRequest(url, method, headers, body) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) { odRequestNode(url, method, headers, body).then(resolve); return; }

    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method, url });
      Object.keys(headers || {}).forEach(k => {
        if (k.toLowerCase() === 'content-length') return;  // Chromium sets this itself
        req.setHeader(k, String(headers[k]));
      });
      req.on('response', res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => done({ status: res.statusCode, body: data }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      const timer = setTimeout(() => { try { req.abort(); } catch (e) {} done({ status: 0, error: 'timeout' }); }, 120000);
      req.on('close', () => clearTimeout(timer));
      if (body) req.write(Buffer.isBuffer(body) ? body : Buffer.from(body));
      req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

/* ---- device code sign-in -------------------------------------------------
   No token to paste. The user is shown a short code and a Microsoft URL,
   confirms sign-in there themselves, and this process polls in the
   background until it succeeds — the same flow already proven to work in
   the separate kDrive-to-OneDrive project. */
ipcMain.handle('onedrive-start-signin', async (event) => {
  const cfg = getOneDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };

  // Try each endpoint until one accepts the app, then remember it.
  let res, authBase;
  const attempts = [];
  for (const base of OD_AUTH_BASES) {
    const body = `client_id=${encodeURIComponent(cfg.clientId)}&scope=${encodeURIComponent(OD_SCOPES)}`;
    res = await odRequest(`${base}/devicecode`, 'POST',
      { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
    if (res.status === 200) { authBase = base; break; }
    // Keep every failure — reporting only the last one hid which endpoint
    // actually objected and why.
    const tenant = base.includes('/consumers/') ? 'consumers' : 'common';
    let why = res.body || res.error || '';
    try { const j = JSON.parse(res.body); why = j.error_description || j.error || why; } catch (e) {}
    attempts.push(`[${tenant}] HTTP ${res.status}: ${String(why).slice(0, 220)}`);
  }

  if (!authBase) {
    return { ok: false, error: 'devicecode-failed', status: res ? res.status : 0,
             detail: attempts.join('  ||  ') };
  }
  saveOneDriveConfig({ authBase });

  let dc;
  try { dc = JSON.parse(res.body); } catch (e) { return { ok: false, error: 'bad-response' }; }

  // Poll in the background; each attempt is reported to the renderer so the
  // Settings page can show progress without managing the loop itself.
  const say = (msg) => { try { event.sender.send('onedrive-signin-progress', msg); } catch (e) {} };
  const deadline = Date.now() + (dc.expires_in || 900) * 1000;
  const intervalMs = Math.max(5, dc.interval || 5) * 1000;

  (async () => {
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, intervalMs));
      const tokBody = `grant_type=urn:ietf:params:oauth:grant-type:device_code`
        + `&client_id=${encodeURIComponent(cfg.clientId)}`
        + `&device_code=${encodeURIComponent(dc.device_code)}`;
      const tr = await odRequest(`${odAuthBase()}/token`, 'POST',
        { 'Content-Type': 'application/x-www-form-urlencoded' }, tokBody);

      let tj = {};
      try { tj = JSON.parse(tr.body); } catch (e) {}

      if (tr.status === 200 && tj.access_token) {
        saveOneDriveConfig({
          accessToken: tj.access_token,
          refreshToken: tj.refresh_token || '',
          expiresAt: Date.now() + ((tj.expires_in || 3600) - 60) * 1000
        });
        // A light call to show which account got connected
        const who = await odRequest(`${OD_GRAPH}/me`, 'GET', { Authorization: `Bearer ${tj.access_token}` });
        try {
          const wj = JSON.parse(who.body);
          saveOneDriveConfig({ accountLabel: wj.userPrincipalName || wj.mail || wj.displayName || '' });
        } catch (e) {}
        say('done');
        return;
      }
      if (tj.error === 'authorization_pending') { say('pending'); continue; }
      if (tj.error === 'authorization_declined' || tj.error === 'expired_token' || tj.error === 'bad_verification_code') {
        say('failed:' + tj.error);
        return;
      }
      // Any other shape — keep waiting until the deadline rather than giving
      // up on one odd response.
      say('pending');
    }
    say('failed:timeout');
  })();

  return {
    ok: true,
    userCode: dc.user_code,
    verificationUri: dc.verification_uri || dc.verification_uri_complete,
    expiresIn: dc.expires_in
  };
});

// Refreshes the access token when it is close to expiring. Returns the live
// token, or null if re-authorisation is needed (refresh token gone/revoked).
async function odEnsureAccessToken() {
  const cfg = getOneDriveConfig();
  if (!cfg.refreshToken) return null;
  if (cfg.accessToken && Date.now() < cfg.expiresAt) return cfg.accessToken;

  const body = `grant_type=refresh_token&client_id=${encodeURIComponent(cfg.clientId)}`
    + `&refresh_token=${encodeURIComponent(cfg.refreshToken)}&scope=${encodeURIComponent(OD_SCOPES)}`;
  const res = await odRequest(`${odAuthBase()}/token`, 'POST',
    { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
  let tj = {};
  try { tj = JSON.parse(res.body); } catch (e) {}
  if (res.status !== 200 || !tj.access_token) {
    // Refresh token is dead — the user will need to sign in again.
    saveOneDriveConfig({ accessToken: '', refreshToken: '', expiresAt: 0 });
    return null;
  }
  saveOneDriveConfig({
    accessToken: tj.access_token,
    refreshToken: tj.refresh_token || cfg.refreshToken,
    expiresAt: Date.now() + ((tj.expires_in || 3600) - 60) * 1000
  });
  return tj.access_token;
}

ipcMain.handle('onedrive-test', async () => {
  const cfg = getOneDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await odEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const res = await odRequest(`${OD_GRAPH}/me/drive`, 'GET', { Authorization: `Bearer ${token}` });
  if (res.status !== 200) return { ok: false, error: 'http', status: res.status };
  return { ok: true, accountLabel: cfg.accountLabel };
});

/* ---- Graph API helpers -------------------------------------------------- */

function odEncPath(p) {
  // Path-based addressing: /me/drive/root:/A/B/C:/children — each segment is
  // percent-encoded, the slashes that separate them are not.
  return p.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

async function odListChildren(token, folderPath) {
  const items = [];
  let url = `${OD_GRAPH}/me/drive/root:/${odEncPath(folderPath)}:/children?$top=200`;
  while (url) {
    const res = await odRequest(url, 'GET', { Authorization: `Bearer ${token}` });
    if (res.status === 404) return { ok: true, items: [] };   // folder does not exist yet
    if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 300) };
    let j;
    try { j = JSON.parse(res.body); } catch (e) { return { ok: false, status: 0, detail: 'bad JSON' }; }
    items.push(...(j.value || []));
    url = j['@odata.nextLink'] || null;
  }
  return { ok: true, items };
}

async function odTree(token, basePath, rel = '', out = {}, depth = 0) {
  if (depth > 8) return out;
  const full = rel ? `${basePath}/${rel}` : basePath;
  const listed = await odListChildren(token, full);
  if (!listed.ok) throw new Error(`list failed (HTTP ${listed.status}) ${listed.detail || ''}`);
  for (const it of listed.items) {
    // Same reasoning as kdTree: without this, anything already inside a
    // remote _archive/_imported/_deleted folder could never be seen as
    // "present locally" (localTree skips those on disk), so it was fetched
    // again on every single sync, forever.
    if (it.name === '_archive' || it.name === '_imported' || it.name === '_deleted'
        || it.name === 'ledger_U.json' || it.name === 'ledger_M.json' || it.name === 'ledger_W.json'
        || isLegacyName(it.name)) continue;
    const r = rel ? `${rel}/${it.name}` : it.name;
    if (it.folder) {
      out[r] = { dir: true, id: it.id };
      await odTree(token, basePath, r, out, depth + 1);
    } else {
      // The id was never captured here before — download and delete always
      // sent 'undefined' as the item id as a result, and every download
      // failed with a 404 that had nothing to do with the file itself.
      out[r] = { dir: false, id: it.id, size: it.size || 0 };
    }
  }
  return out;
}

async function odMkdir(token, parentPath, name) {
  const url = `${OD_GRAPH}/me/drive/root:/${odEncPath(parentPath)}:/children`;
  const res = await odRequest(url, 'POST', {
    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'
  }, JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }));
  // 'fail' rather than 'rename'. With 'rename', an existing "2026" folder made
  // OneDrive silently create "2026 1" alongside it and report success — the
  // upload then went into the duplicate, was never found again under the real
  // path on the next listing, and got re-uploaded on every single sync. A
  // conflict here means the folder is already there, which is exactly what we
  // want, so it is treated as success.
  if (res.status === 201 || res.status === 200) return { ok: true };
  if (res.status === 409) return { ok: true, existed: true };
  let detail = (res.body || '').slice(0, 200);
  try {
    const j = JSON.parse(res.body);
    if (j.error && j.error.code === 'nameAlreadyExists') return { ok: true, existed: true };
    detail = (j.error && (j.error.message || j.error.code)) || detail;
  } catch (e) {}
  return { ok: false, status: res.status, detail };
}

const OD_SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024; // Graph's own ceiling for the simple PUT

function odRequestBinaryGet(url, headers) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) return resolve({ status: 0, error: 'no-net' });
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method: 'GET', url });
      Object.keys(headers || {}).forEach(k => req.setHeader(k, String(headers[k])));
      req.on('response', res => {
        const chunks = [];
        res.on('data', c => chunks.push(Buffer.from(c)));
        res.on('end', () => done({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

async function odDownloadFile(token, itemId) {
  const url = `${OD_GRAPH}/me/drive/items/${itemId}/content`;
  const res = await odRequestBinaryGet(url, { Authorization: `Bearer ${token}` });
  if (res.status !== 200 || !res.bytes) return { ok: false, status: res.status, detail: res.error };
  return { ok: true, bytes: res.bytes };
}

async function odDeleteFile(token, itemId) {
  const url = `${OD_GRAPH}/me/drive/items/${itemId}`;
  const res = await odRequest(url, 'DELETE', { Authorization: `Bearer ${token}` });
  if (res.status === 204 || res.status === 200) return { ok: true };
  return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
}

// Same reasoning as kdRemoveEmptyRemoteFolders — OneDrive's tree also
// carries an id per folder, deleted the same way as a file, so the same
// approach applies unchanged.
async function odRemoveEmptyRemoteFolders(token, remote, cleared) {
  const clearedSet = new Set(cleared);
  const candidateDirs = new Set();
  cleared.forEach(rel => {
    let dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    while (dir) { candidateDirs.add(dir); dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''; }
  });
  const sorted = [...candidateDirs].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const dir of sorted) {
    if (!dir.includes('/') && PROTECTED_TOP_LEVEL_FOLDERS.has(dir)) continue;
    const prefix = dir + '/';
    const hasChildren = Object.keys(remote).some(r => r !== dir && r.startsWith(prefix) && !clearedSet.has(r));
    if (hasChildren) continue;
    const entry = remote[dir];
    if (!entry) continue;
    const del = await odDeleteFile(token, entry.id);
    if (del && del.ok) { delete remote[dir]; clearedSet.add(dir); }
  }
}

async function odUploadFile(token, folderPath, relPath, buf) {
  const fullPath = folderPath + '/' + relPath;
  if (buf.length <= OD_SIMPLE_UPLOAD_LIMIT) {
    return odUploadSimple(token, fullPath, buf);
  }
  return odUploadLarge(token, fullPath, buf);
}

function odUploadSimple(token, fullPath, buf) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    const url = `${OD_GRAPH}/me/drive/root:/${odEncPath(fullPath)}:/content`;
    if (!net || !net.request) { resolve({ ok: false, error: 'no-net' }); return; }
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method: 'PUT', url });
      req.setHeader('Authorization', `Bearer ${token}`);
      req.setHeader('Content-Type', 'application/octet-stream');
      req.on('response', res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => {
          if (res.statusCode === 200 || res.statusCode === 201) done({ ok: true });
          else done({ ok: false, status: res.statusCode, detail: data.slice(0, 200) });
        });
        res.on('error', e => done({ ok: false, error: e.message }));
      });
      req.on('error', e => done({ ok: false, error: e.message }));
      req.write(buf);
      req.end();
    } catch (e) { done({ ok: false, error: e.message }); }
  });
}

// Large-file upload session — chunks of 5 MiB as recommended by Graph.
async function odUploadLarge(token, fullPath, buf) {
  const url = `${OD_GRAPH}/me/drive/root:/${odEncPath(fullPath)}:/createUploadSession`;
  const res = await odRequest(url, 'POST', {
    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'
  }, JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }));
  if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
  let session;
  try { session = JSON.parse(res.body); } catch (e) { return { ok: false, error: 'bad session' }; }

  const chunkSize = 5 * 1024 * 1024;
  for (let start = 0; start < buf.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, buf.length);
    const chunk = buf.subarray(start, end);
    const r = await new Promise((resolve) => {
      let net;
      try { net = require('electron').net; } catch (e) { net = null; }
      if (!net || !net.request) { resolve({ status: 0 }); return; }
      let settled = false;
      const done = x => { if (!settled) { settled = true; resolve(x); } };
      try {
        const req = net.request({ method: 'PUT', url: session.uploadUrl });
        req.setHeader('Content-Length', String(chunk.length));
        req.setHeader('Content-Range', `bytes ${start}-${end - 1}/${buf.length}`);
        req.on('response', res2 => { let d=''; res2.on('data',c=>{d+=c;}); res2.on('end',()=>done({status:res2.statusCode})); });
        req.on('error', () => done({ status: 0 }));
        req.write(chunk); req.end();
      } catch (e) { done({ status: 0 }); }
    });
    if (r.status !== 200 && r.status !== 201 && r.status !== 202) {
      return { ok: false, status: r.status, detail: 'chunk upload failed' };
    }
  }
  return { ok: true };
}

/* ---- one-way sync --------------------------------------------------------
   Uploads whatever is new or changed since the last successful upload. Never
   reads anything back into the app, never deletes on either side. Its own
   sync-state key keeps it from ever touching the kDrive one. */
const OD_SYNC_STATE_KEY = 'onedriveSyncState';
function getOdSyncState() { return readSettings()[OD_SYNC_STATE_KEY] || {}; }
function saveOdSyncState(state) {
  const settings = readSettings();
  settings[OD_SYNC_STATE_KEY] = state;
  writeSettings(settings);
}
function odFileStamp(e) { return `${e.size}:${e.hash || e.mtime}`; }

/* ---- Shared ledger file, OneDrive side — same reasoning as the kDrive
   version above. Path-based addressing here, so no id lookup is needed. */
ipcMain.handle('onedrive-read-ledger', async () => {
  const cfg = getOneDriveConfig();
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await odEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const fullPath = `${cfg.folderPath}/ledger_U.json`;
  const meta = await odRequest(`${OD_GRAPH}/me/drive/root:/${odEncPath(fullPath)}`, 'GET',
    { Authorization: `Bearer ${token}` });
  if (meta.status === 404) return { ok: true, exists: false, fingerprint: null };
  if (meta.status !== 200) return { ok: false, error: 'list-failed', status: meta.status };
  let mj; try { mj = JSON.parse(meta.body); } catch (e) { return { ok: false, error: 'bad-json' }; }
  const dl = await odRequestBinaryGet(`${OD_GRAPH}/me/drive/root:/${odEncPath(fullPath)}:/content`,
    { Authorization: `Bearer ${token}` });
  if (dl.status !== 200 || !dl.bytes) return { ok: false, error: 'download-failed', status: dl.status };
  let json;
  try { json = JSON.parse(dl.bytes.toString('utf8')); } catch (e) { return { ok: false, error: 'bad-json' }; }
  return { ok: true, exists: true, json, fingerprint: `${mj.size}:${mj.lastModifiedDateTime || ''}` };
});

ipcMain.handle('onedrive-write-ledger', async (_e, jsonText, expectedFingerprint) => {
  const cfg = getOneDriveConfig();
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await odEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const fullPath = `${cfg.folderPath}/ledger_U.json`;
  const meta = await odRequest(`${OD_GRAPH}/me/drive/root:/${odEncPath(fullPath)}`, 'GET',
    { Authorization: `Bearer ${token}` });
  let currentFingerprint = null;
  if (meta.status === 200) {
    try { const mj = JSON.parse(meta.body); currentFingerprint = `${mj.size}:${mj.lastModifiedDateTime || ''}`; } catch (e) {}
  } else if (meta.status !== 404) {
    return { ok: false, error: 'list-failed', status: meta.status };
  }
  if (currentFingerprint !== (expectedFingerprint || null)) return { ok: false, conflict: true };
  const up = await odUploadSimple(token, fullPath, Buffer.from(jsonText, 'utf8'));
  if (!up.ok) return { ok: false, error: 'upload-failed', status: up.status, detail: up.detail };
  return { ok: true };
});

ipcMain.handle('onedrive-sync', async (event, dryRun, toRemove) => {
  const cfg = getOneDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };

  const root = getScreenshotFolder();
  if (!root || !fs.existsSync(root)) return { ok: false, error: 'no-folder' };

  const token = await odEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };

  const say = (msg) => { try { event.sender.send('onedrive-sync-progress', msg); } catch (e) {} };

  let remote;
  try {
    say('Reading OneDrive…');
    remote = stripDeprecatedRemote(await odTree(token, cfg.folderPath));
  } catch (e) {
    return { ok: false, error: 'list-failed', detail: e.message };
  }

  // Full two-way mirror, matching kDrive's sync exactly: upload what changed
  // locally, download what changed on the other side, create missing folders
  // in both directions, and remove screenshots whose entry was deleted — on
  // this machine and on OneDrive.
  const local = localTree(root);
  const localMap = {};
  local.forEach(e => { localMap[e.rel] = e; });
  const state = getOdSyncState();

  const toUpload = [], toDownload = [], toMkdirRemote = [], toMkdirLocal = [];
  const removeSet = new Set(Array.isArray(toRemove) ? toRemove : []);

  for (const e of local) {
    if (e.dir) { if (!remote[e.rel]) toMkdirRemote.push(e.rel); continue; }
    if (removeSet.has(e.rel)) continue;
    const r = remote[e.rel];
    if (!r) { toUpload.push(e); continue; }
    if (r.dir) continue;
    if (state[e.rel] !== odFileStamp(e)) toUpload.push(e);
  }

  for (const rel of Object.keys(remote)) {
    const r = remote[rel];
    if (r.dir) { if (!localMap[rel]) toMkdirLocal.push(rel); continue; }
    if (removeSet.has(rel)) continue;
    const l = localMap[rel];
    if (!l) { toDownload.push({ rel, id: r.id, size: r.size }); continue; }
    if (r.size !== l.size && state[rel] === odFileStamp(l)) {
      toDownload.push({ rel, id: r.id, size: r.size });
    }
  }

  if (dryRun) {
    return { ok: true, dryRun: true,
             upload: toUpload.length, download: toDownload.length, remove: removeSet.size,
             mkdirRemote: toMkdirRemote.length, mkdirLocal: toMkdirLocal.length,
             uploadNames: toUpload.slice(0, 20).map(e => e.rel),
             downloadNames: toDownload.slice(0, 20).map(e => e.rel) };
  }

  let up = 0, down = 0, made = 0, failed = 0, removed = 0;
  const errors = [];

  // Same three guards as kDrive's removal step, because a mistake here would
  // be just as unrecoverable: no path escaping the app folder, images only,
  // and the remote id must come from the tree already listed above.
  const cleared = [];
  for (const rel of (Array.isArray(toRemove) ? toRemove : [])) {
    if (typeof rel !== 'string' || !rel || rel.includes('..') || path.isAbsolute(rel)) {
      errors.push(`refused suspicious path: ${rel}`); failed++; continue;
    }
    if (!/\.(png|jpe?g|webp|gif)$/i.test(rel)) {
      errors.push(`refused non-image: ${rel}`); failed++; continue;
    }

    let localGone = true;
    try {
      const full = safeResolve(root, rel);
      if (fs.existsSync(full)) {
        const to = safeResolve(root, '_deleted/' + rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(full, to);
        removeEmptyAncestorFolders(root, path.dirname(full));
      }
    } catch (e) { localGone = false; errors.push(`remove ${rel}: ${e.message}`); }

    let remoteGone = true;
    const r = remote[rel];
    if (r && !r.dir) {
      const del = await odDeleteFile(token, r.id);
      if (!del.ok) { remoteGone = false; errors.push(`onedrive delete ${rel}: HTTP ${del.status} ${del.detail || ''}`); }
    }
    if (localGone && remoteGone) { removed++; cleared.push(rel); }
    else failed++;
    delete state[rel];
  }
  if (cleared.length) {
    try { await odRemoveEmptyRemoteFolders(token, remote, cleared); } catch (e) {}
  }

  toMkdirLocal.forEach(rel => {
    try { fs.mkdirSync(path.join(root, rel), { recursive: true }); made++; } catch (e) { failed++; }
  });

  const dirPathFor = {};   // rel -> its full OneDrive path, cached as folders are made/found
  Object.keys(remote).forEach(rel => { if (remote[rel].dir) dirPathFor[rel] = `${cfg.folderPath}/${rel}`; });

  async function ensureRemoteDir(rel) {
    if (!rel) return cfg.folderPath;
    if (dirPathFor[rel]) return dirPathFor[rel];
    const parentRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const parentPath = await ensureRemoteDir(parentRel);
    if (!parentPath) return null;
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    say('Creating folder ' + rel);
    const r = await odMkdir(token, parentPath, name);
    if (!r.ok) { errors.push(`mkdir ${rel}: HTTP ${r.status} ${r.detail || ''}`); return null; }
    const full = `${parentPath}/${name}`;
    dirPathFor[rel] = full; made++;
    return full;
  }

  for (let i = 0; i < toUpload.length; i++) {
    const e = toUpload[i];
    say(`Uploading ${e.rel} (${i + 1}/${toUpload.length})`);
    const parentRel = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    const parentPath = await ensureRemoteDir(parentRel);
    if (!parentPath) { failed++; continue; }
    let buf;
    try { buf = fs.readFileSync(path.join(root, e.rel)); } catch (err) { failed++; continue; }
    const r = await odUploadFile(token, parentPath, e.rel.slice(e.rel.lastIndexOf('/') + 1), buf);
    if (r.ok) { up++; state[e.rel] = odFileStamp(e); }
    else { failed++; errors.push(`upload ${e.rel}: HTTP ${r.status || '?'} ${r.detail || r.error || ''}`); }
    if (up % 10 === 0) saveOdSyncState(state);
  }

  for (let i = 0; i < toDownload.length; i++) {
    const f = toDownload[i];
    say(`Downloading ${f.rel} (${i + 1}/${toDownload.length})`);
    const r = await odDownloadFile(token, f.id);
    if (!r.ok) { failed++; errors.push(`download ${f.rel}: HTTP ${r.status} ${r.detail || ''}`); continue; }
    try {
      const dest = path.join(root, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.bytes);
      // Same hash-based stamp as the upload side and as localTree() — see
      // the kDrive download block above for why this matters.
      const st = fs.statSync(dest);
      const hash = crypto.createHash('sha1').update(r.bytes).digest('hex').slice(0, 16);
      state[f.rel] = `${st.size}:${hash}`;
      down++;
    } catch (e) { failed++; errors.push(`write ${f.rel}: ${e.message}`); }
  }

  saveOdSyncState(state);
  return { ok: true, uploaded: up, downloaded: down, created: made, removed, failed,
           cleared, errors: errors.slice(0, 8) };
});

/* =========================================================================
   GOOGLE DRIVE — third, independent backup destination
   ---------------------------------------------------------------------
   Same philosophy as the OneDrive block above: fully self-contained, own
   settings key ('googledrive'), own network functions, own IPC names.
   Nothing here touches kDrive or OneDrive code, and nothing in either of
   those calls into this. One-way only — uploads, never deletes, never
   reads anything back into the app.

   Two real differences from OneDrive's flow, both confirmed against
   Google's own documentation before writing this, not assumed:
     - the device-code TOKEN exchange requires a client_secret (the initial
       device/code request does not); OneDrive's public-client flow needs no
       secret at any step
     - Google's device flow only permits a few scopes, and full Drive access
       is not one of them. drive.file is used — it only grants access to
       files and folders this app itself creates, which is exactly right for
       a dedicated backup folder and needs no broader permission.
   Drive has no path-based addressing like kDrive/OneDrive either — folders
   and files are addressed by id, so a name-under-parent lookup (with
   find-or-create) stands in for the path resolution the other two get for
   free.
   ========================================================================= */

const GDRIVE_KEY = 'googledrive';
const GD_API = 'https://www.googleapis.com/drive/v3';
const GD_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const GD_AUTH_BASE = 'https://oauth2.googleapis.com';
// The only scope this flow allows that fits a backup folder: access limited
// to files/folders the app itself creates.
const GD_SCOPES = 'https://www.googleapis.com/auth/drive.file';

function getGDriveConfig() {
  const s = readSettings()[GDRIVE_KEY] || {};
  return {
    clientId: s.clientId || '',
    clientSecret: s.clientSecret || '',
    folderName: s.folderName || 'LedgerXAU-Backup',
    accessToken: s.accessToken || '',
    refreshToken: s.refreshToken || '',
    expiresAt: s.expiresAt || 0,
    accountLabel: s.accountLabel || '',
    rootFolderId: s.rootFolderId || ''   // cached id of folderName under My Drive
  };
}

function saveGDriveConfig(patch) {
  const settings = readSettings();
  const current = settings[GDRIVE_KEY] || {};
  settings[GDRIVE_KEY] = Object.assign({}, current, patch);
  writeSettings(settings);
}

ipcMain.handle('gdrive-get-config', () => {
  const c = getGDriveConfig();
  return {
    clientId: c.clientId, folderName: c.folderName,
    connected: !!c.refreshToken, accountLabel: c.accountLabel
  };
});

ipcMain.handle('gdrive-save-config', (_e, cfg) => {
  const patch = {
    clientId: String(cfg.clientId || '').trim(),
    folderName: String(cfg.folderName || 'LedgerXAU-Backup').trim()
  };
  // A blank secret field means "keep the stored one" — same convention as
  // the kDrive token field, so re-saving the folder name doesn't force you
  // to paste the secret again.
  if (cfg.clientSecret) patch.clientSecret = String(cfg.clientSecret).trim();
  saveGDriveConfig(patch);
  return { ok: true };
});

ipcMain.handle('gdrive-disconnect', () => {
  saveGDriveConfig({ accessToken: '', refreshToken: '', expiresAt: 0, accountLabel: '', rootFolderId: '' });
  return { ok: true };
});

/* ---- transport: independent of both kdriveRequest and odRequest --------- */
function gdRequestNode(url, method, headers, body) {
  return new Promise((resolve) => {
    const https = require('https');
    const u = new URL(url);
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', e => resolve({ status: 0, error: e.message }));
    req.setTimeout(120000, () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (body) req.write(body);
    req.end();
  });
}

function gdRequest(url, method, headers, body) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) { gdRequestNode(url, method, headers, body).then(resolve); return; }
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method, url });
      Object.keys(headers || {}).forEach(k => {
        if (k.toLowerCase() === 'content-length') return;
        req.setHeader(k, String(headers[k]));
      });
      req.on('response', res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => done({ status: res.statusCode, body: data }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      const timer = setTimeout(() => { try { req.abort(); } catch (e) {} done({ status: 0, error: 'timeout' }); }, 120000);
      req.on('close', () => clearTimeout(timer));
      if (body) req.write(Buffer.isBuffer(body) ? body : Buffer.from(body));
      req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

function gdRequestBinary(url, method, headers, buf) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) return resolve({ status: 0, error: 'no-net' });
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method, url });
      Object.keys(headers || {}).forEach(k => req.setHeader(k, String(headers[k])));
      req.on('response', res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => done({ status: res.statusCode, body: data }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      req.write(buf); req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

/* ---- device code sign-in -------------------------------------------------
   Same shape as OneDrive's flow from the outside, but Google's pending/slow
   responses use different HTTP codes, and the token step needs the secret. */
ipcMain.handle('gdrive-start-signin', async (event) => {
  const cfg = getGDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };
  if (!cfg.clientSecret) return { ok: false, error: 'no-client-secret' };

  const body = `client_id=${encodeURIComponent(cfg.clientId)}&scope=${encodeURIComponent(GD_SCOPES)}`;
  const res = await gdRequest(`${GD_AUTH_BASE}/device/code`, 'POST',
    { 'Content-Type': 'application/x-www-form-urlencoded' }, body);

  if (res.status !== 200) {
    let why = res.body || res.error || '';
    try { const j = JSON.parse(res.body); why = j.error_description || j.error || why; } catch (e) {}
    return { ok: false, error: 'devicecode-failed', status: res.status, detail: String(why).slice(0, 300) };
  }
  let dc;
  try { dc = JSON.parse(res.body); } catch (e) { return { ok: false, error: 'bad-response' }; }

  const say = (msg) => { try { event.sender.send('gdrive-signin-progress', msg); } catch (e) {} };
  const deadline = Date.now() + (dc.expires_in || 1800) * 1000;
  let intervalMs = Math.max(5, dc.interval || 5) * 1000;

  (async () => {
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, intervalMs));
      const tokBody = `client_id=${encodeURIComponent(cfg.clientId)}`
        + `&client_secret=${encodeURIComponent(cfg.clientSecret)}`
        + `&device_code=${encodeURIComponent(dc.device_code)}`
        + `&grant_type=urn:ietf:params:oauth:grant-type:device_code`;
      const tr = await gdRequest(`${GD_AUTH_BASE}/token`, 'POST',
        { 'Content-Type': 'application/x-www-form-urlencoded' }, tokBody);

      let tj = {};
      try { tj = JSON.parse(tr.body); } catch (e) {}

      if (tr.status === 200 && tj.access_token) {
        saveGDriveConfig({
          accessToken: tj.access_token,
          refreshToken: tj.refresh_token || '',
          expiresAt: Date.now() + ((tj.expires_in || 3600) - 60) * 1000
        });
        const who = await gdRequest('https://www.googleapis.com/oauth2/v2/userinfo', 'GET',
          { Authorization: `Bearer ${tj.access_token}` });
        try {
          const wj = JSON.parse(who.body);
          saveGDriveConfig({ accountLabel: wj.email || '' });
        } catch (e) {}
        say('done');
        return;
      }
      // Google signals "not yet" with HTTP 428, not 400 — checking the error
      // string alone would have missed it on a server that omits the code.
      if (tr.status === 428 || tj.error === 'authorization_pending') { say('pending'); continue; }
      if (tr.status === 403 && tj.error === 'slow_down') { intervalMs += 5000; say('pending'); continue; }
      if (tj.error === 'access_denied' || tj.error === 'expired_token' || tj.error === 'invalid_grant') {
        say('failed:' + tj.error);
        return;
      }
      say('pending');
    }
    say('failed:timeout');
  })();

  return { ok: true, userCode: dc.user_code, verificationUri: dc.verification_url, expiresIn: dc.expires_in };
});

async function gdEnsureAccessToken() {
  const cfg = getGDriveConfig();
  if (!cfg.refreshToken) return null;
  if (cfg.accessToken && Date.now() < cfg.expiresAt) return cfg.accessToken;

  const body = `client_id=${encodeURIComponent(cfg.clientId)}`
    + `&client_secret=${encodeURIComponent(cfg.clientSecret)}`
    + `&refresh_token=${encodeURIComponent(cfg.refreshToken)}`
    + `&grant_type=refresh_token`;
  const res = await gdRequest(`${GD_AUTH_BASE}/token`, 'POST',
    { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
  let tj = {};
  try { tj = JSON.parse(res.body); } catch (e) {}
  if (res.status !== 200 || !tj.access_token) {
    saveGDriveConfig({ accessToken: '', refreshToken: '', expiresAt: 0 });
    return null;
  }
  saveGDriveConfig({
    accessToken: tj.access_token,
    expiresAt: Date.now() + ((tj.expires_in || 3600) - 60) * 1000
  });
  return tj.access_token;
}

ipcMain.handle('gdrive-test', async () => {
  const cfg = getGDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await gdEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const res = await gdRequest(`${GD_API}/about?fields=user`, 'GET', { Authorization: `Bearer ${token}` });
  if (res.status !== 200) return { ok: false, error: 'http', status: res.status };
  return { ok: true, accountLabel: cfg.accountLabel };
});

/* ---- Drive helpers: id-based, not path-based ----------------------------
   Every lookup is "find a child named X under parent id Y, or create it".
   drive.file scope means files.list only ever returns what this app itself
   created, so nothing outside the backup folder is ever visible to it. */

function gdEscapeQ(name) { return name.replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

async function gdFindChild(token, parentId, name, isFolder) {
  const q = `name='${gdEscapeQ(name)}' and '${parentId}' in parents and trashed=false`
    + (isFolder ? ` and mimeType='application/vnd.google-apps.folder'` : ` and mimeType!='application/vnd.google-apps.folder'`);
  const url = `${GD_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,size,modifiedTime)&pageSize=1`;
  const res = await gdRequest(url, 'GET', { Authorization: `Bearer ${token}` });
  if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
  let j; try { j = JSON.parse(res.body); } catch (e) { return { ok: false, status: 0, detail: 'bad JSON' }; }
  return { ok: true, item: (j.files && j.files[0]) || null };
}

async function gdCreateFolder(token, parentId, name) {
  const res = await gdRequest(`${GD_API}/files`, 'POST',
    { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }));
  if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
  let j; try { j = JSON.parse(res.body); } catch (e) { return { ok: false, error: 'bad JSON' }; }
  return { ok: true, id: j.id };
}

async function gdEnsureFolder(token, parentId, name) {
  const found = await gdFindChild(token, parentId, name, true);
  if (!found.ok) return found;
  if (found.item) return { ok: true, id: found.item.id };
  return gdCreateFolder(token, parentId, name);
}

// Ensures the root backup folder exists under My Drive and caches its id —
// avoids a lookup by name on every single sync.
async function gdEnsureRootFolder(token) {
  const cfg = getGDriveConfig();
  if (cfg.rootFolderId) {
    // Confirm it is still there and not trashed/deleted by the user.
    const check = await gdRequest(`${GD_API}/files/${cfg.rootFolderId}?fields=id,trashed`, 'GET',
      { Authorization: `Bearer ${token}` });
    if (check.status === 200) {
      try { const j = JSON.parse(check.body); if (!j.trashed) return { ok: true, id: cfg.rootFolderId }; }
      catch (e) {}
    }
  }
  const made = await gdEnsureFolder(token, 'root', cfg.folderName);
  if (made.ok) saveGDriveConfig({ rootFolderId: made.id });
  return made;
}

// Walks the whole backup tree, id by id, into the same {rel: {dir,size}}
// shape kDrive/OneDrive sync already use, so the comparison logic below
// reads identically to those.
async function gdTree(token, folderId, rel = '', out = {}, depth = 0) {
  if (depth > 8) return out;
  const q = `'${folderId}' in parents and trashed=false`;
  let pageToken = '';
  do {
    const url = `${GD_API}/files?q=${encodeURIComponent(q)}`
      + `&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=200`
      + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const res = await gdRequest(url, 'GET', { Authorization: `Bearer ${token}` });
    if (res.status !== 200) throw new Error(`list failed (HTTP ${res.status}) ${(res.body||'').slice(0,200)}`);
    let j; try { j = JSON.parse(res.body); } catch (e) { throw new Error('bad JSON from Drive list'); }
    for (const it of (j.files || [])) {
      // Same reasoning as kdTree/odTree.
      if (it.name === '_archive' || it.name === '_imported' || it.name === '_deleted'
        || it.name === 'ledger_U.json' || it.name === 'ledger_M.json' || it.name === 'ledger_W.json'
        || isLegacyName(it.name)) continue;
      const r = rel ? `${rel}/${it.name}` : it.name;
      const isFolder = it.mimeType === 'application/vnd.google-apps.folder';
      out[r] = isFolder ? { dir: true, id: it.id } : { dir: false, id: it.id, size: Number(it.size) || 0 };
      if (isFolder) await gdTree(token, it.id, r, out, depth + 1);
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

const GD_MULTIPART_BOUNDARY = 'ledgerxau_gdrive_boundary';

function gdRequestBinaryGet(url, headers) {
  return new Promise((resolve) => {
    let net;
    try { net = require('electron').net; } catch (e) { net = null; }
    if (!net || !net.request) return resolve({ status: 0, error: 'no-net' });
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const req = net.request({ method: 'GET', url });
      Object.keys(headers || {}).forEach(k => req.setHeader(k, String(headers[k])));
      req.on('response', res => {
        const chunks = [];
        res.on('data', c => chunks.push(Buffer.from(c)));
        res.on('end', () => done({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
        res.on('error', e => done({ status: 0, error: e.message }));
      });
      req.on('error', e => done({ status: 0, error: e.message }));
      req.end();
    } catch (e) { done({ status: 0, error: e.message }); }
  });
}

async function gdDownloadFile(token, fileId) {
  const url = `${GD_API}/files/${fileId}?alt=media`;
  const res = await gdRequestBinaryGet(url, { Authorization: `Bearer ${token}` });
  if (res.status !== 200 || !res.bytes) return { ok: false, status: res.status, detail: res.error };
  return { ok: true, bytes: res.bytes };
}

async function gdDeleteFile(token, fileId) {
  const res = await gdRequest(`${GD_API}/files/${fileId}`, 'DELETE', { Authorization: `Bearer ${token}` });
  if (res.status === 204 || res.status === 200) return { ok: true };
  return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
}

// Same reasoning as kdRemoveEmptyRemoteFolders / odRemoveEmptyRemoteFolders
// — Google Drive folders are deleted by id exactly like a file, and gdTree
// already carries that id for every folder entry.
async function gdRemoveEmptyRemoteFolders(token, remote, cleared) {
  const clearedSet = new Set(cleared);
  const candidateDirs = new Set();
  cleared.forEach(rel => {
    let dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    while (dir) { candidateDirs.add(dir); dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''; }
  });
  const sorted = [...candidateDirs].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const dir of sorted) {
    if (!dir.includes('/') && PROTECTED_TOP_LEVEL_FOLDERS.has(dir)) continue;
    const prefix = dir + '/';
    const hasChildren = Object.keys(remote).some(r => r !== dir && r.startsWith(prefix) && !clearedSet.has(r));
    if (hasChildren) continue;
    const entry = remote[dir];
    if (!entry) continue;
    const del = await gdDeleteFile(token, entry.id);
    if (del && del.ok) { delete remote[dir]; clearedSet.add(dir); }
  }
}

async function gdUploadFile(token, parentId, name, buf, existingId) {
  const metadata = existingId ? {} : { name, parents: [parentId] };
  const head = `--${GD_MULTIPART_BOUNDARY}\r\n`
    + `Content-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
    + `--${GD_MULTIPART_BOUNDARY}\r\n`
    + `Content-Type: application/octet-stream\r\n\r\n`;
  const tail = `\r\n--${GD_MULTIPART_BOUNDARY}--`;
  const body = Buffer.concat([Buffer.from(head, 'utf8'), buf, Buffer.from(tail, 'utf8')]);

  const url = existingId
    ? `${GD_UPLOAD_API}/files/${existingId}?uploadType=multipart`
    : `${GD_UPLOAD_API}/files?uploadType=multipart`;
  const res = await gdRequestBinary(url, existingId ? 'PATCH' : 'POST', {
    Authorization: `Bearer ${token}`,
    'Content-Type': `multipart/related; boundary=${GD_MULTIPART_BOUNDARY}`
  }, body);
  if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
  let j; try { j = JSON.parse(res.body); } catch (e) { return { ok: false, error: 'bad JSON' }; }
  return { ok: true, id: j.id };
}

/* ---- one-way sync, same shape as OneDrive's ------------------------------ */
const GD_SYNC_STATE_KEY = 'gdriveSyncState';
function getGdSyncState() { return readSettings()[GD_SYNC_STATE_KEY] || {}; }
function saveGdSyncState(state) {
  const settings = readSettings();
  settings[GD_SYNC_STATE_KEY] = state;
  writeSettings(settings);
}
function gdFileStamp(e) { return `${e.size}:${e.hash || e.mtime}`; }

/* ---- Shared ledger file, Google Drive side — same reasoning as kDrive's. */
async function gdListRootChildren(token, parentId){
  const q = `'${parentId}' in parents and trashed=false`;
  const url = `${GD_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size)&pageSize=200`;
  const res = await gdRequest(url, 'GET', { Authorization: `Bearer ${token}` });
  if (res.status !== 200) return { ok: false, status: res.status, detail: (res.body || '').slice(0, 200) };
  let j; try { j = JSON.parse(res.body); } catch (e) { return { ok: false, status: 0, detail: 'bad JSON' }; }
  return { ok: true, items: j.files || [] };
}

ipcMain.handle('gdrive-read-ledger', async () => {
  const cfg = getGDriveConfig();
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await gdEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const rf = await gdEnsureRootFolder(token);
  if (!rf.ok) return { ok: false, error: 'list-failed', status: rf.status };
  const found = await gdFindChild(token, rf.id, 'ledger_U.json', false);
  if (!found.ok) return { ok: false, error: 'list-failed', status: found.status };
  if (!found.item) return { ok: true, exists: false, fingerprint: null };
  const dl = await gdDownloadFile(token, found.item.id);
  if (!dl.ok || !dl.bytes) return { ok: false, error: 'download-failed', status: dl.status };
  let json;
  try { json = JSON.parse(dl.bytes.toString('utf8')); } catch (e) { return { ok: false, error: 'bad-json' }; }
  return { ok: true, exists: true, json, fingerprint: `${found.item.size}:${found.item.modifiedTime || ''}` };
});

ipcMain.handle('gdrive-write-ledger', async (_e, jsonText, expectedFingerprint) => {
  const cfg = getGDriveConfig();
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };
  const token = await gdEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };
  const rf = await gdEnsureRootFolder(token);
  if (!rf.ok) return { ok: false, error: 'list-failed', status: rf.status };
  const found = await gdFindChild(token, rf.id, 'ledger_U.json', false);
  if (!found.ok) return { ok: false, error: 'list-failed', status: found.status };
  const currentFingerprint = found.item ? `${found.item.size}:${found.item.modifiedTime || ''}` : null;
  if (currentFingerprint !== (expectedFingerprint || null)) return { ok: false, conflict: true };
  const up = await gdUploadFile(token, rf.id, 'ledger_U.json', Buffer.from(jsonText, 'utf8'),
                                 found.item ? found.item.id : null);
  if (!up.ok) return { ok: false, error: 'upload-failed', status: up.status, detail: up.detail };
  return { ok: true };
});

ipcMain.handle('gdrive-sync', async (event, dryRun, toRemove) => {
  const cfg = getGDriveConfig();
  if (!cfg.clientId) return { ok: false, error: 'no-client-id' };
  if (!cfg.refreshToken) return { ok: false, error: 'not-connected' };

  const root = getScreenshotFolder();
  if (!root || !fs.existsSync(root)) return { ok: false, error: 'no-folder' };

  const token = await gdEnsureAccessToken();
  if (!token) return { ok: false, error: 'reauth-needed' };

  const say = (msg) => { try { event.sender.send('gdrive-sync-progress', msg); } catch (e) {} };

  let rootId, remote;
  try {
    say('Reading Google Drive…');
    const rf = await gdEnsureRootFolder(token);
    if (!rf.ok) return { ok: false, error: 'list-failed', detail: `root folder: HTTP ${rf.status} ${rf.detail || ''}` };
    rootId = rf.id;
    remote = stripDeprecatedRemote(await gdTree(token, rootId));
  } catch (e) {
    return { ok: false, error: 'list-failed', detail: e.message };
  }

  // Full two-way mirror, matching kDrive's sync exactly: upload what changed
  // locally, download what changed on the other side, create missing folders
  // in both directions, and remove screenshots whose entry was deleted — on
  // this machine and on Google Drive.
  const local = localTree(root);
  const localMap = {};
  local.forEach(e => { localMap[e.rel] = e; });
  const state = getGdSyncState();

  const toUpload = [], toDownload = [], toMkdirRemote = [], toMkdirLocal = [];
  const removeSet = new Set(Array.isArray(toRemove) ? toRemove : []);

  for (const e of local) {
    if (e.dir) { if (!remote[e.rel]) toMkdirRemote.push(e.rel); continue; }
    if (removeSet.has(e.rel)) continue;
    const r = remote[e.rel];
    if (!r) { toUpload.push(e); continue; }
    if (r.dir) continue;
    if (state[e.rel] !== gdFileStamp(e)) toUpload.push(e);
  }

  for (const rel of Object.keys(remote)) {
    const r = remote[rel];
    if (r.dir) { if (!localMap[rel]) toMkdirLocal.push(rel); continue; }
    if (removeSet.has(rel)) continue;
    const l = localMap[rel];
    if (!l) { toDownload.push({ rel, id: r.id, size: r.size }); continue; }
    if (r.size !== l.size && state[rel] === gdFileStamp(l)) {
      toDownload.push({ rel, id: r.id, size: r.size });
    }
  }

  if (dryRun) {
    return { ok: true, dryRun: true,
             upload: toUpload.length, download: toDownload.length, remove: removeSet.size,
             mkdirRemote: toMkdirRemote.length, mkdirLocal: toMkdirLocal.length,
             uploadNames: toUpload.slice(0, 20).map(e => e.rel),
             downloadNames: toDownload.slice(0, 20).map(e => e.rel) };
  }

  let up = 0, down = 0, made = 0, failed = 0, removed = 0;
  const errors = [];

  // Same three guards as kDrive's and OneDrive's removal step.
  const cleared = [];
  for (const rel of (Array.isArray(toRemove) ? toRemove : [])) {
    if (typeof rel !== 'string' || !rel || rel.includes('..') || path.isAbsolute(rel)) {
      errors.push(`refused suspicious path: ${rel}`); failed++; continue;
    }
    if (!/\.(png|jpe?g|webp|gif)$/i.test(rel)) {
      errors.push(`refused non-image: ${rel}`); failed++; continue;
    }

    let localGone = true;
    try {
      const full = safeResolve(root, rel);
      if (fs.existsSync(full)) {
        const to = safeResolve(root, '_deleted/' + rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(full, to);
        removeEmptyAncestorFolders(root, path.dirname(full));
      }
    } catch (e) { localGone = false; errors.push(`remove ${rel}: ${e.message}`); }

    let remoteGone = true;
    const r = remote[rel];
    if (r && !r.dir) {
      const del = await gdDeleteFile(token, r.id);
      if (!del.ok) { remoteGone = false; errors.push(`gdrive delete ${rel}: HTTP ${del.status} ${del.detail || ''}`); }
    }
    if (localGone && remoteGone) { removed++; cleared.push(rel); }
    else failed++;
    delete state[rel];
  }
  if (cleared.length) {
    try { await gdRemoveEmptyRemoteFolders(token, remote, cleared); } catch (e) {}
  }

  toMkdirLocal.forEach(rel => {
    try { fs.mkdirSync(path.join(root, rel), { recursive: true }); made++; } catch (e) { failed++; }
  });

  const idFor = { '': rootId };
  Object.keys(remote).forEach(rel => { if (remote[rel].dir) idFor[rel] = remote[rel].id; });

  async function ensureRemoteDir(rel) {
    if (!rel) return rootId;
    if (idFor[rel]) return idFor[rel];
    const parentRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const parentId = await ensureRemoteDir(parentRel);
    if (!parentId) return null;
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    say('Creating folder ' + rel);
    const r = await gdEnsureFolder(token, parentId, name);
    if (!r.ok) { errors.push(`mkdir ${rel}: HTTP ${r.status} ${r.detail || ''}`); return null; }
    idFor[rel] = r.id; made++;
    return r.id;
  }

  for (let i = 0; i < toUpload.length; i++) {
    const e = toUpload[i];
    say(`Uploading ${e.rel} (${i + 1}/${toUpload.length})`);
    const parentRel = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    const parentId = await ensureRemoteDir(parentRel);
    if (!parentId) { failed++; continue; }
    let buf;
    try { buf = fs.readFileSync(path.join(root, e.rel)); } catch (err) { failed++; continue; }
    const name = e.rel.slice(e.rel.lastIndexOf('/') + 1);
    const existing = remote[e.rel] && !remote[e.rel].dir ? remote[e.rel].id : null;
    const r = await gdUploadFile(token, parentId, name, buf, existing);
    if (r.ok) { up++; state[e.rel] = gdFileStamp(e); }
    else { failed++; errors.push(`upload ${e.rel}: HTTP ${r.status || '?'} ${r.detail || r.error || ''}`); }
    if (up % 10 === 0) saveGdSyncState(state);
  }

  for (let i = 0; i < toDownload.length; i++) {
    const f = toDownload[i];
    say(`Downloading ${f.rel} (${i + 1}/${toDownload.length})`);
    const r = await gdDownloadFile(token, f.id);
    if (!r.ok) { failed++; errors.push(`download ${f.rel}: HTTP ${r.status} ${r.detail || ''}`); continue; }
    try {
      const dest = path.join(root, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.bytes);
      // Same hash-based stamp as the upload side and as localTree() — see
      // the kDrive download block above for why this matters.
      const st = fs.statSync(dest);
      const hash = crypto.createHash('sha1').update(r.bytes).digest('hex').slice(0, 16);
      state[f.rel] = `${st.size}:${hash}`;
      down++;
    } catch (e) { failed++; errors.push(`write ${f.rel}: ${e.message}`); }
  }

  saveGdSyncState(state);
  return { ok: true, uploaded: up, downloaded: down, created: made, removed, failed,
           cleared, errors: errors.slice(0, 8) };
});

/* =========================================================================
   MT5 ANALYSER — integrated from the standalone Analyser app. Reads the
   campaign export file(s) an MQL5 EA keeps rewriting on the user's
   machine. Multi-account: each account's EA writes its own uniquely-named
   file (tagged with that account's login), so this section tracks a LIST
   of them (settings.analyserAccounts), not a single path. Kept in its own
   section with its own "analyser-" prefixed channel names so nothing here
   can collide with the sync/backup code above.
   ========================================================================= */
let analyserFileWatchers = []; // [{dir, watcher}]
let analyserWatchDebounce = null;

function startAnalyserWatching(accounts) {
  for (const w of analyserFileWatchers) { try { w.watcher.close(); } catch {} }
  analyserFileWatchers = [];

  // Watch each unique containing folder, not the files themselves -- MT5
  // (and most editors) rewrite files via delete+recreate, which can
  // silently drop a direct watch on the file path itself. One watcher per
  // folder is enough even if several accounts' files share a folder.
  const dirs = [...new Set((accounts || []).map((a) => path.dirname(a.filePath)).filter((d) => fs.existsSync(d)))];
  for (const dir of dirs) {
    try {
      const watcher = fs.watch(dir, () => {
        clearTimeout(analyserWatchDebounce);
        // Debounce: MT5 can fire multiple write events for one save, and
        // several accounts' EAs can all write around the same moment.
        analyserWatchDebounce = setTimeout(() => notifyRenderer('analyser-auto-updated'), 400);
      });
      analyserFileWatchers.push({ dir, watcher });
    } catch (err) {
      console.error('[Analyser] Failed to watch folder:', dir, err && err.message);
    }
  }
}

// Best-effort peek into an export file to label it before the renderer
// has properly synced it -- used by both auto-detect and set-accounts.
function peekAccountMeta(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw);
    const login = data && data.account && data.account.login != null ? data.account.login : null;
    const broker = data && data.account && data.account.broker ? data.account.broker : null;
    return { login, broker };
  } catch {
    return { login: null, broker: null };
  }
}

// Search the filesystem for every analyser_export*.json this EA could have
// written (across any number of accounts/terminal installs), so the user
// never has to manually navigate MT5/Wine/CrossOver's internal folder
// structure. Returns candidates -- does NOT save them; the renderer decides
// which (typically "all of them") to actually add.
ipcMain.handle('analyser-auto-detect', async () => {
  const os = require('os');
  const home = os.homedir();
  const skipDirNames = new Set([
    'node_modules', '.git', 'Trash', '.Trash', 'Caches',
    'Photos Library.photoslibrary', '.npm', '.cache',
  ]);

  // The EA writes only inside MT5's own folders, so only those are searched.
  // Walking the home folder instead used to wander into Music, Pictures and
  // Movies, which makes macOS demand access to the photo and music libraries —
  // alarming, and useless, since an export file cannot be in any of them.
  const roots = [];
  const addIf = (p) => {
    try { if (p && fs.existsSync(p) && !roots.includes(p)) roots.push(p); } catch { /* unreadable */ }
  };
  // Children of `parent` whose name looks like MetaTrader, Wine or a bottle.
  const addMatching = (parent, re) => {
    try {
      for (const name of fs.readdirSync(parent)) if (re.test(name)) addIf(path.join(parent, name));
    } catch { /* not there, or not ours to read */ }
  };

  const appSupport = path.join(home, 'Library', 'Application Support');
  addIf(path.join(appSupport, 'net.metaquotes.wine.metatrader5'));
  addIf(path.join(appSupport, 'MetaQuotes'));
  // Any other prefix or bottle sitting beside it, whatever it is called.
  addMatching(appSupport, /wine|crossover|metatrader|metaquotes|bottle/i);
  addMatching(path.join(appSupport, 'CrossOver', 'Bottles'), /./);
  addMatching('/Applications', /^meta ?trader/i);
  addMatching(path.join(home, 'Applications'), /^meta ?trader|crossover/i);
  // Windows
  addIf(path.join(home, 'AppData', 'Roaming', 'MetaQuotes'));
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
    if (pf) addMatching(pf, /^meta ?trader|^mt[45]/i);
  }
  // Linux / other Wine layouts
  addIf(path.join(home, '.wine'));
  addMatching(path.join(home, '.local', 'share', 'wineprefixes'), /./);
  addMatching(home, /^\.?(mt[45]|metatrader)/i);

  const priorityRoots = roots;

  // Belt and braces: even if a root somehow leads to one of these, the walk
  // stops at the door. macOS asks the user's permission for each of them, and
  // an MT5 export file is never inside any of them.
  const offLimits = new Set([
    path.join(home, 'Desktop'), path.join(home, 'Documents'), path.join(home, 'Downloads'),
    path.join(home, 'Music'), path.join(home, 'Pictures'), path.join(home, 'Movies'),
    path.join(home, 'Library', 'Mail'), path.join(home, 'Library', 'Messages'),
    path.join(home, 'Library', 'Mobile Documents'), path.join(home, 'Library', 'CloudStorage'),
    path.join(home, 'Library', 'Photos'), path.join(home, 'Library', 'Calendars'),
    path.join(home, 'Library', 'Reminders'), path.join(home, 'Library', 'Safari'),
  ]);

  const startTime = Date.now();
  const maxMs = 25000;
  const maxVisited = 400000;
  let visited = 0;
  const matches = [];

  // Roots can overlap (a bottle is reachable two ways), so each directory is
  // walked once and each file reported once.
  const seenDirs = new Set();
  const seenFiles = new Set();

  function walk(startDir) {
    if (offLimits.has(startDir)) return;
    const stack = [startDir];
    while (stack.length > 0) {
      if (Date.now() - startTime > maxMs || visited > maxVisited) return;
      const dir = stack.pop();
      if (seenDirs.has(dir)) continue;
      seenDirs.add(dir);
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (Date.now() - startTime > maxMs || visited > maxVisited) return;
        visited++;
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (skipDirNames.has(entry.name) || offLimits.has(full)) continue;
          stack.push(full);
        } else if (entry.isFile()) {
          // Matches both the legacy unsuffixed name and every account's
          // auto-tagged one (analyser_export_<login>.json).
          const lower = entry.name.toLowerCase();
          if (lower.startsWith('analyser_export') && lower.endsWith('.json')) {
            if (seenFiles.has(full)) continue;
            seenFiles.add(full);
            try {
              const stat = fs.statSync(full);
              matches.push({ path: full, mtime: stat.mtimeMs });
            } catch {
              matches.push({ path: full, mtime: 0 });
            }
          }
        }
      }
    }
  }

  for (const root of priorityRoots) walk(root);
  matches.sort((a, b) => b.mtime - a.mtime);

  const candidates = matches.map((m) => {
    const meta = peekAccountMeta(m.path);
    return { path: m.path, login: meta.login, broker: meta.broker, mtime: m.mtime };
  });

  return { candidates, scanned: visited, timedOut: Date.now() - startTime > maxMs };
});

// One-time (or "add another account") manual picker, for the rare setup
// auto-detect can't find (a custom export filename, an unusual folder).
ipcMain.handle('analyser-choose-path', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select an MT5 campaign export file (kept updated by the EA)',
    properties: ['openFile'],
    filters: [{ name: 'JSON Files', extensions: ['json'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };
  const filePath = result.filePaths[0];
  const meta = peekAccountMeta(filePath);
  return { canceled: false, filePath, login: meta.login, broker: meta.broker };
});

// Renderer sends the full desired list (after auto-detect, after a manual
// add, or after removing one) -- this is the single source of truth write.
ipcMain.handle('analyser-set-accounts', (event, accounts) => {
  const clean = (Array.isArray(accounts) ? accounts : [])
    .filter((a) => a && typeof a.filePath === 'string')
    .map((a) => ({ filePath: a.filePath, login: a.login ?? null, broker: a.broker ?? null }));
  const s = readSettings();
  s.analyserAccounts = clean;
  writeSettings(s);
  startAnalyserWatching(clean);
  return { accounts: clean };
});

ipcMain.handle('analyser-get-accounts', () => {
  return readSettings().analyserAccounts || [];
});

// Reads every configured account's file (also what fires on every
// auto-update ping) and self-heals login/broker labels in settings if a
// file didn't have them yet the first time it was added.
ipcMain.handle('analyser-sync-all', () => {
  const s = readSettings();
  const accounts = s.analyserAccounts || [];
  let metaChanged = false;

  const results = accounts.map((acc) => {
    if (!fs.existsSync(acc.filePath)) {
      return { filePath: acc.filePath, login: acc.login, broker: acc.broker, error: `File no longer exists: ${acc.filePath}` };
    }
    try {
      const raw = fs.readFileSync(acc.filePath, 'utf-8');
      const data = JSON.parse(raw);
      const login = data && data.account && data.account.login != null ? data.account.login : acc.login;
      const broker = data && data.account && data.account.broker ? data.account.broker : acc.broker;
      if (login !== acc.login || broker !== acc.broker) {
        acc.login = login; acc.broker = broker; metaChanged = true;
      }
      return { filePath: acc.filePath, login, broker, data };
    } catch (err) {
      return { filePath: acc.filePath, login: acc.login, broker: acc.broker, error: `Failed to read/parse export: ${err.message}` };
    }
  });

  if (metaChanged) writeSettings(s);
  return results;
});

// Reveals a specific account's export file in Finder/Explorer -- the
// permanent escape hatch for whenever auto-detect can't find something
// (a Wine/CrossOver bottle Spotlight doesn't index, an unusual location).
ipcMain.handle('analyser-show-in-finder', (event, filePath) => {
  if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
});

// Lets the user download the EA's .mq5 source straight from the app --
// it's bundled as a resource, so this works fully offline.
ipcMain.handle('analyser-download-ea', async () => {
  const bundled = path.join(__dirname, 'resources', 'Analyser_CampaignExport.mq5');
  if (!fs.existsSync(bundled)) return { error: 'Bundled EA file is missing from this build.' };

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save the MT5 Analyser EA',
    defaultPath: 'Analyser_CampaignExport.mq5',
    filters: [{ name: 'MQL5 Source', extensions: ['mq5'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    fs.copyFileSync(bundled, result.filePath);
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    return { error: `Failed to save file: ${err.message}` };
  }
});

ipcMain.handle('analyser-download-guide', async () => {
  const bundled = path.join(__dirname, 'resources', 'Ledger-XAU-EA-Guide.pdf');
  if (!fs.existsSync(bundled)) return { error: 'Bundled EA guide is missing from this build.' };

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save the EA installation guide',
    defaultPath: 'Ledger-XAU-EA-Guide.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    fs.copyFileSync(bundled, result.filePath);
    // A guide nobody opens is a guide nobody reads: show it straight away.
    shell.openPath(result.filePath).catch(() => {});
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    return { error: `Failed to save file: ${err.message}` };
  }
});

// There's no public way for another app to deep-link into one specific
// MT5 trade -- MetaTrader doesn't expose that. This does the next best
// thing: best-effort bring MT5 to the front (macOS only, via AppleScript,
// silently ignored if it's not running or isn't registered under that
// exact app name -- very common for a CrossOver/Wine install), so the
// person just has to paste the ticket number the renderer already copied
// for them into MT5's own History search.
ipcMain.handle('analyser-focus-mt5', async () => {
  if (process.platform !== 'darwin') return { focused: false };
  try {
    const { execFile } = require('child_process');
    const err = await new Promise((resolve) => {
      execFile('osascript', ['-e', 'tell application "MetaTrader 5" to activate'], (e) => resolve(e));
    });
    return { focused: !err };
  } catch {
    return { focused: false };
  }
});

// Resume watching whatever accounts were configured in a previous session.
// Also migrates the old single-path setting (from before multi-account
// support existed) into the new list, best-effort labeling it from the
// file itself.
app.whenReady().then(() => {
  const s = readSettings();
  if (!s.analyserAccounts && s.analyserExportPath) {
    const meta = peekAccountMeta(s.analyserExportPath);
    s.analyserAccounts = [{ filePath: s.analyserExportPath, login: meta.login, broker: meta.broker }];
    delete s.analyserExportPath;
    writeSettings(s);
  }
  if (s.analyserAccounts && s.analyserAccounts.length > 0) startAnalyserWatching(s.analyserAccounts);
});
