// Fresh Mac, no folder ever chosen, kDrive desktop app installed.
// Work already in the app: one trade with a picture held inside it, a custom
// tag. Expect: a folder is created inside kDrive, the journal is written
// there at once, the picture becomes a real file, the tag is in the journal.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : require('path').resolve(__dirname, '..', '..');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

(async () => {
  const h = makeHarness(REPO, { kdriveDesktop: true });
  const trade = { id: 't1', date: '2026-12-01', time: '10:15', direction: 'long', tags: [], result: 'win',
    shots: [{ timeframe: '5m', ba: 'after', dataUrl: PNG }], updatedAt: 1000 };
  const r = await loadRenderer(REPO, h.api, {
    ledger_xau_trades_v2: JSON.stringify([trade]),
    ledger_custom_tags_v1: JSON.stringify(['MyTag']),
  });
  await sleep(2500);
  const folder = path.join(h.home, 'kDrive', 'Ledger XAU');
  console.log('folder exists:', fs.existsSync(folder));
  assert(fs.existsSync(folder), 'default folder inside kDrive');
  const settings = JSON.parse(fs.readFileSync(path.join(h.userData, 'ledger-settings.json'), 'utf8'));
  assert.strictEqual(settings.screenshotFolder, folder);
  const led = JSON.parse(fs.readFileSync(path.join(folder, 'ledger_U.json'), 'utf8'));
  console.log('ledger trades:', led.trades.length, 'shot:', JSON.stringify(led.trades[0].shots[0]));
  assert.strictEqual(led.trades.length, 1);
  const shot = led.trades[0].shots[0];
  assert(shot.relPath && !shot.dataUrl, 'picture moved out of the journal');
  assert(fs.existsSync(path.join(folder, shot.relPath)), 'picture file on disk');
  console.log('prefs.customTags:', JSON.stringify(led.prefs.customTags));
  assert.deepStrictEqual(led.prefs.customTags.v, ['MyTag']);
  const errs = r.errors.filter(e => !/Not implemented|getContext|navigation/i.test(e));
  if (errs.length) console.log('renderer errors:\n' + errs.slice(0, 5).join('\n---\n'));
  console.log('T1 PASS');
  process.exit(0);
})().catch(e => { console.error('T1 FAIL', e); process.exit(1); });
