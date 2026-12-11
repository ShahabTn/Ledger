'use strict';
// Backup of every sent picture to Infomaniak kDrive (REST API, personal access token).
const API = process.env.KDRIVE_API || 'https://api.infomaniak.com';
const cache = { key: '', driveId: '', dirId: '' };

async function call(token, method, url, { json, body, headers } = {}) {
  const res = await fetch(API + url, {
    method,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: json ? JSON.stringify(json) : body,
  });
  let j = null;
  const text = await res.text();
  try { j = JSON.parse(text); } catch {}
  if (res.status === 401 || res.status === 403) throw new Error('kDrive refused the token (' + res.status + ') — make sure it has the "drive" scope.');
  if (!res.ok || (j && j.result === 'error')) {
    const e = j && j.error;
    const more = e && e.errors ? ' ' + JSON.stringify(e.errors).slice(0, 200) : '';
    throw new Error('kDrive (' + method + ' ' + url.split('?')[0] + '): ' + ((e && (e.description || e.code)) || (text && text.slice(0, 160)) || res.status) + more);
  }
  return j ? j.data : null;
}

const NEED_ID = 'Enter the Drive ID: open kDrive in the browser — the number in the address (…/kdrive/app/drive/123456/…) is it.';

async function findDrive(token, wanted) {
  if (wanted) return String(wanted).trim();
  try { // automatic: ask for the account, then for its drives
    const pr = await call(token, 'GET', '/1/profile');
    const acc = pr && (pr.current_account_id || pr.account_id || pr.id);
    const data = await call(token, 'GET', '/2/drive?account_id=' + encodeURIComponent(acc));
    const list = Array.isArray(data) ? data : (data && (data.drives || data.data)) || [];
    const ids = list.map((d) => d && (d.drive_id || d.id)).filter(Boolean);
    if (ids.length === 1) return String(ids[0]);
  } catch {}
  throw new Error(NEED_ID);
}

async function listDirs(token, driveId, parent) {
  const base = `/3/drive/${driveId}/files/${parent}/files`;
  let data;
  // One big page, so a folder far down a long list is still found instead of being created twice.
  try { data = await call(token, 'GET', base + '?per_page=1000'); }
  catch { data = await call(token, 'GET', base); }
  return Array.isArray(data) ? data : [];
}

// "01_XAUUSD_Trade/10_SnapShot" = folder 10_SnapShot inside 01_XAUUSD_Trade; missing folders are created.
async function ensureFolder(token, driveId, path) {
  const parts = String(path).split('/').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Enter a folder name.');
  let lastErr = null;
  for (const root of ['1', '5']) {
    try {
      let parent = root;
      for (const name of parts) {
        const dirs = await listDirs(token, driveId, parent);
        const hit = dirs.find((f) => f.name === name && (f.type === 'dir' || f.type === 'directory'));
        if (hit) { parent = String(hit.id); continue; }
        const made = await call(token, 'POST', `/3/drive/${driveId}/files/${parent}/directory`, { json: { name } });
        if (!made || !made.id) throw new Error('Could not create the folder "' + name + '".');
        parent = String(made.id);
      }
      return parent;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Could not open or create the folder "' + path + '".');
}

async function resolve(cfg) {
  const token = (cfg.kdriveToken || '').trim(), folder = (cfg.kdriveFolder || '').trim();
  if (!token) throw new Error('Paste the kDrive token first.');
  if (!folder) throw new Error('Enter a folder name.');
  const key = [token, cfg.kdriveDriveId, folder].join('|');
  if (cache.key === key && cache.dirId) return { token, driveId: cache.driveId, dirId: cache.dirId };
  const driveId = await findDrive(token, cfg.kdriveDriveId);
  const dirId = await ensureFolder(token, driveId, folder);
  Object.assign(cache, { key, driveId, dirId });
  return { token, driveId, dirId };
}

async function test(cfg) {
  const r = await resolve(cfg);
  return { driveId: r.driveId, dirId: r.dirId };
}

async function upload(cfg, { data, name }) {
  const { token, driveId, dirId } = await resolve(cfg);
  const buf = Buffer.from(data);
  const q = new URLSearchParams({ directory_id: dirId, file_name: name, total_size: String(buf.length), conflict: 'rename' });
  try {
    return await call(token, 'POST', `/3/drive/${driveId}/upload?${q}`, { body: buf, headers: { 'Content-Type': 'application/octet-stream' } });
  } catch (e) { cache.key = ''; throw e; } // folder may have been deleted: look it up again next time
}

module.exports = { test, upload };
