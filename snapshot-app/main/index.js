'use strict';
// SnapShot inside Ledger XAU: the main-process side of the separate SnapShot app,
// unchanged in behaviour. Its window is now Ledger's window; its page sits in the
// "SnapShot" tab. Every IPC channel starts with "snap:" so nothing collides with
// Ledger's own channels.
const { app, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const tg = require('./tg');
const server = require('./server');
const watch = require('./watch');
const outbox = require('./outbox');
const kdrive = require('./kdrive');

const PORT = Number(process.env.SNAP_PORT) || 47831;
const VERSION = require('../version');
// Same folder as the separate app, so Ledger's "Tutor" tab keeps reading it.
const outboxDir = () => path.join(app.getPath('documents'), 'SnapShot', 'sent');

let getWin = () => null;
let askSeq = 0;
const asks = new Map(); // id → resolve
let listen = { ok: false, error: 'not started' };
let watcher = null;

const alive = () => { const w = getWin(); return !!w && !w.isDestroyed(); };
function toWin(channel, payload) { if (alive()) getWin().webContents.send('snap:' + channel, payload); }
function showWindow() {
  if (!alive()) return;
  const w = getWin();
  if (w.isMinimized()) w.restore();
  w.show(); w.focus();
}

/* ----- TradingView folder watcher ----- */
function applyWatch() {
  if (watcher) { watcher.stop(); watcher = null; }
  const c = store.get();
  if (c.watchOn && c.watchFolder) {
    watcher = watch.start(c.watchFolder, (f) => toWin('watch:file', f));
    if (!watcher) store.set({ watchOn: false });
  }
  return !!watcher;
}

const handle = (name, fn) => ipcMain.handle('snap:' + name, async (e, arg) => {
  try { return { ok: true, ...(await fn(arg)) }; } catch (err) { return { ok: false, error: tg.friendly(err) }; }
});

function registerHandlers() {
  handle('cfg:get', async () => {
    const c = store.get();
    const name = await tg.status(c);
    return {
      apiId: c.apiId, hasHash: !!c.apiHash, link: c.link, label: c.label, link2: c.link2, label2: c.label2, send2: c.send2, link3: c.link3, label3: c.label3, send3: c.send3, send1: c.send1, account: name,
      watchFolder: c.watchFolder, watchOn: !!watcher, ledgerCopy: c.ledgerCopy,
      outboxDir: outboxDir(), port: PORT, listen, version: VERSION,
      hasKdriveToken: !!c.kdriveToken, kdriveDriveId: c.kdriveDriveId, kdriveFolder: c.kdriveFolder, kdriveOn: c.kdriveOn,
    };
  });

  handle('cfg:save', async (patch) => {
    const before = store.get();
    const keys = ['apiId', 'apiHash', 'link', 'label', 'link2', 'label2', 'send2', 'link3', 'label3', 'send3', 'send1', 'ledgerCopy', 'kdriveToken', 'kdriveDriveId', 'kdriveFolder', 'kdriveOn'];
    const only = {};
    for (const k of keys) if (patch && patch[k] !== undefined) only[k] = patch[k]; // a partial save must not wipe the other fields
    store.set(only);
    const c = store.get();
    if (c.apiId !== before.apiId || c.apiHash !== before.apiHash) { store.set({ session: null }); await tg.drop(); }
    return {};
  });

  handle('kd:test', async () => ({ ...(await kdrive.test(store.get())) }));

  handle('tg:connect', async () => {
    const c = store.get();
    const ask = (kind) => new Promise((resolve) => {
      const id = ++askSeq;
      asks.set(id, resolve);
      toWin('tg:ask', { id, kind });
    });
    let r;
    try { r = await tg.login(c, ask); } finally { asks.clear(); } // a failed sign-in must not leave questions hanging
    store.set({ session: r.session });
    return { account: r.name };
  });

  handle('tg:logout', async () => { store.set({ session: null }); await tg.drop(); return {}; });
  handle('tg:check', async ({ which }) => {
    const c = store.get();
    const link = which === 3 ? c.link3 : which === 2 ? c.link2 : c.link;
    if (!link) throw new Error('Paste a topic link first.');
    return { ...(await tg.check(c, link)) };
  });

  handle('tg:send', async ({ data, name, asFile, meta }) => {
    const c = store.get();
    if (!c.session) throw new Error('Not connected to Telegram yet — open Settings and press Connect.');
    if (!c.link && !c.link2 && !c.link3) throw new Error('No destination yet — paste a topic link in Settings.');
    const dests = [];
    if (c.send1 !== false && c.link) dests.push({ link: c.link, label: c.label || 'Place 1' });
    if (c.send2 && c.link2) dests.push({ link: c.link2, label: c.label2 || 'Place 2' });
    if (c.send3 && c.link3) dests.push({ link: c.link3, label: c.label3 || 'Place 3' });
    if (!dests.length) throw new Error('Tick at least one place under "Send to" in the sidebar.');
    const results = [];
    for (const d of dests) { // each place on its own: one failing does not stop the other
      try { results.push({ label: d.label, link: d.link, ok: true, messageId: await tg.send(c, { link: d.link, data, name, asFile }) }); }
      catch (e) { results.push({ label: d.label, link: d.link, ok: false, error: tg.friendly(e) }); }
    }
    const good = results.filter((r) => r.ok);
    let saved = null, saveError = null;
    if (c.ledgerCopy && good.length) {
      try {
        saved = outbox.save(outboxDir(), {
          data: Buffer.from(data), ext: /\.jpe?g$/i.test(name) ? 'jpg' : 'png',
          meta: {
            ...(meta || {}),
            destination: good.map((r) => r.label).join(' + '),
            destinations: good.map((r) => ({ label: r.label, link: r.link, messageId: r.messageId })),
            telegram: { link: good[0].link, messageId: good[0].messageId, asFile: !!asFile },
          },
        });
        toWin('sent', { file: saved }); // Ledger's Tutor tab picks it up straight away
      } catch (e) { saveError = e.message; }
    }
    let kd = null;
    if (c.kdriveOn && c.kdriveToken && c.kdriveFolder && good.length) {
      const d = new Date(), z = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
      try { await kdrive.upload(c, { data, name: stamp + '_' + name }); kd = { ok: true }; }
      catch (e) { kd = { ok: false, error: e.message }; }
    }
    return { results: results.map(({ label, ok, error }) => ({ label, ok, error })), saved, saveError, kdrive: kd };
  });

  handle('watch:choose', async () => {
    const r = await dialog.showOpenDialog(alive() ? getWin() : null, { title: 'Folder where TradingView saves screenshots', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { folder: null };
    store.set({ watchFolder: r.filePaths[0] });
    if (watcher) applyWatch();
    return { folder: r.filePaths[0] };
  });
  handle('watch:set', async ({ on }) => {
    store.set({ watchOn: !!on });
    const active = applyWatch();
    return { on: active, ...(on && !active ? { error: 'Pick the TradingView folder first.' } : {}) };
  });
  handle('out:show', async () => { fs.mkdirSync(outboxDir(), { recursive: true }); await shell.openPath(outboxDir()); return {}; });

  ipcMain.on('snap:tg:answer', (e, { id, value } = {}) => {
    const r = asks.get(id);
    if (r) { asks.delete(id); r(String(value || '')); }
  });
  ipcMain.on('snap:open:external', (e, url) => { if (/^https:\/\/(my\.telegram\.org|t\.me|manager\.infomaniak\.com)\//.test(String(url))) shell.openExternal(url); });
}

let started = false;
// Called once from Ledger's main.js after its window exists.
async function init(windowGetter) {
  if (started) return;
  started = true;
  getWin = windowGetter;
  registerHandlers();
  applyWatch();
  const r = await server.start({
    port: PORT, version: VERSION,
    onText: (text, mode) => { if (alive()) { toWin('ext:text', { text, mode }); showWindow(); } },
  });
  listen = r.ok ? { ok: true } : { ok: false, error: r.error };
}

module.exports = { init };
