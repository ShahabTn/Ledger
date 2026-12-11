'use strict';
// Tests for the parts that need no Electron: Vira receiver, TradingView folder watcher, Ledger copy.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const server = require('../../snapshot-app/main/server');
const watch = require('../../snapshot-app/main/watch');
const outbox = require('../../snapshot-app/main/outbox');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* --- receiver (Vira → SnapShot) --- */
  const got = [];
  const port = 47900 + Math.floor(Math.random() * 90);
  const r = await server.start({ port, version: 'test', onText: (t, m) => got.push([t, m]) });
  assert.ok(r.ok, r.error);
  const base = `http://127.0.0.1:${port}`;
  const post = (body, headers = {}) => fetch(base + '/text', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  let res = await fetch(base + '/ping');
  assert.deepStrictEqual(await res.json(), { ok: true, app: 'snapshot', version: 'test' });
  res = await post({ text: 'سلام' }, { 'X-Snap': '1' });
  assert.strictEqual(res.status, 200);
  res = await post({ text: 'دوم', mode: 'append' }, { 'X-Snap': '1' });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(got, [['سلام', 'replace'], ['دوم', 'append']]);
  assert.strictEqual((await post({ text: 'x' })).status, 403, 'no header → refused');
  assert.strictEqual((await post('not json', { 'X-Snap': '1' })).status, 400);
  assert.strictEqual((await post({ text: 5 }, { 'X-Snap': '1' })).status, 400);
  assert.strictEqual((await fetch(base + '/nope')).status, 404);
  const badHost = await new Promise((resolve) => require('http').get({ host: '127.0.0.1', port, path: '/ping', headers: { Host: 'evil.example' } }, (rs) => { rs.resume(); resolve(rs.statusCode); }));
  assert.strictEqual(badHost, 403, 'wrong Host → refused');
  server.__srv = r.server; r.server.close();

  // port already taken → clear error
  const a = await server.start({ port, version: 't', onText() {} });
  const b = await server.start({ port, version: 't', onText() {} });
  assert.ok(a.ok && !b.ok && /busy/.test(b.error));
  a.server.close();

  /* --- TradingView folder watcher --- */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapwatch-'));
  fs.writeFileSync(path.join(dir, 'old.png'), 'old'); // already there → must be ignored
  const seen = [];
  const w = watch.start(dir, (f) => seen.push(f), { interval: 50, settle: 100 });
  await sleep(150);
  fs.writeFileSync(path.join(dir, 'new1.png'), Buffer.from('PNGDATA'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, '.hidden.png'), 'x');
  await sleep(1200);
  // same name again after a delete = a new screenshot, so it must be picked up once more
  fs.unlinkSync(path.join(dir, 'new1.png'));
  await sleep(200);
  fs.writeFileSync(path.join(dir, 'new1.png'), Buffer.from('AGAIN'));
  await sleep(1200);
  w.stop();
  assert.deepStrictEqual(seen.map((f) => f.name), ['new1.png', 'new1.png']);
  assert.strictEqual(seen[0].data.toString(), 'PNGDATA');
  assert.strictEqual(seen[1].data.toString(), 'AGAIN');
  assert.strictEqual(watch.start('/definitely/not/here', () => {}), null);

  /* --- copy for Ledger --- */
  const out = path.join(dir, 'sent');
  const now = new Date(2026, 10, 28, 13, 45, 12);
  const j = outbox.save(out, { data: Buffer.from('IMG'), ext: 'png', now, meta: { text: 'متن', layout: 'single', sources: ['a.png'], destination: 'Daily review', telegram: { messageId: 7 } } });
  assert.strictEqual(path.basename(j), '2026-11-28_134512.json');
  const note = JSON.parse(fs.readFileSync(j, 'utf8'));
  assert.strictEqual(note.image, '2026-11-28_134512.png');
  assert.strictEqual(note.localDate, '2026-11-28'); assert.strictEqual(note.localTime, '13:45:12');
  assert.strictEqual(note.text, 'متن'); assert.strictEqual(note.telegram.messageId, 7);
  assert.strictEqual(fs.readFileSync(path.join(out, note.image)).toString(), 'IMG');
  const j2 = outbox.save(out, { data: Buffer.from('IMG2'), ext: 'jpg', now, meta: {} }); // same second → no overwrite
  assert.strictEqual(path.basename(j2), '2026-11-28_134512-2.json');
  assert.ok(!fs.readdirSync(out).some((f) => f.endsWith('.tmp')));

  console.log('misc.test.js ok');
})().catch((e) => { console.error(e); process.exit(1); });
