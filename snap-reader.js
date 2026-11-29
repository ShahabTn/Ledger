'use strict';
/* Reads the folder where the Snap app leaves a copy of every picture it sent.
 *
 * For each send Snap writes two files with the same stem:
 *     2026-11-28_134512.png    the picture as sent
 *     2026-11-28_134512.json   written LAST, so a .json means the pair is whole
 *
 * This module only READS. It never edits, moves or deletes anything in that
 * folder. It has no Electron dependency so it can be tested with a temp folder.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

function defaultSnapFolder(home) {
  return path.join(home || os.homedir(), 'Documents', 'Snap', 'sent');
}

function str(v) { return (typeof v === 'string') ? v : ''; }

/* Returns { exists, folder, items, skipped }.
 *   items   — complete pairs whose id is not in `knownIds`, oldest first:
 *             { id, meta, imagePath, ext }
 *   skipped — files that could not be used right now (broken JSON, missing
 *             fields, image not there yet). They are looked at again next scan.
 * Only id, sentAt, localDate and image are required; every other field is
 * optional. Two files with the same id give one item. */
function scanSnapFolder(folder, knownIds) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds || []);
  const out = { exists: false, folder: folder || '', items: [], skipped: 0 };
  let names;
  try {
    if (!folder || !fs.statSync(folder).isDirectory()) return out;
    out.exists = true;
    names = fs.readdirSync(folder);
  } catch (e) {
    return out;
  }
  const seen = new Set();
  for (const name of names.filter(n => /\.json$/i.test(n) && !n.startsWith('.')).sort()) {
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
    } catch (e) { out.skipped++; continue; }
    if (!meta || typeof meta !== 'object') { out.skipped++; continue; }
    const id = str(meta.id).trim();
    const image = str(meta.image).trim();
    if (!id || !str(meta.sentAt) || !/^\d{4}-\d{2}-\d{2}$/.test(str(meta.localDate)) || !image) {
      out.skipped++; continue;
    }
    if (known.has(id) || seen.has(id)) continue;
    // the image must sit in this same folder: never follow a path out of it
    const imgName = path.basename(image);
    const ext = path.extname(imgName).toLowerCase();
    const imagePath = path.join(folder, imgName);
    let ok = IMAGE_EXT.has(ext);
    try {
      const st = fs.statSync(imagePath);
      ok = ok && st.isFile() && st.size > 0 && st.size <= MAX_IMAGE_BYTES;
    } catch (e) { ok = false; }
    if (!ok) { out.skipped++; continue; }
    seen.add(id);
    out.items.push({ id, meta, imagePath, ext: ext === '.jpeg' ? '.jpg' : ext });
  }
  out.items.sort((a, b) => str(a.meta.sentAt).localeCompare(str(b.meta.sentAt)));
  return out;
}

module.exports = { scanSnapFolder, defaultSnapFolder, IMAGE_EXT };
