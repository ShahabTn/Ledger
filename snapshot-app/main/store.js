'use strict';
// SnapShot now runs inside Ledger XAU. Its settings live in Ledger's app folder
// (~/Library/Application Support/Ledger XAU/snapshot-config.json).
// The Telegram API hash, the login session and the kDrive token are encrypted with the Mac keychain (safeStorage).
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

let file = null;
let cache = null;

function load() {
  if (cache) return cache;
  file = path.join(app.getPath('userData'), 'snapshot-config.json');
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    cache = {};
    // First start inside Ledger: take over the plain settings of the separate SnapShot app (or the older "Snap").
    // The encrypted ones (API hash, Telegram login, kDrive token) belong to that app's keychain entry, so they
    // are entered once more here.
    for (const name of ['SnapShot', 'Snap']) {
      try {
        const old = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), name, 'config.json'), 'utf8'));
        for (const k of ['apiId', 'link', 'label', 'link2', 'label2', 'send2', 'link3', 'label3', 'send3', 'send1',
          'watchFolder', 'ledgerCopy', 'kdriveDriveId', 'kdriveFolder']) if (old[k] !== undefined && cache[k] === undefined) cache[k] = old[k];
      } catch {}
    }
  }
  return cache;
}
function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cache, null, 2), { mode: 0o600 });
}
function seal(text) {
  if (!text) return null;
  if (safeStorage.isEncryptionAvailable()) return { enc: safeStorage.encryptString(text).toString('base64') };
  return { plain: text };
}
function unseal(o) {
  if (!o) return '';
  try { return o.enc ? safeStorage.decryptString(Buffer.from(o.enc, 'base64')) : o.plain || ''; } catch { return ''; }
}

const store = {
  get() {
    const c = load();
    return {
      apiId: c.apiId || '',
      apiHash: unseal(c.apiHash),
      session: unseal(c.session),
      link: c.link || '',
      label: c.label || '',
      link2: c.link2 || '',
      label2: c.label2 || '',
      send2: !!c.send2,
      link3: c.link3 || '',
      label3: c.label3 || '',
      send3: !!c.send3,
      send1: c.send1 !== false,
      watchFolder: c.watchFolder || '',
      watchOn: !!c.watchOn,
      ledgerCopy: c.ledgerCopy !== false, // on by default
      kdriveToken: unseal(c.kdriveToken),
      kdriveDriveId: c.kdriveDriveId || '',
      kdriveFolder: c.kdriveFolder || '',
      kdriveOn: !!c.kdriveOn,
    };
  },
  set(patch) {
    const c = load();
    if ('apiId' in patch) c.apiId = String(patch.apiId || '').trim();
    if ('apiHash' in patch && patch.apiHash) c.apiHash = seal(String(patch.apiHash).trim());
    if ('session' in patch) c.session = seal(patch.session);
    if ('link' in patch) c.link = String(patch.link || '').trim();
    if ('label' in patch) c.label = String(patch.label || '').trim();
    if ('link2' in patch) c.link2 = String(patch.link2 || '').trim();
    if ('label2' in patch) c.label2 = String(patch.label2 || '').trim();
    if ('send2' in patch) c.send2 = !!patch.send2;
    if ('link3' in patch) c.link3 = String(patch.link3 || '').trim();
    if ('label3' in patch) c.label3 = String(patch.label3 || '').trim();
    if ('send3' in patch) c.send3 = !!patch.send3;
    if ('send1' in patch) c.send1 = !!patch.send1;
    if ('watchFolder' in patch) c.watchFolder = patch.watchFolder || '';
    if ('watchOn' in patch) c.watchOn = !!patch.watchOn;
    if ('ledgerCopy' in patch) c.ledgerCopy = !!patch.ledgerCopy;
    if ('kdriveToken' in patch && patch.kdriveToken) c.kdriveToken = seal(String(patch.kdriveToken).trim());
    if ('kdriveDriveId' in patch) c.kdriveDriveId = String(patch.kdriveDriveId || '').trim();
    if ('kdriveFolder' in patch) c.kdriveFolder = String(patch.kdriveFolder || '').trim();
    if ('kdriveOn' in patch) c.kdriveOn = !!patch.kdriveOn;
    save();
  },
};

module.exports = store;
