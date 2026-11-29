'use strict';
// Run with:  node test/snap-reader.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanSnapFolder, defaultSnapFolder } = require('../snap-reader');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const meta = (id, extra) => JSON.stringify(Object.assign({
  app: 'snap', version: 1, id, sentAt: '2026-11-28T12:45:12.000Z', localDate: '2026-11-28',
  localTime: '13:45:12', image: id + '.png', text: 'اف‌وی‌جی یک ساعته', layout: 'single',
  destination: 'Daily review', telegram: { link: 'https://t.me/c/1/5', messageId: 4711, asFile: false }
}, extra || {}));
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('  ok  ' + name); };

test('default folder is ~/Documents/Snap/sent', () => {
  assert.strictEqual(defaultSnapFolder('/Users/x'), path.join('/Users/x', 'Documents', 'Snap', 'sent'));
});
test('missing folder -> exists:false, no error', () => {
  const r = scanSnapFolder(path.join(dir, 'nope'));
  assert.strictEqual(r.exists, false); assert.deepStrictEqual(r.items, []);
});
test('complete pair is imported once (known ids are skipped)', () => {
  fs.writeFileSync(path.join(dir, 'a.png'), PNG); fs.writeFileSync(path.join(dir, 'a.json'), meta('a'));
  const r1 = scanSnapFolder(dir, new Set());
  assert.strictEqual(r1.items.length, 1); assert.strictEqual(r1.items[0].id, 'a');
  assert.strictEqual(r1.items[0].meta.text, 'اف‌وی‌جی یک ساعته');
  const r2 = scanSnapFolder(dir, new Set(['a']));
  assert.strictEqual(r2.items.length, 0);
});
test('.json without its image is ignored until the image appears', () => {
  fs.writeFileSync(path.join(dir, 'b.json'), meta('b'));
  let r = scanSnapFolder(dir, new Set(['a']));
  assert.strictEqual(r.items.length, 0); assert.ok(r.skipped >= 1);
  fs.writeFileSync(path.join(dir, 'b.png'), PNG);
  r = scanSnapFolder(dir, new Set(['a']));
  assert.deepStrictEqual(r.items.map(i => i.id), ['b']);
});
test('broken JSON is skipped without crashing', () => {
  fs.writeFileSync(path.join(dir, 'c.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'd.json'), '[]');
  fs.writeFileSync(path.join(dir, 'e.json'), JSON.stringify({ id: 'e' }));
  const r = scanSnapFolder(dir, new Set(['a', 'b']));
  assert.strictEqual(r.items.length, 0); assert.ok(r.skipped >= 3);
});
test('same id twice gives one item', () => {
  fs.writeFileSync(path.join(dir, 'f1.png'), PNG);
  fs.writeFileSync(path.join(dir, 'f1.json'), meta('f', { image: 'f1.png' }));
  fs.writeFileSync(path.join(dir, 'f2.json'), meta('f', { image: 'f1.png' }));
  const r = scanSnapFolder(dir, new Set(['a', 'b']));
  assert.strictEqual(r.items.filter(i => i.id === 'f').length, 1);
});
test('optional fields may be missing; an image path cannot leave the folder', () => {
  fs.writeFileSync(path.join(dir, 'g.png'), PNG);
  fs.writeFileSync(path.join(dir, 'g.json'), JSON.stringify(
    { id: 'g', sentAt: '2026-11-29T08:00:00Z', localDate: '2026-11-29', image: '../../g.png' }));
  const r = scanSnapFolder(dir, new Set(['a', 'b', 'f']));
  const g = r.items.find(i => i.id === 'g');
  assert.ok(g); assert.strictEqual(path.dirname(g.imagePath), dir);
});
test('the reader never changes the folder', () => {
  const before = fs.readdirSync(dir).sort().join(',');
  scanSnapFolder(dir, new Set()); scanSnapFolder(dir, new Set());
  assert.strictEqual(fs.readdirSync(dir).sort().join(','), before);
});
fs.rmSync(dir, { recursive: true, force: true });
console.log('ALL PASS (' + n + ' tests)');
