// T7 the small sync status (top bar, after the OCR pill): green/red + text,
//    and the daily-copy button is gone.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : path.resolve(__dirname, '..', '..');
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger|News)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);

async function state(settings, stub) {
  const h = makeHarness(REPO, { settings });
  if (stub) stub(h);
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(1800);
  await r.w.eval('syncStatePaint()');
  const dot = r.w.document.getElementById('syncStateDot').style.background;
  const txt = r.w.document.getElementById('syncStateLabel').textContent;
  const tip = r.w.document.getElementById('syncStateText').title;
  return { r, h, dot, txt, tip };
}
const GREEN = /48, 209, 88|#30D158/i, RED = /255, 69, 58|#FF453A/i;

(async () => {
  const base = fs.mkdtempSync('/tmp/t7-');
  // 1. Folder inside kDrive desktop: green
  const F1 = path.join(base, 'kDrive', 'Ledger XAU'); fs.mkdirSync(F1, { recursive: true });
  const a = await state({ screenshotFolder: F1 });
  say('T7 inside kDrive:', a.dot, '|', a.txt, '|', a.tip);
  assert(GREEN.test(a.dot) && /^Synced/.test(a.txt) && /kDrive/.test(a.tip));
  assert(a.r.w.document.querySelector('.ocrsyncgroup > .flashcol.flashdots + #syncStateText'), 'chip sits right after the OCR pill');
  assert(!a.r.w.document.getElementById('autoBundleBtn'), 'daily button removed');
  // 2. Plain local folder, no kDrive set up: red
  const F2 = path.join(base, 'Local'); fs.mkdirSync(F2);
  const b = await state({ screenshotFolder: F2 });
  say('T7 local only:', b.dot, '|', b.txt, '|', b.tip);
  assert(RED.test(b.dot) && b.txt === 'Not synced' && /local/i.test(b.tip));
  // 3. kDrive API: red before, green after a sync
  const c = await state({ screenshotFolder: F2 }, h => {
    h.handlers['kdrive-get-config'] = () => ({ driveId: '1', directoryId: '2', hasToken: true });
    h.handlers['kdrive-upload-named-file'] = () => ({ ok: true });
    h.handlers['kdrive-download-named-file'] = () => ({ ok: true, exists: false });
    h.handlers['kdrive-delete-named-file'] = () => ({ ok: true });
    h.handlers['kdrive-sync'] = () => ({ ok: true, uploaded: 1, downloaded: 0, created: 0, cleared: [] });
  });
  say('T7 API before:', c.dot, '|', c.txt);
  assert(RED.test(c.dot));
  await c.r.w.eval('runKDriveSync(false, true)');
  await c.r.w.eval('syncStatePaint()');
  const dot = c.r.w.document.getElementById('syncStateDot').style.background;
  const txt = c.r.w.document.getElementById('syncStateLabel').textContent;
  say('T7 API after sync:', dot, '|', txt);
  assert(GREEN.test(dot) && /^Synced \d\d:\d\d$/.test(txt));
  say('T7 PASS');
  process.exit(0);
})().catch(e => { origLog('T7 FAIL', e); process.exit(1); });
