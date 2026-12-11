// T5 automatic kDrive sync: runs when idle + configured, skipped when the
//    folder is already inside kDrive, blocks input with the usual overlay
//    while running in the background.
// T6 daily backup always on; finished months archived automatically.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : require('path').resolve(__dirname, '..', '..');
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);

function stubKDrive(h, calls) {
  h.handlers['kdrive-get-config'] = () => ({ driveId: '1', directoryId: '2', accountId: '3', hasToken: true });
  h.handlers['kdrive-upload-named-file'] = (_e, n) => { calls.push('up:' + n); return { ok: true }; };
  h.handlers['kdrive-download-named-file'] = () => ({ ok: true, exists: false });
  h.handlers['kdrive-delete-named-file'] = () => ({ ok: true });
  h.handlers['kdrive-sync'] = async () => { calls.push('sync'); await new Promise(r => setTimeout(r, 800)); return { ok: true, uploaded: 0, downloaded: 0, created: 0, cleared: [] }; };
}

async function t5() {
  const base = fs.mkdtempSync('/tmp/t5-');
  const F = path.join(base, 'Ledger'); fs.mkdirSync(F);
  const h = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const calls = []; stubKDrive(h, calls);
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(2000);
  // Not idle yet: nothing happens.
  r.w.eval('kdAutoLastInput = Date.now()');
  await r.w.eval('kdAutoTick()');
  assert.strictEqual(calls.length, 0, 'no sync while in use');
  // Idle for 2+ minutes: it runs, quietly.
  r.w.eval('kdAutoLastInput = Date.now() - 3*60*1000');
  const p = r.w.eval('kdAutoTick()');
  await sleep(200);
  const ov = r.w.document.getElementById('globalSyncOverlay');
  const shownBefore = ov && ov.style.display === 'flex';
  // You click while it is running: click is held, overlay comes up.
  const ev = new r.w.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  r.w.document.body.dispatchEvent(ev);
  const shownAfter = ov && ov.style.display === 'flex';
  await p;
  say('T5 calls:', calls, 'overlay before click:', shownBefore, 'after click:', shownAfter, 'click blocked:', ev.defaultPrevented,
      'overlay at end:', ov && ov.style.display);
  assert(calls.includes('sync'), 'background sync ran');
  assert(!shownBefore && shownAfter && ev.defaultPrevented, 'quiet until you touch the app, then the usual overlay');
  assert.strictEqual(ov.style.display, 'none');
  // Folder inside kDrive desktop: never runs.
  const h2base = fs.mkdtempSync('/tmp/t5b-');
  const F2 = path.join(h2base, 'kDrive', 'Ledger XAU'); fs.mkdirSync(F2, { recursive: true });
  const h2 = makeHarness(REPO, { settings: { screenshotFolder: F2 } });
  const calls2 = []; stubKDrive(h2, calls2);
  const r2 = await loadRenderer(REPO, h2.api, {});
  await sleep(1500);
  r2.w.eval('kdAutoLastInput = Date.now() - 3*60*1000');
  await r2.w.eval('kdAutoTick()');
  say('T5 inside-kDrive calls:', calls2);
  assert.strictEqual(calls2.length, 0, 'kDrive app already syncs that folder');
  say('T5 PASS');
}

async function t6() {
  // No automatic daily .zip or month archive any more (two synced places are
  // the copies); the manual buttons still work.
  const F = fs.mkdtempSync('/tmp/t6-');
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const trades = [
    { id: 'a', date: '2026-10-03', time: '09:00', direction: 'short', tags: [], shots: [{ timeframe: '1m', ba: 'after', dataUrl: PNG }], updatedAt: 1 },
  ];
  const h = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const r = await loadRenderer(REPO, h.api, { ledger_xau_trades_v2: JSON.stringify(trades) });
  await sleep(2000);
  assert.strictEqual(r.w.eval('autoBundleOn()'), false, 'automatic daily zip off');
  await r.w.eval('autoBundleMaybe()');
  assert(!fs.existsSync(path.join(F, 'Ledger-bundles')), 'no automatic zip');
  assert(!fs.existsSync(path.join(F, 'Archive')), 'no automatic month archive');
  assert(r.w.document.getElementById('exportFullBundleBtn') && r.w.document.getElementById('archiveMonthBtn'), 'manual buttons stay');
  assert(!/Automatic Daily Copy/.test(r.w.document.body.innerHTML), 'automatic-copy box gone');
  const ok = await r.w.eval(`archiveMonth('2026-10')`);
  const arch = fs.readdirSync(path.join(F, 'Archive'));
  say('T6 manual Close Month ->', arch);
  assert.deepStrictEqual(arch, ['2026-10'], 'manual archive still works');
  say('T6 PASS');
}

(async () => {
  const which = process.argv[3] || 'all';
  if (which === 'all' || which === 't5') await t5();
  if (which === 'all' || which === 't6') await t6();
  process.exit(0);
})().catch(e => { origLog('FAIL', e); process.exit(1); });
