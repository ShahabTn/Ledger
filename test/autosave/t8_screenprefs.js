// T8 Screen preferences (theme, language, calendar, clocks, folds...) travel
// between laptops through ledger_U.json; per-computer records do not.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : path.resolve(__dirname, '..', '..');
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);
const readLed = F => JSON.parse(fs.readFileSync(path.join(F, 'ledger_U.json'), 'utf8'));

(async () => {
  const F = fs.mkdtempSync('/tmp/t8-');
  // Laptop A: your usual Mac, with trades and its own settings.
  const hA = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const a = await loadRenderer(REPO, hA.api, {
    ledger_xau_trades_v2: JSON.stringify([{ id: 't1', date: '2026-12-01', result: 'win' }]),
    ledger_theme_v1: 'ivory', ledger_lang: 'de', ledger_xau_cal_start_v1: '2026-12-01',
    ledger_xau_sclk_tz_v1: 'Europe/Berlin', ledger_xau_sync_state_v1: '{"x":1}'
  });
  await sleep(3500);
  let led = readLed(F);
  const ui = led.prefs && led.prefs.ui;
  say('T8 A file ui:', ui && ui.at > 0, ui && Object.keys(ui.v).length, 'keys');
  assert(ui && ui.at > 0, 'first run on the usual Mac records its settings');
  assert.strictEqual(ui.v.ledger_theme_v1, 'ivory');
  assert.strictEqual(ui.v.ledger_lang, 'de');
  assert(!('ledger_xau_sync_state_v1' in ui.v) && !('ledger_xau_trades_v2' in ui.v), 'per-computer and journal keys stay out');
  // A setting changed on A reaches the file on its own.
  a.w.localStorage.setItem('ledger_xau_cal_start_v1', '2026-12-08');
  await sleep(2600);
  led = readLed(F);
  say('T8 A changed calendar start ->', led.prefs.ui.v.ledger_xau_cal_start_v1);
  assert.strictEqual(led.prefs.ui.v.ledger_xau_cal_start_v1, '2026-12-08');
  const atA = led.prefs.ui.at;

  // Laptop B: brand new, only defaults. Gets A's look and does not push its own.
  const hB = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const b = await loadRenderer(REPO, hB.api, { ledger_theme_v1: 'obsidian' });
  await sleep(3500);
  const ls = b.w.localStorage;
  say('T8 B got:', ls.getItem('ledger_theme_v1'), ls.getItem('ledger_lang'), ls.getItem('ledger_xau_cal_start_v1'), ls.getItem('ledger_xau_sclk_tz_v1'),
      'reopened once:', b.w.sessionStorage.getItem('ledger_ui_reloaded'));
  assert.strictEqual(ls.getItem('ledger_theme_v1'), 'ivory');
  assert.strictEqual(ls.getItem('ledger_lang'), 'de');
  assert.strictEqual(ls.getItem('ledger_xau_cal_start_v1'), '2026-12-08');
  assert.strictEqual(ls.getItem('ledger_xau_sclk_tz_v1'), 'Europe/Berlin');
  assert.strictEqual(b.w.sessionStorage.getItem('ledger_ui_reloaded'), '1', 'page reopened once to show them');
  assert.strictEqual(readLed(F).prefs.ui.at, atA, 'B did not overwrite A');

  // Laptop C: new, and the folder has no settings yet -> it does not claim to be the source.
  const F2 = fs.mkdtempSync('/tmp/t8c-');
  const hC = makeHarness(REPO, { settings: { screenshotFolder: F2 } });
  const c = await loadRenderer(REPO, hC.api, { ledger_theme_v1: 'obsidian' });
  await sleep(3000);
  const cAt = (readLed(F2).prefs.ui || {}).at || 0;
  say('T8 C fresh, empty folder -> ui.at', cAt);
  assert.strictEqual(cAt, 0);
  say('T8 PASS');
  process.exit(0);
})().catch(e => { origLog('FAIL', e); process.exit(1); });
