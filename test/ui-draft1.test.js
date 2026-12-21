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

test('Theme registry contains all modern + classic + try-out themes with valid base/skin', () => {
  assert.strictEqual(dash.THEME_DEFS.length, 23);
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

test('src/index.html links new assets and preserves the remaining tabs, OCR hooks, Review & MT5 IDs', () => {
  assert(indexHtml.includes('href="themes.css"'));
  assert(indexHtml.includes('href="dashboard.css"'));
  assert(indexHtml.includes('src="dashboard.js"'));

  // the compact set (Tutor, Playbook, Exit Str. and SnapShot were removed)
  ['data-tab="dashboard"', 'data-tab="fastlog"', 'data-tab="history"', 'data-tab="opphistory"',
   'data-tab="forecast"', 'data-tab="questions"', 'data-tab="calendar"',
   'data-tab="stats"', 'data-tab="data"'].forEach(tok => {
    assert(indexHtml.includes(tok), `Missing tab attribute: ${tok}`);
  });
  ['tutor', 'playbook', 'exitstr', 'snapshot', 'snapset'].forEach(k => {
    assert(!indexHtml.includes(`data-tab="${k}"`), `Removed tab still present: ${k}`);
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

test('Trades, Missed and Forecast all use identical locked 7-column Style 1 flat list', () => {
  const lockedColgroup = '<colgroup><col class="lx-c1"><col class="lx-c2"><col class="lx-c3"><col class="lx-c4"><col class="lx-c5"><col class="lx-c6"><col class="lx-c7"></colgroup>';
  const matches = indexHtml.split(lockedColgroup).length - 1;
  assert.strictEqual(matches, 3, `Expected 3 identical locked 7-col colgroups (Trades/Missed/Forecast), got ${matches}`);
  assert(indexHtml.includes('id="historyTable"'));
  assert(indexHtml.includes('data-match-mt5='));
  assert(indexHtml.includes('data-cycle-opp='));
  assert(indexHtml.includes('data-cycle-fc='));
  assert(indexHtml.includes('lxMiniSparkHtml('));
  const themesCss = fs.readFileSync(path.join(rootDir, 'src', 'themes.css'), 'utf8');
  assert(themesCss.includes('.lx-list7 col.lx-c1'));
  assert(themesCss.includes('#panel-history .filterbar > select'));
});

test('Dashboard 4 selectable Equity Curve styles + Giveback strip render safely and legacy clutter is removed', () => {
  assert.strictEqual(dash.EQ_STYLES.length, 4);
  const styleIds = dash.EQ_STYLES.map(s => s.id);
  assert.deepStrictEqual(styleIds, ['ribbon', 'hwm', 'sessions', 'pulse']);

  // Empty campaigns safety
  const emptySeries = dash.buildEquitySeries([], 'month');
  assert.strictEqual(emptySeries.length, 1);
  styleIds.forEach(st => {
    assert.strictEqual(dash.buildEquitySvg(emptySeries, st, 0), '');
  });

  // Populated campaigns across all 4 styles (including intraday path + negative campaign + daily target)
  const sampleCamps = [
    { id: 'C-1', realizedPl: -74, volume: 0.3, giveback: 12, openTime: '2026.12.09 04:10:00', closeTime: '2026.12.09 04:20:00', path: { pl: [0, 12, -85, -74] } },
    { id: 'C-2', realizedPl: 196.4, volume: 0.4, giveback: 39, openTime: '2026.12.09 09:18:00', closeTime: '2026.12.09 09:24:00', path: { pl: [0, -18, 235, 196.4] } },
    { id: 'C-3', realizedPl: 148, volume: 0.3, giveback: 44, openTime: '2026.12.09 13:15:00', closeTime: '2026.12.09 13:25:00', path: { pl: [0, -15, 192, 148] } },
  ];
  const series = dash.buildEquitySeries(sampleCamps, 'today');
  assert.strictEqual(series.length, 4);
  styleIds.forEach(st => {
    const svg = dash.buildEquitySvg(series, st, 300);
    assert(svg.startsWith('<svg') && svg.includes('</svg>'), `Style ${st} did not return valid SVG`);
    assert(!svg.includes('NaN'), `Style ${st} produced NaN coordinates`);
  });

  // Verify dashboard.js selector/giveback controls exist & 3 redundant toolbar buttons were removed
  const dashSrc = fs.readFileSync(path.join(rootDir, 'src', 'dashboard.js'), 'utf8');
  assert(dashSrc.includes('id="dashEqStyleSel"'));
  assert(dashSrc.includes('id="dashEqGbBtn"'));
  assert(!dashSrc.includes('class="dash-actions"'));
  assert(!dashSrc.includes('>+ Log Trade<'));
  assert(!dashSrc.includes('>+ Missed Opp<'));
  assert(!dashSrc.includes('>↻ Sync MT5<'));

  // Verify masthead overlap fix in themes.css
  const themesCss = fs.readFileSync(path.join(rootDir, 'src', 'themes.css'), 'utf8');
  assert(themesCss.includes('.clockbar .nyslot') && themesCss.includes('margin: 0 !important;'));

  // Verify Full / Edit Form toggle removed from Unified Log while Back to Log edit sheet remains
  assert(!indexHtml.includes('class="log-modeseg"'));
  assert(!indexHtml.includes('>Full / Edit Form<'));
  assert(indexHtml.includes('← Back to Log'));

  // Verify Unified Log header banner removed while OCR staging remains intact
  assert(!indexHtml.includes('class="log-studio-head"'));
  assert(!indexHtml.includes('OCR Pipeline Active'));

  // Verify Mini Calendar Heatmap month navigation + simulator target-reached sign
  assert(dashSrc.includes('id="dashCalPrev"') && dashSrc.includes('id="dashCalNext"'));
  const fakeChain = {
    '2026-11-12': { targetVal: 100, actual: 145 }, // reached
    '2026-11-13': { targetVal: 103, actual: 60 },  // green but below target
    '2026-11-16': { targetVal: 106, actual: -40 }, // loss
  };
  const novCal = dash.buildMiniCalendarHtml({}, new Date(2026, 10, 1), new Date(2026, 11, 9), fakeChain, null);
  assert.strictEqual(novCal.monthLbl, 'Nov 2026');
  assert.strictEqual(novCal.greenDays, 2);
  assert.strictEqual(novCal.redDays, 1);
  assert.strictEqual(novCal.targetHits, 1);
  assert(novCal.gridHtml.includes('class="dash-cal-hit"'));

  // Verify Compact Option A Trades, Missed, Forecast toolbars + single-line 34px Prop-Desk Tape
  assert(indexHtml.includes('id="histSessSeg"') && indexHtml.includes('id="histResSeg"') && indexHtml.includes('id="histViewBtn"'));
  assert(indexHtml.includes('id="oppStatusSeg"') && indexHtml.includes('id="fcResSeg"'));
  assert.strictEqual(indexHtml.split('lx-list7 lx-tape').length - 1, 3, 'Expected all 3 journal tabs to use lx-list7 lx-tape');
  assert(indexHtml.includes('data-open-chart=') && indexHtml.includes('data-filter-tag='));
  assert(indexHtml.includes('lx-conv-stars') && indexHtml.includes('histShortDate'));
  assert(indexHtml.includes('class="lx-studio"') && indexHtml.includes('mountStudioShotStage') && indexHtml.includes('renderStudioMt5Panel'));
  assert(indexHtml.includes('lx-st-grid2x2') && indexHtml.includes('data-open-shots=') && indexHtml.includes('data-st-tab="candles"'));
  assert(indexHtml.includes('Differs from MT5'));
  assert(!indexHtml.includes('id="stCandlesBtn"'), 'Duplicate Candles button should be removed from EA Path header');
  assert(indexHtml.includes('class="cardseg log-cardseg" id="cardSeg"'), 'Picture card toggle should live inside Log OCR header');
  assert(indexHtml.includes('id="lbcStartEdit"') && indexHtml.includes('id="lbcUndo"'), 'Lightbox card must open read-only with safe 2-step delete & Undo');
  assert(indexHtml.includes('calpop mtanpop lx-cpop-c lx-cpop-opt2') && indexHtml.includes('lx-cpop-split'), 'Campaign popup should use Option 2 Split Card');
  assert(themesCss.includes('#qComposeToggle') && themesCss.includes('backdrop-filter: blur(10px)'));
  assert(!indexHtml.includes("divTr.className = 'lx-day-div'"));
  assert(themesCss.includes('.lx-list7.lx-tape tbody tr:not(.lx-day-div) td'));
  assert(themesCss.includes('#modalContent:has(.lx-studio)') && themesCss.includes('.calpop.mtanpop'));
  assert(!novCal.gridHtml.includes('data-dash-nav="calendar"'), 'Dashboard Mini Calendar cells must not navigate away to Calendar tab');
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
