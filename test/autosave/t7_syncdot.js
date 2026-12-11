// T7 the sync chip after the OCR pill: "Synced HH:MM  KD ●  GD ●".
//    One dot per service in use, green/red each; "Not synced" + red dot when
//    nothing is in use. Google Drive syncs automatically like kDrive, and not
//    when the folder is already inside the Google Drive desktop folder.
//    The daily-copy button is gone.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : path.resolve(__dirname, '..', '..');
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger|News)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);
const GREEN = /48, 209, 88|#30D158/i, RED = /255, 69, 58|#FF453A/i;

function stubKD(h, calls) {
  h.handlers['kdrive-get-config'] = () => ({ driveId: '1', directoryId: '2', hasToken: true });
  h.handlers['kdrive-upload-named-file'] = () => ({ ok: true });
  h.handlers['kdrive-download-named-file'] = () => ({ ok: true, exists: false });
  h.handlers['kdrive-delete-named-file'] = () => ({ ok: true });
  h.handlers['kdrive-sync'] = () => { calls.push('kd'); return { ok: true, uploaded: 1, downloaded: 0, created: 0, cleared: [] }; };
}
function stubGD(h, calls, failLedger) {
  h.handlers['gdrive-get-config'] = () => ({ clientId: 'x', folderName: 'Ledger', connected: true, accountLabel: 'me@x.com' });
  h.handlers['gdrive-read-ledger'] = () => failLedger ? { ok: false, error: 'http-500' } : { ok: true, exists: false };
  h.handlers['gdrive-write-ledger'] = () => ({ ok: true });
  h.handlers['gdrive-sync'] = () => { calls.push('gd'); return { ok: true, uploaded: 2, downloaded: 0, created: 0, cleared: [] }; };
}
async function open(settings, stub) {
  const h = makeHarness(REPO, { settings });
  if (stub) stub(h);
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(1800);
  return { h, r };
}
async function chip(r) {
  await r.w.eval('syncStatePaint()');
  const d = r.w.document;
  const col = el => GREEN.test(el.style.background) ? 'green' : RED.test(el.style.background) ? 'red' : '?';
  const svc = id => { const el = d.getElementById(id); return el.style.display === 'none' ? null : col(el.querySelector('i')); };
  const lone = d.getElementById('syncStateDot');
  return { label: d.getElementById('syncStateLabel').textContent, kd: svc('syncSvcKD'), gd: svc('syncSvcGD'),
           lone: lone.style.display === 'none' ? null : col(lone), tip: d.getElementById('syncStateText').title };
}
const idle = r => r.w.eval('kdAutoLastInput = Date.now() - 3*60*1000; kdAutoLastRun = 0; gdAutoLastRun = 0;');
const idleAgain = r => r.w.eval('kdAutoLastInput = Date.now() - 3*60*1000;');

(async () => {
  const base = fs.mkdtempSync('/tmp/t7-');
  // 1. Folder inside kDrive desktop: "Synced HH:MM KD ●green", GD hidden.
  const F1 = path.join(base, 'kDrive', 'Ledger XAU'); fs.mkdirSync(F1, { recursive: true });
  let { r } = await open({ screenshotFolder: F1 });
  let c = await chip(r);
  say('T7 inside kDrive:', JSON.stringify(c));
  assert(/^Synced \d\d:\d\d$/.test(c.label) && c.kd === 'green' && c.gd === null && c.lone === null);
  assert(r.w.document.querySelector('.ocrsyncgroup > .flashcol.flashdots + #syncStateText'), 'chip right after the OCR pill');
  assert(!r.w.document.getElementById('autoBundleBtn'), 'daily button removed');

  // 2. Plain local folder, nothing set up: "Not synced" + one red dot.
  const F2 = path.join(base, 'Local'); fs.mkdirSync(F2);
  ({ r } = await open({ screenshotFolder: F2 }));
  c = await chip(r);
  say('T7 local only:', JSON.stringify(c));
  assert(c.label === 'Not synced' && c.lone === 'red' && c.kd === null && c.gd === null);

  // 3. Local folder, kDrive + Google Drive connected: both red, then the
  //    automatic sync runs each (one per tick) and both turn green.
  const calls = [];
  ({ r } = await open({ screenshotFolder: F2 }, h => { stubKD(h, calls); stubGD(h, calls); }));
  c = await chip(r);
  say('T7 both, before:', JSON.stringify(c));
  assert(c.label === 'Not synced' && c.kd === 'red' && c.gd === 'red' && c.lone === null);
  await idle(r); await r.w.eval('kdAutoTick()');
  await idleAgain(r); await r.w.eval('kdAutoTick()');
  c = await chip(r);
  say('T7 both, after auto sync:', calls, JSON.stringify(c));
  assert.deepStrictEqual(calls, ['kd', 'gd'], 'kDrive then Google Drive, automatically');
  assert(/^Synced \d\d:\d\d$/.test(c.label) && c.kd === 'green' && c.gd === 'green');

  // 4. Google Drive journal upload fails: GD red, KD stays green, reason on hover.
  const calls4 = [];
  ({ r } = await open({ screenshotFolder: F2 }, h => { stubKD(h, calls4); stubGD(h, calls4, true); }));
  await idle(r); await r.w.eval('kdAutoTick()');
  await idleAgain(r); await r.w.eval('kdAutoTick()');
  c = await chip(r);
  say('T7 GD failing:', JSON.stringify(c));
  assert(c.kd === 'green' && c.gd === 'red' && /Google Drive: .*http-500/.test(c.tip));

  // 5. Folder inside the Google Drive desktop folder: GD green, its API sync never runs.
  const F5 = path.join(base, 'Library', 'CloudStorage', 'GoogleDrive-me@x.com', 'My Drive', 'Ledger'); fs.mkdirSync(F5, { recursive: true });
  const calls5 = [];
  ({ r } = await open({ screenshotFolder: F5 }, h => stubGD(h, calls5)));
  await idle(r); await r.w.eval('kdAutoTick()');
  c = await chip(r);
  say('T7 inside Google Drive:', calls5, JSON.stringify(c));
  assert(calls5.length === 0 && c.gd === 'green' && c.kd === null && /^Synced/.test(c.label));
  say('T7 PASS');
  process.exit(0);
})().catch(e => { origLog('T7 FAIL', e); process.exit(1); });
