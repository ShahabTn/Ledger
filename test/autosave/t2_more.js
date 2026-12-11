// T2 TradingView capture is copied into Captures/ the moment it arrives.
// T3 New laptop, NO MT5 account: history comes back from Ledger-archive/,
//    and an old thin auto-link is filled out to the full snapshot.
// T4 Two laptops: tags / hidden flags travel through ledger_U.json.
const path = require('path'), fs = require('fs'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : require('path').resolve(__dirname, '..', '..');
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);

async function t2() {
  const base = fs.mkdtempSync('/tmp/t2-');
  const F = path.join(base, 'Ledger'), TV = path.join(base, 'TV');
  fs.mkdirSync(F); fs.mkdirSync(TV);
  const h = makeHarness(REPO, { settings: { screenshotFolder: F, twScreenshotFolder: TV } });
  await h.handlers['start-tw-watcher']({});
  await sleep(700);
  fs.writeFileSync(path.join(TV, 'XAUUSD_2026-12-10_14-03.png'), Buffer.from(PNG_B64, 'base64'));
  await sleep(3500);
  const found = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : found.push(p); } };
  if (fs.existsSync(path.join(F, 'Captures'))) walk(path.join(F, 'Captures'));
  say('T2 captures:', found.map(p => path.relative(F, p)));
  assert.strictEqual(found.length, 1, 'one capture copied');
  assert(fs.existsSync(path.join(TV, 'XAUUSD_2026-12-10_14-03.png')), 'original left in place');
  assert(h.sentToRenderer.some(([ch]) => ch === 'tw-screenshot-captured'), 'Fast Log still receives it');
  // Logged: the Captures copy goes, and is marked for removal from the clouds.
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(1500);
  const n = await r.w.eval(`forgetCaptureCopies([{filename: 'XAUUSD_2026-12-10_14-03.png'}], [{relPath: 'Trades/x.png'}])`);
  const left = []; if (fs.existsSync(path.join(F, 'Captures'))) walk(path.join(F, 'Captures')); 
  const gone = !fs.existsSync(found[0]);
  const marked = r.w.eval(`Object.keys(deletedFiles).filter(k => k.startsWith('Captures/'))`);
  say('T2 after logging: removed', n, 'file gone:', gone, 'marked for cloud removal:', [...marked]);
  assert(n === 1 && gone && marked.length === 1, 'logged capture copy removed');
  // Not logged (picture never reached the folder): nothing removed.
  assert.strictEqual(await r.w.eval(`forgetCaptureCopies([{filename: 'other.png'}], [{dataUrl: 'x'}])`), 0);
  await h.handlers['stop-tw-watcher']({});
  say('T2 PASS');
}

async function t3() {
  const F = fs.mkdtempSync('/tmp/t3-');
  const camp = { id: 'C-7', direction: 'BUY', volume: 0.2, realized_pl_usd: 120, basket_mae_usd: -40, basket_mfe_usd: 180,
    open_time: '2026-11-20 14:01:00', close_time: '2026-11-20 14:40:00',
    legs: [{ ticket: 9001, type: 'BUY', volume: 0.1, open_price: 2650.1, close_price: 2656, profit: 59, open_time: '2026-11-20 14:01:00', close_time: '2026-11-20 14:40:00' },
           { ticket: 9002, type: 'BUY', volume: 0.1, open_price: 2651.0, close_price: 2657, profit: 61, open_time: '2026-11-20 14:05:00', close_time: '2026-11-20 14:40:00' }] };
  fs.mkdirSync(path.join(F, 'Ledger-archive', '55501234'), { recursive: true });
  fs.writeFileSync(path.join(F, 'Ledger-archive', '55501234', '2026-11.json'), JSON.stringify({ login: '55501234', month: '2026-11', campaigns: [camp] }));
  // A trade linked by the OLD auto-link: thin snapshot, login guessed from a label.
  const trade = { id: 'tr9', date: '2026-11-20', time: '14:01', direction: 'long', tags: [], shots: [], updatedAt: 5,
    mt5Link: { accountLogin: '5550123499', tickets: [9001, 9002], auto: true,
      snapshot: { savedAt: 1, id: 'C-7', direction: 'BUY', realizedPl: 120, legs: [] } } };
  fs.writeFileSync(path.join(F, 'ledger_U.json'), JSON.stringify({ type: 'ledger-data', version: 2, trades: [trade], deletedIds: {}, deletedFiles: {} }));
  const h = makeHarness(REPO, { settings: { screenshotFolder: F } });   // no analyserAccounts at all
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(3000);
  const n = r.w.eval('mtAnCampaigns.length'), vis = r.w.eval('mtAnVisibleCampaigns().length');
  say('T3 campaigns from archive:', n, 'visible:', vis);
  assert(n === 1 && vis === 1, 'archived campaign visible with no MT5 account');
  const led = JSON.parse(fs.readFileSync(path.join(F, 'ledger_U.json'), 'utf8'));
  const ln = led.trades[0].mt5Link;
  say('T3 link after upgrade:', JSON.stringify({ login: ln.accountLogin, keys: Object.keys(ln.snapshot), legs: ln.snapshot.legs.length }));
  assert.strictEqual(String(ln.accountLogin), '55501234');
  assert(ln.snapshot.openTime && ln.snapshot.legs.length === 2 && ln.snapshot.volume === 0.2, 'snapshot filled out');
  assert(r.w.eval(`!!mt5ResolveLink(trades[0])`), 'link resolves against the archive');
  say('T3 PASS');
}

async function t4() {
  // Laptop A edits tags and hides a campaign; laptop B starts from A's file.
  const F = fs.mkdtempSync('/tmp/t4-');
  const hA = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const a = await loadRenderer(REPO, hA.api, { ledger_custom_tags_v1: JSON.stringify(['Old']) });
  await sleep(2000);
  a.w.eval(`customTags = ['Breakout','NYOpen']; saveCustomTags();`);
  a.w.eval(`mtAnHidden = {'L55501234::T9001,9002': {reason:'', hiddenAt:'x'}}; mtAnSaveHidden();`);
  await sleep(1200);
  const led = JSON.parse(fs.readFileSync(path.join(F, 'ledger_U.json'), 'utf8'));
  say('T4 file prefs:', JSON.stringify({ tags: led.prefs.customTags, hidden: Object.keys(led.prefs.mtAnHidden.v) }));
  assert.deepStrictEqual(led.prefs.customTags.v, ['Breakout', 'NYOpen']);
  assert(led.prefs.customTags.at > 0);
  const hB = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const b = await loadRenderer(REPO, hB.api, { ledger_custom_tags_v1: JSON.stringify(['Old']) });
  await sleep(2500);
  const bTags = JSON.parse(b.w.localStorage.getItem('ledger_custom_tags_v1'));
  const bHidden = JSON.parse(b.w.localStorage.getItem('ledger_analyser_hidden_v1') || '{}');
  say('T4 laptop B tags:', bTags, 'hidden:', Object.keys(bHidden));
  assert.deepStrictEqual(bTags, ['Breakout', 'NYOpen'], 'newer tags win (deleted "Old" stays deleted)');
  assert(bHidden['L55501234::T9001,9002'], 'hidden flag arrived');
  say('T4 PASS');
}

(async () => {
  const which = process.argv[3] || 'all';
  if (which === 'all' || which === 't2') await t2();
  if (which === 'all' || which === 't3') await t3();
  if (which === 'all' || which === 't4') await t4();
  process.exit(0);
})().catch(e => { origLog('FAIL', e); process.exit(1); });
