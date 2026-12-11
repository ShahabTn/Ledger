'use strict';
// "Copy for Ledger": after a successful Telegram send, the picture and a small JSON note are put into a folder.
// Ledger reads that folder in its own window/tab. The .json is written LAST — when it exists, the pair is complete.
const fs = require('fs');
const path = require('path');

function save(dir, { data, ext, meta, now = new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const p2 = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  const time = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  let stem = `${date}_${time}`, n = 1;
  while (fs.existsSync(path.join(dir, stem + '.json'))) stem = `${date}_${time}-${++n}`;
  const image = stem + '.' + (ext === 'jpg' ? 'jpg' : 'png');
  fs.writeFileSync(path.join(dir, image), data);
  const note = {
    app: 'snapshot', version: 1, id: stem,
    sentAt: now.toISOString(), localDate: date, localTime: `${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`,
    image, ...meta,
  };
  const tmp = path.join(dir, stem + '.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(note, null, 2));
  fs.renameSync(tmp, path.join(dir, stem + '.json'));
  return path.join(dir, stem + '.json');
}

module.exports = { save };
