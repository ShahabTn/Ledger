'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.resolve(__dirname, '..');
const dash = require(path.join(rootDir, 'src', 'dashboard.js'));
const indexHtml = fs.readFileSync(path.join(rootDir, 'src', 'index.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS:', name);
  } catch (err) {
    console.error('  FAIL:', name);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('Running Draft 1 UI & Structural Regression Tests...');

test('Theme registry contains all 6 modern + 3 classic themes with valid base/skin', () => {
  assert.strictEqual(dash.THEME_DEFS.length, 9);
  ['obsidian', 'tvcarbon', 'sapphire', 'graphite'].forEach(id => {
    const m = dash.resolveThemeMeta(id);
    assert.strictEqual(m.base, 'dark');
    assert.strictEqual(m.skin, id);
  });
  ['nordic', 'ivory'].forEach(id => {
    const m = dash.resolveThemeMeta(id);
    assert.strictEqual(m.base, 'light');
    assert.strictEqual(m.skin, id);
  });
  assert.strictEqual(dash.resolveThemeMeta('light').base, 'light');
  assert.strictEqual(dash.resolveThemeMeta('dark').base, 'dark');
  assert.strictEqual(dash.resolveThemeMeta('midnight').skin, 'midnight');
  assert.strictEqual(dash.resolveThemeMeta('unknown-skin').id, 'obsidian');
});

test('Dashboard computeDashboardSummary handles completely empty data safely', () => {
  const s = dash.computeDashboardSummary([], [], [], 'month', new Date('2026-12-09T12:00:00Z'));
  assert.strictEqual(s.totalCamps, 0);
  assert.strictEqual(s.netPl, 0);
  assert.strictEqual(s.winRate, null);
  assert.strictEqual(s.profitFactor, null);
  assert.strictEqual(s.maxDd, 0);
  assert.strictEqual(s.avgHoldMin, null);
  assert.strictEqual(s.avgGiveback, null);
  assert.strictEqual(s.planPct, null);
  assert.deepStrictEqual(s.topTags, []);
});

test('Dashboard range bucketing (today / week / month) and KPI metrics work accurately', () => {
  const now = new Date('2026-12-09T15:00:00'); // Wednesday Dec 9, 2026
  const campaigns = [
    { id: 'C-1', realizedPl: 200, volume: 0.4, giveback: 40, openTime: '2026.12.09 09:00:00', closeTime: '2026.12.09 09:10:00' },
    { id: 'C-2', realizedPl: -50, volume: 0.2, giveback: 10, openTime: '2026.12.08 10:00:00', closeTime: '2026.12.08 10:05:00' },
    { id: 'C-3', realizedPl: 100, volume: 0.2, giveback: 20, openTime: '2026.12.02 08:00:00', closeTime: '2026.12.02 08:15:00' },
    { id: 'C-0', realizedPl: 999, volume: 1.0, giveback: 0,  openTime: '2026.11.20 08:00:00', closeTime: '2026.11.20 08:10:00' },
  ];
  const tradesList = [
    { date: '2026-12-09', time: '09:00', followed: 'yes', outcome: 'target', tags: ['SSMT-1H', 'FVG-5m'] },
    { date: '2026-12-08', time: '10:00', followed: 'no',  outcome: 'stop',   tags: ['Late-Chase'] },
  ];
  const oppsList = [
    { kind: 'opp', status: 'to_review', date: '2026-12-09', notes: 'Missed NY sweep' },
    { kind: 'tip', status: 'to_review', date: '2026-12-09', notes: 'Avoid news' },
  ];

  const today = dash.computeDashboardSummary(campaigns, tradesList, oppsList, 'today', now);
  assert.strictEqual(today.totalCamps, 1);
  assert.strictEqual(today.netPl, 200);
  assert.strictEqual(today.winRate, 100);
  assert.strictEqual(today.openOpps.length, 1);

  const week = dash.computeDashboardSummary(campaigns, tradesList, oppsList, 'week', now);
  assert.strictEqual(week.totalCamps, 2);
  assert.strictEqual(week.netPl, 150);
  assert.strictEqual(week.winRate, 50);
  assert.strictEqual(week.profitFactor, 4);
  assert.strictEqual(week.planPct, 50);

  const month = dash.computeDashboardSummary(campaigns, tradesList, oppsList, 'month', now);
  assert.strictEqual(month.totalCamps, 3);
  assert.strictEqual(month.netPl, 250);
  assert.strictEqual(month.maxDd, 50);
  assert.strictEqual(month.curStreak, 1);
});

test('src/index.html links new assets and preserves all 10 tabs, OCR hooks, Review & MT5 IDs', () => {
  assert(indexHtml.includes('href="themes.css"'));
  assert(indexHtml.includes('href="dashboard.css"'));
  assert(indexHtml.includes('src="dashboard.js"'));

  // 10 tabs
  ['data-tab="dashboard"', 'data-tab="fastlog"', 'data-tab="history"', 'data-tab="opphistory"',
   'data-tab="forecast"', 'data-tab="tutor"', 'data-tab="questions"', 'data-tab="calendar"',
   'data-tab="stats"', 'data-tab="data"'].forEach(tok => {
    assert(indexHtml.includes(tok), `Missing tab attribute: ${tok}`);
  });

  // Critical OCR & TradingView watcher hooks preserved
  ['id="fastLogStaging"', 'onTWScreenshotCaptured', 'onTWTimeframeDetected', 'renderFLStaging'].forEach(tok => {
    assert(indexHtml.includes(tok), `Missing OCR hook: ${tok}`);
  });

  // Critical Review & MT5 DOM IDs preserved
  ['id="calGrid"', 'id="calGrid2"', 'id="calChart"', 'id="sessSection"', 'id="perSection"',
   'id="tagsSection"', 'id="scatSection"', 'id="compSection"', 'id="mtAnCampaignsTable"',
   'id="mtAnLegsTable"', 'id="mtAnChartSvg"'].forEach(tok => {
    assert(indexHtml.includes(tok), `Missing Review/MT5 ID: ${tok}`);
  });
});

test('Trades, Missed, Forecast, and Tutor all use identical locked 7-column Style 1 flat list', () => {
  const lockedColgroup = '<colgroup><col class="lx-c1"><col class="lx-c2"><col class="lx-c3"><col class="lx-c4"><col class="lx-c5"><col class="lx-c6"><col class="lx-c7"></colgroup>';
  const matches = indexHtml.split(lockedColgroup).length - 1;
  assert.strictEqual(matches, 4, `Expected 4 identical locked 7-col colgroups (Trades/Missed/Forecast/Tutor), got ${matches}`);
  assert(indexHtml.includes('id="historyTable"'));
  assert(indexHtml.includes('data-match-mt5='));
  assert(indexHtml.includes('data-cycle-opp='));
  assert(indexHtml.includes('data-cycle-fc='));
  assert(indexHtml.includes('lxMiniSparkHtml('));
  const themesCss = fs.readFileSync(path.join(rootDir, 'src', 'themes.css'), 'utf8');
  assert(themesCss.includes('.lx-list7 col.lx-c1'));
  assert(themesCss.includes('#panel-history .filterbar > select'));
});

test('Every inline <script> block in src/index.html parses with zero JS syntax errors', () => {
  const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m, count = 0;
  while ((m = re.exec(indexHtml)) !== null) {
    const code = m[1].trim();
    if (!code) continue;
    count++;
    new vm.Script(code, { filename: `src/index.html#script-${count}` });
  }
  assert(count >= 2, 'Expected at least 2 inline script blocks in src/index.html');
});

if (!process.exitCode) {
  console.log(`\nAll ${passed} Draft 1 UI tests passed!`);
}
