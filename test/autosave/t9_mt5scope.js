// T9 The MT5 account picker beside Day: connected accounts by default, removed
// ones on request, and every analysis follows the choice.
const fs = require('fs'), path = require('path'), assert = require('assert');
const { makeHarness, loadRenderer, sleep } = require('./harness');
const REPO = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : path.resolve(__dirname, '..', '..');
const origLog = console.log; console.log = (...a) => { if (!/^\[(read-json-file|TW|OCR|Ledger|Archive)/.test(String(a[0]))) origLog(...a); };
const say = (...a) => origLog(...a);
(async () => {
  const F = fs.mkdtempSync('/tmp/t9-');
  const h = makeHarness(REPO, { settings: { screenshotFolder: F } });
  const r = await loadRenderer(REPO, h.api, {});
  await sleep(2500);
  const w = r.w;
  w.eval(`
    mtAnAccounts = [{filePath:'/mt5/a.json', login:335160, broker:'Fusion'}];
    const mk = (id, key, label, pl) => ({ id, key: key + '::' + id, accountKey: key, accountLabel: label, realizedPl: pl, openTime:'2026-12-10 10:00:00', closeTime:'2026-12-10 10:30:00', legs:[{ticket: id}] });
    mtAnCampaigns = [mk('A1','/mt5/a.json','#335160',10), mk('A2','/mt5/a.json','#335160',20),
                     mk('R1','archive::365605','#365605',-7), mk('R2','archive::365605','#365605',2), mk('R3','archive::365605','#365605',63)];
    mtAnRenderAccountTabs();
  `);
  const n = () => w.eval('mtAnVisibleCampaigns().map(c => c.id).join(",")');
  const opts = [...w.document.querySelectorAll('#mtAnScopeSel option')].map(o => o.textContent);
  say('T9 picker:', opts, '| default shows:', n());
  assert.deepStrictEqual(opts, ['All active MT5', 'Fusion · #335160', 'Removed MT5', 'All MT5 incl. removed']);
  assert.strictEqual(n(), 'A1,A2', 'removed account hidden by default');
  const sel = w.document.getElementById('mtAnScopeSel');
  sel.value = 'removed'; sel.dispatchEvent(new w.Event('change'));
  say('T9 removed ->', n()); assert.strictEqual(n(), 'R1,R2,R3');
  sel.value = 'everything'; sel.dispatchEvent(new w.Event('change'));
  say('T9 everything ->', n()); assert.strictEqual(n(), 'A1,A2,R1,R2,R3');
  assert.strictEqual(w.localStorage.getItem('ledger_xau_mtan_scope_v1'), 'everything', 'choice remembered (and synced)');
  // The Review calendar's picker offers the same choices and follows.
  const cal = [...w.document.querySelectorAll('#calAccountPick option')].map(o => o.value);
  say('T9 Review picker:', cal, 'selected', w.document.getElementById('calAccountPick').value);
  assert(cal.includes('removed') && cal.includes('everything'));
  // (it shows "typed only" while MT5 is switched off in Review; otherwise the same choice)
  assert(['everything', 'none'].includes(w.document.getElementById('calAccountPick').value));
  sel.value = 'all'; sel.dispatchEvent(new w.Event('change'));
  assert.strictEqual(n(), 'A1,A2');
  assert.strictEqual(r.errors.filter(e => /mtAnScope|mtAnKeyInScope|mtAnSetFilter/.test(e)).length, 0);
  say('T9 PASS'); process.exit(0);
})().catch(e => { origLog('FAIL', e); process.exit(1); });
