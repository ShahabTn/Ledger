'use strict';
const http = require('http');
const assert = require('assert');
const log = [];
const srv = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    log.push({ m: req.method, u: req.url, a: req.headers.authorization, b: Buffer.concat(chunks) });
    const out = (d) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ result: 'success', data: d })); };
    if (req.url === '/1/profile') return out({ current_account_id: 5 });
    if (req.url === '/2/drive?account_id=5') return out([{ id: 777 }]);
    if (req.url.startsWith('/3/drive/777/files/1/files')) return out([{ id: 9, name: 'other', type: 'dir' }]);
    if (req.url === '/3/drive/777/files/1/directory') return out({ id: 41 });
    if (req.url === '/3/drive/777/files/41/files') return out([]);
    if (req.url === '/3/drive/777/files/41/directory') return out({ id: 42 });
    if (req.url.startsWith('/3/drive/777/upload')) return out({ id: 100 });
    res.statusCode = 404; res.end('{}');
  });
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.KDRIVE_API = 'http://127.0.0.1:' + srv.address().port;
  const kd = require('../../snapshot-app/main/kdrive');
  const cfg = { kdriveToken: 'TOK', kdriveFolder: 'Trade/SnapShot', kdriveDriveId: '' };
  const t = await kd.test(cfg);
  assert.deepStrictEqual(t, { driveId: '777', dirId: '42' });
  await kd.upload(cfg, { data: Buffer.from('hello'), name: 'a.png' });
  const up = log.find((l) => l.u.startsWith('/3/drive/777/upload'));
  assert(log.some((l) => l.b.toString().includes('SnapShot') && l.u.includes('/files/41/directory')));
  assert(up.u.includes('directory_id=42') && up.u.includes('file_name=a.png') && up.u.includes('total_size=5'));
  assert.strictEqual(up.a, 'Bearer TOK'); assert.strictEqual(up.b.toString(), 'hello');
  await assert.rejects(kd.test({ kdriveToken: '', kdriveFolder: 'x' }), /token/);
  // one big page is asked for first (so a folder far down a long list is found, not created twice),
  // and a drive that does not accept per_page is retried without it
  assert(log.some((l) => l.u === '/3/drive/777/files/1/files?per_page=1000'));
  assert(log.some((l) => l.u === '/3/drive/777/files/41/files?per_page=1000'));
  assert(log.some((l) => l.u === '/3/drive/777/files/41/files'));
  srv.close(); console.log('kdrive.test.js ok');
});
