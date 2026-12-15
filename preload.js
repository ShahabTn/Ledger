const { contextBridge, ipcRenderer } = require('electron');

// Narrow, explicit API surface exposed to the renderer (src/index.html).
// The renderer never gets direct Node/fs access — every operation goes
// through these specific IPC calls, which main.js validates and scopes
// to the user's chosen screenshot folder only.
contextBridge.exposeInMainWorld('ledgerFS', {
  isElectron: true,

  // Where the TP Manager tab loads its page and preload from. The paths are
  // worked out in the main process and asked for here: this preload runs
  // sandboxed, where only a few built-in modules exist and 'path' is not one
  // of them. Requiring it threw, and a preload that throws exposes nothing at
  // all — which took the whole ledgerFS API, and the ⚡ watchers with it.
  // The MT5 TP Manager window, driven by the switch under the dark-mode switch.
  tpManager: {
    open:  () => ipcRenderer.invoke('tp-open'),
    close: () => ipcRenderer.invoke('tp-close'),
    state: () => ipcRenderer.invoke('tp-state'),
    onStateChange: (cb) => ipcRenderer.on('tp-window-state', (_e, s) => cb(s)),
    request: (cmd, params) => ipcRenderer.invoke('engine:request', cmd, params),
    storeGet: () => ipcRenderer.invoke('store:get'),
    hotkeyGet: () => ipcRenderer.invoke('hotkey:get'),
  },

  // The Trading Cockpit window, opened from the ⇅ switch. IPC only — this
  // preload is sandboxed, so no path building happens here.
  cockpit: {
    open:  () => ipcRenderer.invoke('ck-open'),
    close: () => ipcRenderer.invoke('ck-close'),
    state: () => ipcRenderer.invoke('ck-state'),
    onStateChange: (cb) => ipcRenderer.on('ck-window-state', (_e, s) => cb(s)),
    getState: () => ipcRenderer.invoke('cockpit:getState'),
    setParams: (patch) => ipcRenderer.invoke('cockpit:setParams', patch),
    setArmed: (on) => ipcRenderer.invoke('cockpit:setArmed', on),
    fire: (side) => ipcRenderer.invoke('cockpit:fire', side),
    engine: (cmd, params) => ipcRenderer.invoke('cockpit:engine', cmd, params),
    keysGet: () => ipcRenderer.invoke('keys:get'),
    keysSet: (action, acc) => ipcRenderer.invoke('keys:set', action, acc),
    onKeyAction: (cb) => ipcRenderer.on('ck-key-action', (_e, a) => cb(a)),
  },

  // Ledger's dark-mode switch, passed on to the two tool windows so they
  // follow the app instead of always being dark.
  setWindowTheme: (t) => ipcRenderer.invoke('win-theme-set', t),

  // Opens a native folder picker. Returns the chosen absolute path, or
  // null if the user cancelled.
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  // Picks a Ledger folder automatically when none was ever chosen (inside the
  // kDrive desktop folder when there is one), and says whether the current
  // folder is already carried by the kDrive desktop app.
  ensureDefaultFolder: () => ipcRenderer.invoke('ensure-default-folder'),
  folderSyncInfo: () => ipcRenderer.invoke('folder-sync-info'),
  // Removes the Captures/ copy of a TradingView capture once it is logged.
  removeCapture: (captureKey) => ipcRenderer.invoke('remove-capture', captureKey),

  // Returns the currently saved folder path (from persisted settings),
  // or null if none has been chosen yet.
  getSavedFolder: () => ipcRenderer.invoke('get-saved-folder'),

  // Checks whether the saved folder still exists on disk (handles the
  // case where it was deleted, or an external drive was unplugged).
  checkFolderExists: (folderPath) => ipcRenderer.invoke('check-folder-exists', folderPath),

  // Writes a screenshot (as a data URL string) to disk at a relative
  // path inside the chosen folder, e.g. "2026/06_June/2026-06-27/file.png".
  // Creates any missing subfolders automatically. Returns {ok, error?}.
  writeScreenshot: (relativePath, dataUrl) => ipcRenderer.invoke('write-screenshot', relativePath, dataUrl),

  // Reads a previously saved screenshot back as a data URL string for
  // display in <img> tags. Returns null if the file is missing.
  readScreenshot: (relativePath) => ipcRenderer.invoke('read-screenshot', relativePath),

  // Deletes a screenshot file (used when a trade/opportunity is deleted).
  deleteScreenshot: (relativePath) => ipcRenderer.invoke('delete-screenshot', relativePath),

  // Returns 'mac' or 'win' — used by the renderer to determine file naming
  // and whether to show the Mac-only merge button.
  getPlatform: () => ipcRenderer.invoke('get-platform'),

  // Sync bundles — one .zip carrying ledger.json plus the screenshot files.
  // saveBundle returns {ok, path, size}; pickBundle returns {ok, path, bytes}.
  // Screenshots on disk that no entry references any more, and moving them
  // aside. Returns {ok, total, orphans, bytes} / {ok, moved, failed}.
  findOrphanScreenshots: (referenced) => ipcRenderer.invoke('find-orphan-screenshots', referenced),
  deleteScreenshots: (relPaths) => ipcRenderer.invoke('delete-screenshots', relPaths),

  saveBundle: (suggestedName, bytes) => ipcRenderer.invoke('save-bundle', suggestedName, bytes),
  writeBundle: (folder, name, bytes) => ipcRenderer.invoke('write-bundle', folder, name, bytes),
  archiveCampaigns: (folder, login, campaigns) => ipcRenderer.invoke('archive-campaigns', folder, login, campaigns),
  readArchive: (folder) => ipcRenderer.invoke('read-archive', folder),
  pickBundle: () => ipcRenderer.invoke('pick-bundle'),

  // kDrive over the Infomaniak API — lets Windows reach kDrive without
  // mounting it as a folder. The token is stored by the main process and is
  // never returned to the page; getConfig only reports whether one is set.
  kdriveGetConfig: () => ipcRenderer.invoke('kdrive-get-config'),
  kdriveSaveConfig: (cfg) => ipcRenderer.invoke('kdrive-save-config', cfg),
  kdriveClearToken: () => ipcRenderer.invoke('kdrive-clear-token'),
  kdriveTest: () => ipcRenderer.invoke('kdrive-test'),
  kdriveReadLedger: () => ipcRenderer.invoke('kdrive-read-ledger'),
  kdriveWriteLedger: (jsonText, fingerprint) => ipcRenderer.invoke('kdrive-write-ledger', jsonText, fingerprint),
  // Generic named-file access for kDrive's new per-machine ledger sync — used
  // for ledger_W.json / ledger_M.json / ledger_U.json alike.
  kdriveUploadNamedFile: (name, jsonText) => ipcRenderer.invoke('kdrive-upload-named-file', name, jsonText),
  kdriveDownloadNamedFile: (name) => ipcRenderer.invoke('kdrive-download-named-file', name),
  kdriveDeleteNamedFile: (name) => ipcRenderer.invoke('kdrive-delete-named-file', name),

  // OneDrive — second, independent backup destination. Own channel names
  // throughout, nothing shared with the kDrive bridge above.
  onedriveGetConfig: () => ipcRenderer.invoke('onedrive-get-config'),
  onedriveSaveConfig: (cfg) => ipcRenderer.invoke('onedrive-save-config', cfg),
  onedriveDisconnect: () => ipcRenderer.invoke('onedrive-disconnect'),
  onedriveStartSignin: () => ipcRenderer.invoke('onedrive-start-signin'),
  onedriveTest: () => ipcRenderer.invoke('onedrive-test'),
  // toRemove: relative screenshot paths to remove here and on OneDrive.
  onedriveSync: (dryRun, toRemove) => ipcRenderer.invoke('onedrive-sync', dryRun, toRemove),
  onedriveReadLedger: () => ipcRenderer.invoke('onedrive-read-ledger'),
  onedriveWriteLedger: (jsonText, fingerprint) => ipcRenderer.invoke('onedrive-write-ledger', jsonText, fingerprint),
  onOneDriveSigninProgress: (cb) => ipcRenderer.on('onedrive-signin-progress', (_e, msg) => cb(msg)),
  onOneDriveSyncProgress: (cb) => ipcRenderer.on('onedrive-sync-progress', (_e, msg) => cb(msg)),

  // Google Drive — third, independent backup destination. Own channel names,
  // nothing shared with the kDrive or OneDrive bridges above.
  gdriveGetConfig: () => ipcRenderer.invoke('gdrive-get-config'),
  gdriveSaveConfig: (cfg) => ipcRenderer.invoke('gdrive-save-config', cfg),
  gdriveDisconnect: () => ipcRenderer.invoke('gdrive-disconnect'),
  gdriveStartSignin: () => ipcRenderer.invoke('gdrive-start-signin'),
  gdriveTest: () => ipcRenderer.invoke('gdrive-test'),
  // toRemove: relative screenshot paths to remove here and on Google Drive.
  gdriveSync: (dryRun, toRemove) => ipcRenderer.invoke('gdrive-sync', dryRun, toRemove),
  gdriveReadLedger: () => ipcRenderer.invoke('gdrive-read-ledger'),
  gdriveWriteLedger: (jsonText, fingerprint) => ipcRenderer.invoke('gdrive-write-ledger', jsonText, fingerprint),
  onGDriveSigninProgress: (cb) => ipcRenderer.on('gdrive-signin-progress', (_e, msg) => cb(msg)),
  onGDriveSyncProgress: (cb) => ipcRenderer.on('gdrive-sync-progress', (_e, msg) => cb(msg)),
  kdriveUpload: (fileName, bytes) => ipcRenderer.invoke('kdrive-upload', fileName, bytes),
  // Two-way folder mirror. Pass true for a dry run that only reports.
  // toRemove: relative screenshot paths of deleted entries, removed here and in kDrive.
  kdriveSync: (dryRun, toRemove) => ipcRenderer.invoke('kdrive-sync', dryRun, toRemove),
  onKDriveSyncProgress: (cb) => ipcRenderer.on('kdrive-sync-progress', (_e, msg) => cb(msg)),

  // Bundles sitting in a local folder. On the Mac that folder is kDrive itself,
  // so a bundle uploaded from Windows just shows up there.
  listFolderBundles: (folder) => ipcRenderer.invoke('list-folder-bundles', folder),
  readFileBytes: (filePath) => ipcRenderer.invoke('read-file-bytes', filePath),
  archiveBundle: (filePath) => ipcRenderer.invoke('archive-bundle', filePath),

  // Reads a named JSON file from the screenshot folder root.
  // Pass the folder path explicitly to avoid any timing issues with settings.
  readJsonFile: (filename, folderPath) => ipcRenderer.invoke('read-json-file', filename, folderPath),

  // Writes a named JSON file to the screenshot folder root.
  // Returns {ok, path?, error?}.
  writeJsonFile: (filename, data, folderPath) => ipcRenderer.invoke('write-json-file', filename, data, folderPath),

  // Lists which of the W/M/U sync files currently exist in the folder.
  listSyncFiles: () => ipcRenderer.invoke('list-sync-files'),

  // Moves W and M JSON files into _archive/ subfolder after merge.
  archiveSyncFiles: () => ipcRenderer.invoke('archive-sync-files'),

  // Copies trades_U.json into the current month folder as a monthly backup.
  writeMonthlyBackup: (dateStr) => ipcRenderer.invoke('write-monthly-backup', dateStr),

  // Returns the absolute path of the chosen folder joined with a
  // relative path, purely for display in the UI (e.g. showing the user
  // exactly where a file landed).
  resolveDisplayPath: (relativePath) => ipcRenderer.invoke('resolve-display-path', relativePath),

  // ── TradingView fast capture ──────────────────────────────────
  // Gets/sets the TradingView screenshot folder (separate from main folder)
  getTWFolder: () => ipcRenderer.invoke('get-tw-folder'),
  getSnapFolder: () => ipcRenderer.invoke('get-snap-folder'),
  chooseSnapFolder: () => ipcRenderer.invoke('choose-snap-folder'),
  resetSnapFolder: () => ipcRenderer.invoke('reset-snap-folder'),
  snapScan: (knownIds) => ipcRenderer.invoke('snap-scan', knownIds),
  // SnapShot (chart -> Telegram) inside Ledger. Its page lives in an <iframe>
  // in the SnapShot tab and reaches these through the page (see
  // src/snapshot/bridge.js); every channel starts with "snap:".
  snapApp: {
    getConfig: () => ipcRenderer.invoke('snap:cfg:get'),
    saveConfig: (patch) => ipcRenderer.invoke('snap:cfg:save', patch),
    connect: () => ipcRenderer.invoke('snap:tg:connect'),
    logout: () => ipcRenderer.invoke('snap:tg:logout'),
    check: (which) => ipcRenderer.invoke('snap:tg:check', { which }),
    send: (payload) => ipcRenderer.invoke('snap:tg:send', payload),
    chooseWatchFolder: () => ipcRenderer.invoke('snap:watch:choose'),
    setWatch: (on) => ipcRenderer.invoke('snap:watch:set', { on }),
    testKdrive: () => ipcRenderer.invoke('snap:kd:test'),
    showOutbox: () => ipcRenderer.invoke('snap:out:show'),
    answer: (id, value) => ipcRenderer.send('snap:tg:answer', { id, value }),
    openExternal: (url) => ipcRenderer.send('snap:open:external', url),
    onAsk: (cb) => ipcRenderer.on('snap:tg:ask', (e, msg) => cb(msg)),
    onWatchFile: (cb) => ipcRenderer.on('snap:watch:file', (e, f) => cb(f)),
    onExtText: (cb) => ipcRenderer.on('snap:ext:text', (e, m) => cb(m)),
    onSent: (cb) => ipcRenderer.on('snap:sent', (e, m) => cb(m)),
  },
  // Today's gold-relevant USD news from the ForexFactory weekly feed
  getGoldNews: (opts) => ipcRenderer.invoke('get-gold-news', opts || {}),
  getGoldSpot: (opts) => ipcRenderer.invoke('get-gold-spot', opts || {}),
  // Run OCR timeframe detection on a dropped image file
  ocrImagePath: (filePath) => ipcRenderer.invoke('ocr-image-path', filePath),
  ocrDiagnostics: () => ipcRenderer.invoke('ocr-diagnostics'),
  chooseTWFolder: () => ipcRenderer.invoke('choose-tw-folder'),

  // Optional second TradingView folder — for a second TradingView instance
  // (e.g. the desktop app in slot 1 and the browser tab in slot 2). If it is
  // never set, capture behaves exactly as it does with a single folder.
  getTWFolder2: () => ipcRenderer.invoke('get-tw-folder2'),
  chooseTWFolder2: () => ipcRenderer.invoke('choose-tw-folder2'),
  clearTWFolder2: () => ipcRenderer.invoke('clear-tw-folder2'),

  // Get current watcher status
  getTWWatcherStatus: () => ipcRenderer.invoke('get-tw-watcher-status'),

  // Toggle / start / stop the folder watcher
  toggleTWWatcher: () => ipcRenderer.invoke('toggle-tw-watcher'),

  // Toggle a single folder — slot 1 (desktop app) or slot 2 (browser).
  // Returns the full status: {active, active1, active2, folder, folder2}.
  toggleTWWatcherSlot: (slot) => ipcRenderer.invoke('toggle-tw-watcher-slot', slot),
  startTWWatcher: () => ipcRenderer.invoke('start-tw-watcher'),
  stopTWWatcher: () => ipcRenderer.invoke('stop-tw-watcher'),

  // Listen for events pushed from main.js to renderer
  onTWScreenshotCaptured: (callback) => ipcRenderer.on('tw-screenshot-captured', (_e, data) => callback(data)),
  onTWTimeframeDetected: (callback) => ipcRenderer.on('tw-timeframe-detected', (_e, data) => callback(data)),
  onTWOcrStatus: (callback) => ipcRenderer.on('tw-ocr-status', (_e, data) => callback(data)),
  onTWWatcherStatus: (callback) => ipcRenderer.on('tw-watcher-status', (_e, data) => callback(data)),
  onOpenFastLog: (callback) => ipcRenderer.on('open-fast-log', () => callback()),

  // ── MT5 Analyser (Stats tab) ──────────────────────────────────
  // Reads the campaign export file an MQL5 EA keeps rewriting. Own
  // channel names throughout, nothing shared with the bridges above.
  analyserAutoDetect: () => ipcRenderer.invoke('analyser-auto-detect'),
  analyserChoosePath: () => ipcRenderer.invoke('analyser-choose-path'),
  analyserGetAccounts: () => ipcRenderer.invoke('analyser-get-accounts'),
  analyserSetAccounts: (accounts) => ipcRenderer.invoke('analyser-set-accounts', accounts),
  analyserSyncAll: () => ipcRenderer.invoke('analyser-sync-all'),
  analyserShowInFinder: (filePath) => ipcRenderer.invoke('analyser-show-in-finder', filePath),
  analyserDownloadEA: () => ipcRenderer.invoke('analyser-download-ea'),
  analyserDownloadGuide: () => ipcRenderer.invoke('analyser-download-guide'),
  analyserFocusMt5: () => ipcRenderer.invoke('analyser-focus-mt5'),
  onAnalyserAutoUpdate: (callback) => ipcRenderer.on('analyser-auto-updated', () => callback()),
});
