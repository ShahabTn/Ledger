/* ==========================================================================
   Ledger XAU — Dashboard Module (Exact 1-to-1 Port of Approved Blueprint)
   Strictly read-only over existing MT5 campaigns & journal arrays.
   Zero edits to trading, PnL, calendar, or MT5 calculation formulas.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LedgerDashboard = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DASH_LAYOUT_KEY = 'ledger_xau_dash_layout_v1';
  const DASH_DND_KEY = 'ledger_xau_dash_dnd_v1';
  const SETUP_MODE_KEY = 'ledger_xau_setup_mode_v1';

  // $ or R. R = profit divided by 1R of that day (see lxDayR in index.html).
  const DASH_UNIT_KEY = 'ledger_xau_dash_unit_v1';
  function getDashUnit() {
    try { return localStorage.getItem(DASH_UNIT_KEY) === 'R' ? 'R' : '$'; } catch (_) { return '$'; }
  }
  function setDashUnit(u) {
    try { localStorage.setItem(DASH_UNIT_KEY, u === 'R' ? 'R' : '$'); } catch (_) {}
  }
  function fmtR(v, d) {
    if (v == null || !Number.isFinite(v)) return '—';
    const dd = d != null ? d : 1;
    return `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(dd)}R`;
  }
  function unitSwitchHtml() {
    const u = getDashUnit();
    return `<span class="dash-unit-seg" role="group" aria-label="Show in dollars or R">
      <button type="button" data-dash-unit="$" class="${u === '$' ? 'active' : ''}" title="Dollars">$</button>
      <button type="button" data-dash-unit="R" class="${u === 'R' ? 'active' : ''}" title="R = profit divided by your risk of that day">R</button></span>`;
  }
  function tt(key, fb) {
    try { if (typeof t === 'function') { const v = t(key); if (v && v !== key) return v; } } catch (_) {}
    return fb;
  }
  function dayROf(key) {
    try { return typeof lxDayR === 'function' ? lxDayR(key) : null; } catch (_) { return null; }
  }
  function unitCount(vol) {
    let u = 0;
    try { u = typeof lxUnitLot === 'function' ? lxUnitLot() : 0; } catch (_) {}
    if (!(u > 0) || !(Number(vol) > 0)) return '';
    const n = Number(vol) / u;
    const r = Math.round(n * 10) / 10;
    return `${Number.isInteger(r) ? r : r.toFixed(1)}u`;
  }

  function getSetupMode() {
    try { return localStorage.getItem(SETUP_MODE_KEY) === 'single' ? 'single' : 'combo'; } catch (_) { return 'combo'; }
  }

  function setSetupMode(m) {
    try { localStorage.setItem(SETUP_MODE_KEY, m === 'single' ? 'single' : 'combo'); } catch (_) {}
  }

  function isDashDndEnabled() {
    try { return localStorage.getItem(DASH_DND_KEY) === '1'; } catch (e) { return false; }
  }

  function setDashDndEnabled(on) {
    try { localStorage.setItem(DASH_DND_KEY, on ? '1' : '0'); } catch (e) {}
  }
  const DEFAULT_DASH_LAYOUT = {
    rows: ['kpis', 'row2', 'row3', 'row4'],
    kpis: ['net', 'wr', 'pf', 'dd', 'hold'],
    row2: ['inbox', 'live'],
    row3: ['equity', 'minical', 'opps'],
    row4: ['sessions', 'streak', 'setups']
  };

  function normOrder(arr, def) {
    if (!Array.isArray(arr)) return def.slice();
    const out = arr.filter(k => def.includes(k));
    def.forEach(k => { if (!out.includes(k)) out.push(k); });
    return out;
  }

  function getDashLayout() {
    try {
      const raw = JSON.parse(localStorage.getItem(DASH_LAYOUT_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          rows: normOrder(raw.rows, DEFAULT_DASH_LAYOUT.rows),
          kpis: normOrder(raw.kpis, DEFAULT_DASH_LAYOUT.kpis),
          row2: normOrder(Array.isArray(raw.row2) && !raw.row2.includes('live')
            ? raw.row2.reduce((a, k) => { a.push(k); if (k === 'inbox') a.push('live'); return a; }, [])
            : raw.row2, DEFAULT_DASH_LAYOUT.row2),
          row3: normOrder(raw.row3, DEFAULT_DASH_LAYOUT.row3),
          row4: normOrder(raw.row4, DEFAULT_DASH_LAYOUT.row4)
        };
      }
    } catch (e) {}
    return {
      rows: DEFAULT_DASH_LAYOUT.rows.slice(),
      kpis: DEFAULT_DASH_LAYOUT.kpis.slice(),
      row2: DEFAULT_DASH_LAYOUT.row2.slice(),
      row3: DEFAULT_DASH_LAYOUT.row3.slice(),
      row4: DEFAULT_DASH_LAYOUT.row4.slice()
    };
  }

  function saveDashLayout(layout) {
    try { localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify(layout)); } catch (e) {}
  }

  function resetDashLayout() {
    try { localStorage.removeItem(DASH_LAYOUT_KEY); } catch (e) {}
  }

  function isDashLayoutCustom(layout) {
    return Object.keys(DEFAULT_DASH_LAYOUT).some(k =>
      JSON.stringify(layout[k]) !== JSON.stringify(DEFAULT_DASH_LAYOUT[k])
    );
  }

  const THEME_DEFS = [
    { id: 'onyx', name: 'Onyx Champagne', base: 'dark', skin: 'onyx', bg: '#09090A', panel: '#121214', accent: '#D9C59B', tag: 'Modern Dark' },
    { id: 'sapphire', name: 'Deep Sapphire',      base: 'dark',  skin: 'sapphire', bg: '#080E1C', panel: '#0F172A', accent: '#38BDF8', tag: 'Modern Dark' },
    { id: 'nordic',   name: 'Nordic Slate',       base: 'light', skin: 'nordic',   bg: '#F3F5F9', panel: '#FFFFFF', accent: '#2563EB', tag: 'Modern Light' },
    { id: 'ivory',    name: 'Warm Ivory',         base: 'light', skin: 'ivory',    bg: '#F3EFE6', panel: '#FDFBF7', accent: '#B47B2B', tag: 'Modern Light' },
  ];

  const THEME_ORDER = THEME_DEFS.map(t => t.id);

  function resolveThemeMeta(themeId) {
    const found = THEME_DEFS.find(t => t.id === themeId);
    return found || THEME_DEFS.find(t => t.id === 'onyx');
  }

  function localDayKey(dt) {
    const d = dt instanceof Date ? dt : new Date(dt);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseAnyDate(val) {
    if (!val) return null;
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
    if (typeof val === 'number') {
      const ms = val < 1e12 ? val * 1000 : val;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const s = String(val).trim();
    if (!s) return null;
    const norm = /^\d{4}\.\d{2}\.\d{2}/.test(s) ? s.replace(/\./g, '-').replace(' ', 'T') : s;
    const d = new Date(norm);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function getRangeBounds(range, nowInput) {
    const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let start;
    if (range === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    } else if (range === 'week') {
      const wd = now.getDay();
      const diffToMon = (wd + 6) % 7;
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMon, 0, 0, 0, 0);
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    }
    return { start, end };
  }

  function filterItemsByRange(items, range, dateGetter, nowInput) {
    const list = Array.isArray(items) ? items : [];
    const { start, end } = getRangeBounds(range, nowInput);
    return list.filter(item => {
      const d = parseAnyDate(dateGetter(item));
      return d && d >= start && d <= end;
    });
  }

  function classifySessionFromDate(dt) {
    const d = parseAnyDate(dt);
    if (!d) return 'Other';
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(d);
      const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
      if (h >= 8 && h < 12) return 'NY/LDN Overlap';
      if (h >= 2 && h < 8) return 'London';
      if (h >= 12 && h < 17) return 'NY PM';
      return 'Asia';
    } catch (e) {
      return 'Other';
    }
  }

  function formatRangeTitle(range, now, tradingDaysCount) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const fullMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    if (range === 'today') {
      return `Today · ${days[now.getDay()]} ${String(now.getDate()).padStart(2, '0')} ${months[now.getMonth()]} ${now.getFullYear()}`;
    }
    if (range === 'week') {
      const { start } = getRangeBounds('week', now);
      const fri = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 4);
      return `This Week · ${String(start.getDate()).padStart(2, '0')}–${String(fri.getDate()).padStart(2, '0')} ${months[fri.getMonth()]} ${fri.getFullYear()}`;
    }
    return `${fullMonths[now.getMonth()]} ${now.getFullYear()} · ${tradingDaysCount} Trading Days`;
  }

  function computeDashboardSummary(campaigns, tradesList, oppsList, range, nowInput) {
    const now = nowInput instanceof Date ? nowInput : new Date();
    const scopedCamps = filterItemsByRange(
      campaigns,
      range,
      c => c.closeTime || c.openTime,
      now
    ).slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return ta - tb;
    });

    const scopedTrades = filterItemsByRange(
      tradesList,
      range,
      tr => (tr.date ? `${tr.date}T${tr.time || '12:00'}` : tr.createdAt),
      now
    );

    const openOpps = (Array.isArray(oppsList) ? oppsList : []).filter(
      o => (o.kind || 'opportunity') !== 'tip' && (!o.reviewStatus || o.reviewStatus === 'to_review')
    );

    let netPl = 0, grossWin = 0, grossLoss = 0, wins = 0, losses = 0;
    let totalLots = 0, totalGiveback = 0, givebackN = 0;
    let totalHoldMin = 0, holdN = 0;
    let totalR = 0, rCount = 0;
    let equity = 0, peak = 0, trough = 0, maxDd = 0;
    const eqPoints = [0];
    const eqTimes = [];
    const sessMap = {};
    const dayMap = {};

    scopedCamps.forEach(c => {
      const pl = Number(c.realizedPl) || 0;
      netPl += pl;
      if (pl > 0) { wins++; grossWin += pl; }
      else if (pl < 0) { losses++; grossLoss += Math.abs(pl); }
      totalLots += Number(c.volume) || 0;

      if (typeof c.plannedRiskR === 'number' && c.plannedRiskR > 0) {
        totalR += pl / c.plannedRiskR;
        rCount++;
      }

      if (typeof c.giveback === 'number' && Number.isFinite(c.giveback) && c.giveback > 0) {
        totalGiveback += c.giveback;
        givebackN++;
      }

      const tOpen = parseAnyDate(c.openTime);
      const tClose = parseAnyDate(c.closeTime);
      if (tOpen && tClose && tClose >= tOpen) {
        totalHoldMin += (tClose.getTime() - tOpen.getTime()) / 60000;
        holdN++;
      }

      equity += pl;
      eqPoints.push(equity);
      if (tClose || tOpen) eqTimes.push(tClose || tOpen);
      if (equity > peak) peak = equity;
      if (equity < trough) trough = equity;
      const dd = peak - equity;
      if (dd > maxDd) maxDd = dd;

      const sName = classifySessionFromDate(c.openTime || c.closeTime);
      if (!sessMap[sName]) sessMap[sName] = { name: sName, pl: 0, r: 0, hasR: false, count: 0 };
      sessMap[sName].pl += pl;
      if (typeof c.plannedRiskR === 'number' && c.plannedRiskR > 0) {
        sessMap[sName].r += pl / c.plannedRiskR;
        sessMap[sName].hasR = true;
      }
      sessMap[sName].count++;

      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) dayMap[dk] = (dayMap[dk] || 0) + pl;
    });

    const totalCamps = scopedCamps.length;
    const winRate = totalCamps > 0 ? (wins / totalCamps) * 100 : null;
    const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? Infinity : null);
    const avgWin = wins > 0 ? grossWin / wins : null;
    const avgLoss = losses > 0 ? grossLoss / losses : null;
    const avgRR = (avgWin != null && avgLoss != null && avgLoss > 0) ? (avgWin / avgLoss) : null;
    const netPerLot = totalLots > 0 ? netPl / totalLots : null;
    const avgHoldMin = holdN > 0 ? totalHoldMin / holdN : null;
    const avgGiveback = givebackN > 0 ? totalGiveback / givebackN : null;

    // Plan compliance & Setup Efficiency from trades
    let planYes = 0, planTotal = 0;
    const tagStats = {};
    const comboStats = {};
    scopedTrades.forEach(tr => {
      if (tr.followed === 'yes' || tr.followed === 'no' || tr.followed === 'partial') {
        planTotal++;
        if (tr.followed === 'yes') planYes++;
      }
      const tags = Array.isArray(tr.tags) ? tr.tags : (tr.setup ? [tr.setup] : []);
      const snapPl = tr.mt5Snap && tr.mt5Snap.realizedPl != null ? Number(tr.mt5Snap.realizedPl) : null;
      const trPl = snapPl != null ? snapPl : (Number.isFinite(tr.pnl) ? tr.pnl : 0);
      const outcomeWin = snapPl != null ? snapPl > 0 : (tr.outcome === 'target' || trPl > 0);
      tags.forEach(tg => {
        if (!tg) return;
        if (!tagStats[tg]) tagStats[tg] = { tag: tg, count: 0, wins: 0, pl: 0 };
        tagStats[tg].count++;
        if (outcomeWin) tagStats[tg].wins++;
        tagStats[tg].pl += trPl;
      });
      const cleanTags = [...new Set(tags.map(tg => String(tg || '').trim()).filter(Boolean))];
      if (cleanTags.length > 0) {
        const comboKey = cleanTags.slice().sort((a, b) => a.localeCompare(b)).join(' + ');
        if (!comboStats[comboKey]) comboStats[comboKey] = { tag: comboKey, count: 0, wins: 0, pl: 0 };
        comboStats[comboKey].count++;
        if (outcomeWin) comboStats[comboKey].wins++;
        comboStats[comboKey].pl += trPl;
      }
    });

    const planPct = planTotal > 0 ? (planYes / planTotal) * 100 : null;
    const topTags = Object.values(tagStats)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const topCombos = Object.values(comboStats)
      .sort((a, b) => b.count - a.count || Math.abs(b.pl) - Math.abs(a.pl))
      .slice(0, 4);

    // All-time daily P&L for heatmap + current & best green-day streak
    const allDayPl = {};
    (Array.isArray(campaigns) ? campaigns : []).forEach(c => {
      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) allDayPl[dk] = (allDayPl[dk] || 0) + (Number(c.realizedPl) || 0);
    });
    const sortedDays = Object.keys(allDayPl).sort();
    const recentDays = sortedDays.slice(-6).map(dk => ({ day: dk, pl: allDayPl[dk] }));
    let curStreak = 0, bestStreak = 0, run = 0;
    sortedDays.forEach(dk => {
      if (allDayPl[dk] > 0) { run++; if (run > bestStreak) bestStreak = run; }
      else run = 0;
    });
    for (let i = sortedDays.length - 1; i >= 0; i--) {
      if (allDayPl[sortedDays[i]] > 0) curStreak++;
      else break;
    }

    const sessions = ['NY/LDN Overlap', 'London', 'Asia', 'NY PM']
      .map(name => sessMap[name] || { name, pl: 0, r: 0, hasR: false, count: 0 });

    const tradingDaysInScope = Object.keys(dayMap).length;
    const title = formatRangeTitle(range, now, tradingDaysInScope);

    // Build X-axis labels for Equity Curve
    const curveLabels = [];
    if (eqTimes.length >= 2) {
      const fmtLbl = d => range === 'today'
        ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        : `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
      const idxs = [0, Math.floor(eqTimes.length / 3), Math.floor((eqTimes.length * 2) / 3), eqTimes.length - 1];
      idxs.forEach(ix => curveLabels.push(fmtLbl(eqTimes[ix])));
    }

    return {
      range,
      title,
      scopedCamps,
      scopedTrades,
      openOpps,
      totalCamps,
      wins,
      losses,
      netPl,
      totalR: rCount > 0 ? totalR : null,
      netPerLot,
      totalLots,
      winRate,
      profitFactor,
      avgWin,
      avgLoss,
      avgRR,
      peak,
      trough,
      maxDd,
      avgHoldMin,
      avgGiveback,
      totalGiveback,
      eqPoints,
      curveLabels,
      sessions,
      dayMap,
      allDayPl,
      recentDays,
      curStreak,
      bestStreak,
      planPct,
      planYes,
      planTotal,
      topTags,
      topCombos,
    };
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtMoney(n, decimals) {
    if (n == null || !Number.isFinite(n)) return '—';
    const d = decimals != null ? decimals : (Math.abs(n) >= 1000 ? 0 : 2);
    const sign = n > 0 ? '+' : n < 0 ? '-' : '';
    return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  }

  function fmtHold(min) {
    if (min == null || !Number.isFinite(min)) return '—';
    if (min < 1) return `${Math.round(min * 60)}s`;
    const m = Math.floor(min);
    const s = Math.round((min - m) * 60);
    if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
    return `${m}m ${s}s`;
  }

  function fmtShortTime(val) {
    const d = parseAnyDate(val);
    if (!d) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function buildSparklineSvg(points) {
    const vals = points && points.length > 1 ? points : [0, 0];
    const w = 54, h = 22;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = Math.max(1, max - min);
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * (w - 4) + 2;
      const y = h - ((v - min) / span) * (h - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const lastY = h - ((vals[vals.length - 1] - min) / span) * (h - 6) - 3;
    const col = vals[vals.length - 1] >= 0 ? 'var(--win)' : 'var(--loss)';
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="flex-shrink:0;" aria-hidden="true">
      <polyline fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>
      <circle cx="${w - 2}" cy="${lastY.toFixed(1)}" r="2.6" fill="var(--gold)"/>
    </svg>`;
  }

  function buildWinDonutSvg(pct) {
    const r = 13, c = 2 * Math.PI * r;
    const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const fill = (v / 100) * c;
    return `<svg width="34" height="34" viewBox="0 0 34 34" style="flex-shrink:0;transform:rotate(-90deg);" aria-hidden="true">
      <circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--line)" stroke-width="4.2"/>
      <circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--win)" stroke-width="4.2" stroke-dasharray="${fill.toFixed(1)} ${(c - fill).toFixed(1)}" stroke-linecap="round"/>
    </svg>`;
  }

  function buildComplianceGaugeSvg(pct) {
    const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const r = 34, c = Math.PI * r;
    const fill = (v / 100) * c;
    const angle = -180 + (v / 100) * 180;
    const rad = (angle * Math.PI) / 180;
    const nx = 44 + Math.cos(rad) * 24;
    const ny = 46 + Math.sin(rad) * 24;
    return `<svg width="88" height="54" viewBox="0 0 88 54" style="flex-shrink:0;" aria-hidden="true">
      <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" stroke="var(--line)" stroke-width="7" stroke-linecap="round"/>
      <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" stroke="var(--win)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${fill.toFixed(1)} ${c.toFixed(1)}"/>
      <line x1="44" y1="46" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/>
      <circle cx="44" cy="46" r="3" fill="var(--ink)"/>
    </svg>`;
  }

  function buildSetupDonutSvg(topTags) {
    const cols = ['var(--lx-s1, var(--gold))', 'var(--lx-s2, var(--win))', 'var(--lx-s3, #38BDF8)', 'var(--lx-s4, #A78BFA)'];
    const total = topTags.reduce((a, t) => a + t.count, 0) || 1;
    const r = 34, c = 2 * Math.PI * r;
    let offset = 0;
    const segs = topTags.map((tg, idx) => {
      const len = (tg.count / total) * c;
      const el = `<circle cx="48" cy="48" r="${r}" fill="none" stroke="${cols[idx % cols.length]}" stroke-width="14" stroke-dasharray="${Math.max(1, len - 2).toFixed(1)} ${(c - len + 2).toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}"/>`;
      offset += len;
      return el;
    }).join('');
    return `<div class="dash-donut"><svg width="150" height="150" viewBox="0 0 96 96" style="transform:rotate(-90deg);" aria-hidden="true">${segs}</svg><div class="dash-donut-c"><b>${topTags.length}</b><span>${escHtml(tt('dashSetupsLbl', 'setups'))}</span></div></div>`;
  }

  function buildEquitySeries(scopedCamps, range) {
    const camps = Array.isArray(scopedCamps) ? scopedCamps : [];
    const out = [{
      id: 'Start', t: '', sess: 'Start', lots: 0,
      real: 0, hi: 0, lo: 0, delta: 0, peakGain: 0, left: 0, camp: null,
    }];
    let running = 0;
    camps.forEach(c => {
      const prev = running;
      const delta = Number(c.realizedPl) || 0;
      running = prev + delta;
      const pathPl = c.path && Array.isArray(c.path.pl) && c.path.pl.length ? c.path.pl : null;
      const peakGain = pathPl
        ? Math.max(0, ...pathPl)
        : (typeof c.mfeUsd === 'number' && Number.isFinite(c.mfeUsd) ? Math.max(0, c.mfeUsd) : Math.max(0, delta));
      const worstDrop = pathPl
        ? Math.min(0, ...pathPl)
        : (typeof c.maeUsd === 'number' && Number.isFinite(c.maeUsd) ? Math.min(0, c.maeUsd) : Math.min(0, delta));
      const hi = prev + Math.max(delta, peakGain);
      const lo = prev + Math.min(delta, worstDrop);
      const left = typeof c.giveback === 'number' && c.giveback > 0
        ? c.giveback
        : Math.max(0, peakGain - Math.max(0, delta));
      const dt = parseAnyDate(c.closeTime || c.openTime);
      const tLbl = dt
        ? (range === 'today'
          ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
          : `${dt.toLocaleString('en-US', { month: 'short' })} ${dt.getDate()}`)
        : '';
      out.push({
        id: c.id || '—',
        t: tLbl,
        sess: classifySessionFromDate(c.openTime || c.closeTime),
        lots: Number(c.volume) || 0,
        real: running,
        hi,
        lo,
        delta,
        peakGain,
        left,
        camp: c,
      });
    });
    return out;
  }

  // P&L against the plan: one line for what you made, one dashed line for what the calculator
  // (the compound simulator) planned. Today: your running P&L against the day's target.
  // Week and month: day by day, running total against the planned running total.
  function buildPlanVsActual(camps, range, now, chain, dailyTarget) {
    const W = 600, H = 240, pL = 56, pR = 100, pT = 16, pB = 30;
    const cw = W - pL - pR, chh = H - pT - pB;
    const fm = v => (v >= 0 ? '+$' : '\u2212$') + Math.abs(Math.round(v)).toLocaleString('en-US');
    const events = (Array.isArray(camps) ? camps : [])
      .map(c => ({ d: parseAnyDate(c.closeTime || c.openTime), pl: Number(c.realizedPl) || 0 }))
      .filter(e => e.d && Number.isFinite(e.d.getTime())).sort((a, b) => a.d - b.d);
    let act = [], plan = null, labels = [], actualEnd = 0, planNow = null, hasPlan = false;
    let xOf;
    if (range === 'today') {
      const nowMs = now.getTime();
      const t0 = events.length ? Math.min(events[0].d.getTime() - 10 * 60000, nowMs - 3600000) : nowMs - 3600000;
      const t1 = Math.max(nowMs, events.length ? events[events.length - 1].d.getTime() : nowMs);
      xOf = tm => pL + (tm - t0) / ((t1 - t0) || 1) * cw;
      let cum = 0;
      act.push([t0, 0]);
      events.forEach(e => { cum += e.pl; act.push([e.d.getTime(), cum]); });
      act.push([t1, cum]);
      actualEnd = cum;
      if (dailyTarget > 0) { plan = [[t0, dailyTarget], [t1, dailyTarget]]; planNow = dailyTarget; hasPlan = true; }
      const hh = tm => { const d = new Date(tm); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
      labels = [[t0, hh(t0), 'start'], [(t0 + t1) / 2, hh((t0 + t1) / 2), 'middle'], [t1, hh(t1), 'end']];
    } else {
      const { start } = getRangeBounds(range, now);
      const last = range === 'week' ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)
        : new Date(start.getFullYear(), start.getMonth() + 1, 0);
      const days = [];
      for (let d = new Date(start); d <= last; d.setDate(d.getDate() + 1)) {
        if (d.getDay() !== 0 && d.getDay() !== 6) days.push(new Date(d));
      }
      if (days.length < 2) return '';
      const byDay = {};
      events.forEach(e => { const k = localDayKey(e.d); byDay[k] = (byDay[k] || 0) + e.pl; });
      const todayKey = localDayKey(now);
      xOf = i => pL + i / (days.length - 1) * cw;
      let cum = 0, pc = 0;
      plan = [];
      days.forEach((d, i) => {
        const k = localDayKey(d);
        cum += byDay[k] || 0;
        const ch = chain && chain[k];
        if (ch && Number(ch.targetVal) > 0) { pc += Number(ch.targetVal); hasPlan = true; }
        plan.push([i, pc]);
        if (k <= todayKey) { act.push([i, cum]); actualEnd = cum; planNow = pc; }
      });
      if (!hasPlan) plan = null;
      if (!act.length) act.push([0, 0]);
      const mo = d => d.toLocaleString('en-US', { month: 'short' }) + ' ' + d.getDate();
      const mid = Math.floor((days.length - 1) / 2);
      labels = [[0, mo(days[0]), 'start'], [mid, mo(days[mid]), 'middle'], [days.length - 1, mo(days[days.length - 1]), 'end']];
    }
    if (!events.length && !plan) return '';
    const ys = [0].concat(act.map(p => p[1]), plan ? plan.map(p => p[1]) : []);
    let lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    if (hi - lo < 1) hi = lo + 1;
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const yOf = v => pT + (hi - v) / (hi - lo) * chh;
    const px = p => (range === 'today' ? xOf(p[0]) : xOf(p[0]));
    const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + px(p).toFixed(1) + ' ' + yOf(p[1]).toFixed(1)).join(' ');
    const up = actualEnd >= 0, col = up ? 'var(--win)' : 'var(--loss)';
    const lastA = act[act.length - 1];
    const ax = px(lastA), ay = yOf(lastA[1]);
    const area = act.length > 1 ? path(act) + ' L' + ax.toFixed(1) + ' ' + yOf(0).toFixed(1) + ' L' + px(act[0]).toFixed(1) + ' ' + yOf(0).toFixed(1) + ' Z' : '';
    const gid = 'dashPvaG';
    let tagA = ay - 11, tagP = plan ? yOf(plan[plan.length - 1][1]) - 11 : 0;
    if (plan && Math.abs(tagA - tagP) < 26) { if (tagP <= tagA) tagP = tagA - 26; else tagP = tagA + 26; }
    const tag = (y, txt, bg, fg) => `<rect x="${W - pR + 6}" y="${y.toFixed(1)}" width="${pR - 8}" height="22" rx="5" fill="${bg}"/>`
      + `<text x="${W - pR + 6 + (pR - 8) / 2}" y="${(y + 16).toFixed(1)}" font-size="13" font-weight="700" text-anchor="middle" fill="${fg}">${escHtml(txt)}</text>`;
    const planEndV = plan ? plan[plan.length - 1][1] : 0;
    const gap = hasPlan && planNow != null ? actualEnd - planNow : null;
    const yl = (v, txt, c) => `<text x="${pL - 8}" y="${(yOf(v) + 5).toFixed(1)}" text-anchor="end" fill="${c}" font-size="13">${txt}</text>`;
    const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="P&amp;L against plan" style="display:block">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <line x1="${pL}" x2="${W - pR}" y1="${yOf(0).toFixed(1)}" y2="${yOf(0).toFixed(1)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4"/>
      ${yl(0, '$0', 'var(--ink-soft)')}
      ${plan ? yl(planEndV, '+$' + Math.round(planEndV).toLocaleString('en-US'), 'var(--lx-amber, var(--gold))') : ''}
      ${plan ? `<path d="${path(plan)}" fill="none" stroke="var(--lx-amber, var(--gold))" stroke-width="2" stroke-dasharray="6 4"/>` : ''}
      ${area ? `<path d="${area}" fill="url(#${gid})"/>` : ''}
      ${act.length > 1 ? `<path d="${path(act)}" fill="none" stroke="${col}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
      <circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="4.5" fill="${col}"/>
      ${tag(tagA, fm(actualEnd), col, 'var(--lx-accent-fg, #0b0d11)')}
      ${plan ? tag(tagP, 'Plan ' + fm(planEndV), 'var(--lx-amber, var(--gold))', 'var(--lx-accent-fg, #0b0d11)') : ''}
      ${labels.map(l => `<text x="${xOf(l[0]).toFixed(1)}" y="${H - 8}" text-anchor="${l[2]}" fill="var(--ink-soft)" font-size="13">${escHtml(l[1])}</text>`).join('')}
    </svg>`;
    return { svg, gap, hasPlan, actualEnd, planNow };
  }
  function buildDisciplineHeatmapHtml(tradesArr, allDayPl, now) {
    const WEEKS = 13;
    const todayD = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = (todayD.getDay() + 6) % 7;                    // Monday = 0
    const monday = new Date(todayD); monday.setDate(todayD.getDate() - dow - (WEEKS - 1) * 7);
    const byDay = {};
    (Array.isArray(tradesArr) ? tradesArr : []).forEach(tr => {
      const k = tr && tr.date ? String(tr.date).slice(0, 10) : '';
      if (!k) return;
      const o = byDay[k] || (byDay[k] = { n: 0, yes: 0, part: 0, no: 0 });
      o.n++;
      if (tr.followed === 'yes') o.yes++; else if (tr.followed === 'partial') o.part++; else if (tr.followed === 'no') o.no++;
    });
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    let cells = '';
    for (let d = 0; d < 5; d++) {
      for (let w = 0; w < WEEKS; w++) {
        const dt = new Date(monday); dt.setDate(monday.getDate() + w * 7 + d);
        const key = localDayKey(dt);
        const future = dt > todayD;
        const o = byDay[key];
        const pl = allDayPl && typeof allDayPl[key] === 'number' ? allDayPl[key] : null;
        let cls = 'n', tip = `${key}: no trades`;
        if (!future && o) {
          const rev = o.yes + o.part + o.no;
          if (!rev) { cls = 'u'; tip = `${key}: ${o.n} trade${o.n > 1 ? 's' : ''}, not reviewed`; }
          else {
            cls = (o.yes === o.n) ? 'g' : (o.yes / rev >= 0.5 ? 'y' : 'r');
            tip = `${key}: ${o.n} trade${o.n > 1 ? 's' : ''} · ${o.yes} followed${o.part ? `, ${o.part} partly` : ''}${o.no ? `, ${o.no} broke the plan` : ''}`;
          }
        } else if (!future && pl !== null) { cls = 'u'; tip = `${key}: MT5 trades, not journaled`; }
        if (pl !== null && !future) tip += ` · ${fmtMoney(pl, 0)}`;
        cells += `<i class="dh-${future ? 'f' : cls}" title="${escHtml(tip)}"></i>`;
      }
    }
    return `<div class="dash-disc">
      <div class="dash-disc-hd"><span>${escHtml(tt('dashLast13', 'LAST 13 WEEKS'))}</span><span><i class="dh-g"></i> ${escHtml(tt('dashFollowed', 'followed'))} <i class="dh-y"></i> ${escHtml(tt('dashMostly', 'mostly'))} <i class="dh-r"></i> ${escHtml(tt('dashBroke', 'broke'))}</span></div>
      <div class="dash-disc-grid" style="grid-template-columns:repeat(${WEEKS},1fr)">${cells}</div>
    </div>`;
  }

  function buildMiniCalendarHtml(allDayPl, viewDate, now, chain, resolveDayFn) {
    const refNow = now || viewDate || new Date();
    const vd = viewDate || refNow;
    const y = vd.getFullYear(), m = vd.getMonth();
    const todayKey = localDayKey(refNow);
    const first = new Date(y, m, 1);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const monthLbl = first.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    const cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(w => `<div class="dash-cal-wd">${w}</div>`);
    let greenDays = 0, redDays = 0, targetHits = 0;

    const firstWeekday = first.getDay();
    if (firstWeekday >= 1 && firstWeekday <= 5) {
      for (let p = 1; p < firstWeekday; p++) cells.push('<div class="dash-cal-cell blank"></div>');
    }

    const chMap = chain && typeof chain === 'object' ? chain : {};

    for (let d = 1; d <= daysInMonth; d++) {
      const cur = new Date(y, m, d);
      const wd = cur.getDay();
      if (wd === 0 || wd === 6) continue;
      const key = localDayKey(cur);
      const ch = chMap[key] || null;
      let pl = null;
      if (typeof resolveDayFn === 'function') {
        const rd = resolveDayFn(key);
        if (rd && typeof rd.pnl === 'number' && Number.isFinite(rd.pnl)) pl = rd.pnl;
      }
      if (pl === null && ch && typeof ch.actual === 'number' && Number.isFinite(ch.actual)) {
        pl = ch.actual;
      }
      if (pl === null && allDayPl && typeof allDayPl[key] === 'number' && Number.isFinite(allDayPl[key])) {
        pl = allDayPl[key];
      }
      const targetVal = (ch && typeof ch.targetVal === 'number' && ch.targetVal > 0) ? ch.targetVal : null;
      const targetHit = targetVal !== null && pl !== null && pl >= targetVal;
      if (targetHit) targetHits++;

      let cls = key === todayKey ? 'today' : '';
      let txt = '—';
      const rMode = getDashUnit() === 'R';
      const dayR = rMode ? dayROf(key) : null;
      if (typeof pl === 'number') {
        if (pl >= 250) { cls += ' win-hi'; greenDays++; txt = `+$${Math.round(pl)}`; }
        else if (pl > 0) { cls += ' win'; greenDays++; txt = `+$${Math.round(pl)}`; }
        else if (pl < 0) { cls += ' loss'; redDays++; txt = `-$${Math.abs(Math.round(pl))}`; }
        else txt = '$0';
        if (rMode) txt = (dayR > 0) ? (pl === 0 ? '0R' : fmtR(pl / dayR, 1)) : txt;
      }
      if (targetHit) cls += ' target-hit';
      const tip = targetVal !== null
        ? `${key}: ${txt} · Target $${Math.round(targetVal)}${targetHit ? ' (Reached ✓)' : ''}`
        : `${key}: ${txt}`;
      const badge = targetHit ? `<span class="dash-cal-hit" aria-label="Target reached">✓</span>` : '';
      let valHtml = '—';
      let barHtml = '';
      if (typeof pl === 'number') {
        const plSign = pl > 0 ? '+' : pl < 0 ? '-' : '';
        const plNum = Math.abs(Math.round(pl));
        valHtml = (rMode && dayR > 0)
          ? (targetVal !== null ? `${txt}<span class="dtgt">/${(targetVal / dayR).toFixed(1)}</span>` : txt)
          : (targetVal !== null
            ? `${plSign}${plNum}<span class="dtgt">/${Math.round(targetVal)}</span>`
            : txt);
        const pct = (pl >= 0 && targetVal) ? Math.min(100, Math.round((pl / targetVal) * 100)) : 100;
        const barCol = targetHit ? 'var(--gold)' : (pl >= 0 ? 'var(--win)' : 'var(--loss)');
        barHtml = `<span class="dash-cal-bar"><i style="width:${pct}%;background:${barCol};"></i></span>`;
      }
      cells.push(`<div class="dash-cal-cell ${cls.trim()}" title="${escHtml(tip)}"><span class="dash-cal-top"><span class="dnum">${String(d).padStart(2, '0')}</span>${badge}</span><span class="dval">${valHtml}</span>${barHtml}</div>`);
    }

    return {
      monthLbl,
      greenDays,
      redDays,
      targetHits,
      gridHtml: `<div class="dash-cal-grid">${cells.join('')}</div>`,
    };
  }

  let currentRange = 'month';
  let calViewYear = null;
  let calViewMonth = null;

  /* ---------------------------------------------------------------------
     Attach an MT5 campaign to a trade that was logged earlier.
     The journal side already has a picker that goes trade -> campaign; this
     is the same join made from the inbox, campaign -> trade. The writing
     itself is mt5LinkCampaignToTrade() in index.html, so both directions
     produce exactly the same mt5Link.
     Defaults chosen here: trades from the campaign's own day are offered
     first and widen to three days when that finds nothing; every direction
     is listed rather than filtered, because a trade logged the wrong way
     round should still be reachable; a pick that disagrees on direction or
     sits more than 12 hours away asks before it links.
     --------------------------------------------------------------------- */
  function dashTradeMs(tr) {
    if (!tr || !tr.date) return NaN;
    const ms = Date.parse(String(tr.date) + 'T' + String(tr.time || '00:00'));
    return isFinite(ms) ? ms : NaN;
  }
  function dashIsLong(v) {
    const d = String(v || '').toUpperCase();
    return d.startsWith('B') || d === 'LONG';
  }
  function dashGap(ms) {
    const m = Math.round(Math.abs(ms) / 60000);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60);
    return h < 24 ? h + 'h ' + (m % 60) + 'm' : Math.round(h / 24) + 'd';
  }
  function dashCloseLinkPicker() {
    document.getElementById('dashLinkPicker')?.remove();
    document.removeEventListener('keydown', dashLinkPickerKey, true);
  }
  function dashLinkPickerKey(e) { if (e.key === 'Escape') { e.stopPropagation(); dashCloseLinkPicker(); } }

  function dashOpenLinkPicker(camp, containerId) {
    dashCloseLinkPicker();
    const all = (typeof trades !== 'undefined' && Array.isArray(trades)) ? trades : [];
    const campMs = Date.parse(camp.openTime || camp.closeTime || '') || 0;
    const free = all
      .filter(tr => tr && !tr.mt5Link && tr.date)
      .map(tr => ({ tr, ms: dashTradeMs(tr) }))
      .filter(x => isFinite(x.ms))
      .sort((a, b) => Math.abs(a.ms - campMs) - Math.abs(b.ms - campMs));

    const DAY = 86400000;
    let list = free.filter(x => Math.abs(x.ms - campMs) <= DAY / 2);
    let note = 'Trades from this day with no MT5 position yet — nearest in time first.';
    if (!list.length) {
      list = free.filter(x => Math.abs(x.ms - campMs) <= 3 * DAY);
      note = 'Nothing on this day, so the three days around it are shown.';
    }
    let showingAll = false;
    if (!list.length) { list = free; showingAll = true; note = 'No trade is close in time, so every unlinked trade is listed.'; }

    const el = document.createElement('div');
    el.id = 'dashLinkPicker';
    const render = () => {
      const rows = (showingAll ? free : list).slice(0, 40);
      el.innerHTML = `
        <div class="dash-lp-back"></div>
        <div class="dash-lp-card" role="dialog" aria-label="Attach position to a trade">
          <div class="dash-lp-head">Attach ${escHtml(camp.id)} to a trade you already logged</div>
          <div class="dash-lp-note">${escHtml(note)}</div>
          ${rows.length ? `<div class="dash-lp-list">${rows.map((x, i) => {
            const tr = x.tr;
            const mismatch = dashIsLong(tr.direction) !== dashIsLong(camp.direction);
            const pics = (tr.shots || []).filter(sh => sh && (sh.dataUrl || sh.rel || sh.path)).length;
            const when = (x.ms < campMs ? 'before' : 'after');
            return `<button type="button" class="dash-lp-row" data-lp="${i}">
              <span class="dash-lp-when"><b>${escHtml(String(tr.date))}</b> ${escHtml(String(tr.time || ''))}</span>
              <span class="dash-dir-tag ${dashIsLong(tr.direction) ? 'long' : 'short'}">${dashIsLong(tr.direction) ? 'LONG' : 'SHORT'}${mismatch ? ' !' : ''}</span>
              <span class="dash-lp-tags">${escHtml((tr.tags || []).slice(0, 3).join(' · ')) || '—'}</span>
              <span class="dash-lp-pics">${pics ? pics + ' pics' : 'no pics'}</span>
              <span class="dash-lp-gap">${dashGap(x.ms - campMs)} ${when}</span>
            </button>`;
          }).join('')}</div>` : `<div class="dash-lp-empty">Every trade already has an MT5 position attached.</div>`}
          <div class="dash-lp-foot">
            <span>${showingAll ? 'Showing every unlinked trade.' : 'Only trades without a link are listed.'}</span>
            <span>
              ${(!showingAll && free.length > list.length) ? '<button type="button" class="dash-act-btn" id="dashLpAll">Show all</button>' : ''}
              <button type="button" class="dash-act-btn" id="dashLpCancel">Cancel</button>
            </span>
          </div>
        </div>`;
      el.querySelector('.dash-lp-back').addEventListener('click', dashCloseLinkPicker);
      el.querySelector('#dashLpCancel').addEventListener('click', dashCloseLinkPicker);
      el.querySelector('#dashLpAll')?.addEventListener('click', () => { showingAll = true; note = 'Every unlinked trade, nearest in time first.'; render(); });
      el.querySelectorAll('[data-lp]').forEach(btn => {
        btn.addEventListener('click', () => {
          const x = rows[Number(btn.getAttribute('data-lp'))];
          if (!x) return;
          const mismatch = dashIsLong(x.tr.direction) !== dashIsLong(camp.direction);
          const far = Math.abs(x.ms - campMs) > 12 * 3600000;
          if ((mismatch || far) && !window.confirm(
                'This trade is ' + (mismatch ? 'the opposite direction' : '') +
                (mismatch && far ? ' and ' : '') + (far ? dashGap(x.ms - campMs) + ' away in time' : '') +
                '.\n\nAttach ' + camp.id + ' to it anyway?')) return;
          if (typeof mt5LinkCampaignToTrade === 'function' && mt5LinkCampaignToTrade(x.tr.id, camp)) {
            dashCloseLinkPicker();
            if (typeof showToast === 'function') showToast(camp.id + ' attached to the trade of ' + x.tr.date);
            renderDashboard(containerId || 'dashboardRoot');
            if (typeof mtAnRenderCampaignsTable === 'function') { try { mtAnRenderCampaignsTable(); } catch (e) {} }
          }
        });
      });
    };
    render();
    document.body.appendChild(el);
    document.addEventListener('keydown', dashLinkPickerKey, true);
  }

  // Next trade: type or confirm balance, risk % and stop, and get the risk in dollars and the lot.
  // Balance and risk come from the same place as the TODAY line (MT5 balance, Settings risk %).
  const NT_KEY = 'lx.nexttrade.v1';
  function ntSaved() { try { return JSON.parse(localStorage.getItem(NT_KEY) || '{}') || {}; } catch (_) { return {}; } }
  function ntCalc(bal, riskP, stop, rr) {
    const risk = bal > 0 && riskP > 0 ? bal * riskP / 100 : 0;
    const lot = risk > 0 && stop > 0 ? Math.floor(risk / (stop * 100) * 100) / 100 : 0;
    const realRisk = lot > 0 ? lot * stop * 100 : risk;   // what the rounded lot really risks
    return { risk, lot, realRisk, tpMove: stop * rr, tpWin: realRisk * rr };
  }
  function buildNextTradeHtml() {
    let t = null;
    try { t = typeof lxToday === 'function' ? lxToday() : null; } catch (_) { t = null; }
    const sv = ntSaved();
    const bal = Number(sv.bal) > 0 ? Number(sv.bal) : (t ? t.bal : 0);
    const riskP = Number(sv.risk) > 0 ? Number(sv.risk) : (t ? t.riskP : 1);
    const stop = Number(sv.stop) > 0 ? Number(sv.stop) : (t && t.stop > 0 ? t.stop : 5);
    const c = ntCalc(bal, riskP, stop, 2);
    const usd = v => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const auto = !(Number(sv.bal) > 0);
    return `<div class="dash-nt" id="dashNT" data-auto-bal="${t ? t.bal : 0}" data-auto-risk="${t ? t.riskP : 1}" data-auto-stop="${t && t.stop > 0 ? t.stop : 5}">
      <b class="dash-nt-lbl">${escHtml(tt('dashNextTrade', 'NEXT TRADE'))}</b>
      <label title="${auto ? 'From your MT5 balance' : 'Typed by you'}">Balance $<input id="ntBal" type="number" min="0" step="any" value="${bal ? bal.toFixed(2) : ''}"></label>
      <label>Risk <input id="ntRisk" type="number" min="0" step="any" value="${riskP}">%</label>
      <label>Stop $<input id="ntStop" type="number" min="0" step="any" value="${stop}"></label>
      <span class="dash-nt-arrow">→</span>
      <span class="dash-nt-out">Risk <b id="ntRiskOut">${usd(c.realRisk)}</b></span>
      <span class="dash-nt-out">Lot <b id="ntLotOut" class="dash-amber">${c.lot > 0 ? c.lot.toFixed(2) : '—'}</b></span>
      <span class="dash-nt-out dash-nt-day" title="Today's target and stop-out from your calculator">Day <b class="dash-win">${t ? '+$' + Math.round(t.target) : '—'}</b> / <b class="dash-loss">${t ? '\u2212$' + Math.round(t.cap) : '—'}</b></span>
      <span class="dash-nt-out">TP 2R <b id="ntTpOut">${c.tpMove > 0 ? '+$' + c.tpMove.toFixed(2) : '—'}</b> <i id="ntWinOut">(${c.tpWin > 0 ? '+' + usd(c.tpWin) : '—'})</i></span>
      <button type="button" class="dash-nt-reset" id="ntReset" title="Back to your own balance and settings">↺</button>
    </div>`;
  }
  function wireNextTrade(host) {
    const box = host.querySelector('#dashNT'); if (!box) return;
    const g = id => box.querySelector('#' + id);
    const usd = v => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const upd = () => {
      const bal = Number(g('ntBal').value) || 0, riskP = Number(g('ntRisk').value) || 0, stop = Number(g('ntStop').value) || 0;
      const c = ntCalc(bal, riskP, stop, 2);
      g('ntRiskOut').textContent = usd(c.realRisk);
      g('ntLotOut').textContent = c.lot > 0 ? c.lot.toFixed(2) : '—';
      g('ntTpOut').textContent = c.tpMove > 0 ? '+$' + c.tpMove.toFixed(2) : '—';
      g('ntWinOut').textContent = '(' + (c.tpWin > 0 ? '+' + usd(c.tpWin) : '—') + ')';
      try { localStorage.setItem(NT_KEY, JSON.stringify({ bal, risk: riskP, stop })); } catch (_) {}
    };
    ['ntBal', 'ntRisk', 'ntStop'].forEach(id => g(id).addEventListener('input', upd));
    g('ntReset').addEventListener('click', () => {
      try { localStorage.removeItem(NT_KEY); } catch (_) {}
      const d = box.dataset;
      g('ntBal').value = Number(d.autoBal) ? Number(d.autoBal).toFixed(2) : ''; g('ntRisk').value = d.autoRisk; g('ntStop').value = d.autoStop;
      upd(); try { localStorage.removeItem(NT_KEY); } catch (_) {}
    });
  }

  /* ===== Side bar panel: Today, Loss brake, Last 5 (only with the left sidebar) ===== */
  const SIDE_MAX_LOSSES = 3;
  const SIDE_TXT = {
    en: { today: 'Today', brake: 'Loss brake', last: 'Last 5', of: '{n} of {m}', stop: 'Stop for today', tgt: '{p}% of {v} target', cap: '{p}% of {v} max loss', none: 'No trades yet' },
    de: { today: 'Heute', brake: 'Verlustbremse', last: 'Letzte 5', of: '{n} von {m}', stop: 'Schluss für heute', tgt: '{p}% vom Ziel {v}', cap: '{p}% vom Max-Verlust {v}', none: 'Noch keine Trades' },
    fa: { today: 'امروز', brake: 'ترمز ضرر', last: '۵ معامله آخر', of: '{n} از {m}', stop: 'امروز کافی است', tgt: '{p}% از هدف {v}', cap: '{p}% از حد ضرر {v}', none: 'هنوز معامله‌ای نیست' }
  };

  function buildSidePanelData(camps, now) {
    const today = localDayKey(now);
    const closed = (camps || []).filter(c => c.closeTime && parseAnyDate(c.closeTime))
      .sort((a, b) => parseAnyDate(b.closeTime) - parseAnyDate(a.closeTime));
    const todays = closed.filter(c => localDayKey(c.closeTime) === today);
    return {
      pl: todays.reduce((a, c) => a + (Number(c.realizedPl) || 0), 0),
      count: todays.length,
      losses: todays.filter(c => Number(c.realizedPl) < 0).length,
      last: closed.slice(0, 5).map(c => ({ pl: Number(c.realizedPl) || 0, at: parseAnyDate(c.closeTime) }))
    };
  }

  function buildSidePanelHtml(d, plan, lang) {
    const L = SIDE_TXT[lang] || SIDE_TXT.en;
    const fill = (t, o) => t.replace(/\{(\w)\}/g, (_, k) => o[k]);
    const tone = v => v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
    const limit = d.pl < 0 ? plan && plan.cap : plan && plan.target;
    const pct = limit > 0 ? Math.round(Math.abs(d.pl) / limit * 100) : null;
    const w = pct == null ? 0 : Math.min(100, pct);
    const note = pct == null ? (d.count ? '' : L.none)
      : fill(d.pl < 0 ? L.cap : L.tgt, { p: pct, v: '$' + Math.round(limit).toLocaleString('en-US') });
    const n = Math.min(d.losses, SIDE_MAX_LOSSES);
    const dots = Array.from({ length: SIDE_MAX_LOSSES }, (_, i) => `<i class="sw-dot${i < n ? ' down' : ''}"></i>`).join('');
    const rows = d.last.map(x => {
      const when = `${String(x.at.getDate()).padStart(2, '0')}.${String(x.at.getMonth() + 1).padStart(2, '0')} ${String(x.at.getHours()).padStart(2, '0')}:${String(x.at.getMinutes()).padStart(2, '0')}`;
      return `<li title="${when} · ${fmtMoney(x.pl)}"><i class="sw-dot ${tone(x.pl)}"></i><span>${when}</span><b class="${tone(x.pl)}">${fmtMoney(x.pl)}</b></li>`;
    }).join('');
    return `<section class="sw-today ${tone(d.pl)}">
        <h4>${L.today}</h4>
        <div class="sw-ring" style="--p:${w}"></div>
        <div class="sw-big">${d.pl ? fmtMoney(d.pl) : '$0'}</div>
        <div class="sw-short">${d.pl > 0 ? '+' : d.pl < 0 ? '−' : ''}${Math.abs(Math.round(d.pl)).toLocaleString('en-US')}</div>
        <div class="sw-bar"><span style="width:${w}%"></span></div>
        <div class="sw-note">${note}</div>
      </section>
      <section class="sw-brake${d.losses >= SIDE_MAX_LOSSES ? ' hit' : ''}" title="${L.brake}: ${fill(L.of, { n: d.losses, m: SIDE_MAX_LOSSES })}">
        <h4>${L.brake}</h4>
        <div class="sw-dots">${dots}</div>
        <div class="sw-note">${d.losses >= SIDE_MAX_LOSSES ? L.stop : fill(L.of, { n: d.losses, m: SIDE_MAX_LOSSES })}</div>
      </section>
      <section class="sw-last">
        <h4>${L.last}</h4>
        ${rows ? `<ul>${rows}</ul>` : `<div class="sw-note">${L.none}</div>`}
      </section>`;
  }

  function renderSidePanel() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('sideWidgets');
    if (!box || document.documentElement.getAttribute('data-nav') !== 'side') return;
    let camps = [], plan = null;
    try { if (typeof mtAnVisibleCampaigns === 'function') camps = mtAnVisibleCampaigns() || []; } catch (e) {}
    try { if (typeof lxToday === 'function') plan = lxToday(); } catch (e) {}
    const html = buildSidePanelHtml(buildSidePanelData(camps, new Date()), plan, document.documentElement.lang);
    if (box._html !== html) { box._html = html; box.innerHTML = html; }
  }

  if (typeof document !== 'undefined') {
    setTimeout(renderSidePanel, 0);
    setInterval(renderSidePanel, 3000);
    new MutationObserver(renderSidePanel).observe(document.documentElement, { attributes: true, attributeFilter: ['data-nav', 'lang'] });
  }

  /* ===== Header box "Open": the running P&L of the positions open in MT5, next to Today.
     Read only: it never connects or starts MT5 itself. */
  const OPEN_WORD = { en: 'OPEN', de: 'OFFEN', fa: 'باز' };
  let openPts = [], openKey = '', openBusy = false, openWait = 0;

  function buildOpenPill(positions, pts, r1, lang) {
    const word = OPEN_WORD[lang] || OPEN_WORD.en;
    if (!positions.length) return { cls: 'empty', html: `<div class="islpill"><i></i><span class="dim">${word} —</span></div>` };
    const n = openTotal(positions), up = n >= 0;
    const min = Math.min(...pts), span = Math.max(...pts) - min;
    const line = pts.map((v, i) => `${(2 + i / Math.max(1, pts.length - 1) * 42).toFixed(1)},${(span > 0 ? 16 - (v - min) / span * 14 : 9).toFixed(1)}`).join(' ');
    const r = r1 > 0 ? `<span class="r">(${up ? '+' : ''}${(n / r1).toFixed(1)}R)</span>` : '';
    return { cls: up ? 'up' : 'down', html: `<div class="islpill lx-isl-opt2"><svg class="islspark" width="46" height="18" viewBox="0 0 46 18" aria-hidden="true"><polyline points="${line}" fill="none" stroke="var(--${up ? 'win' : 'loss'})" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="isl-lbl">${word}</span><span class="isl-val ${up ? 'pos' : 'neg'}">${up ? '+' : '−'}$${Math.abs(n).toFixed(2)}</span>${r}</div>` };
  }
  function openTotal(positions) {
    return positions.reduce((a, p) => a + (Number(p.profit) || 0) + (Number(p.swap) || 0), 0);
  }

  async function updateOpenChip() {
    const el = document.getElementById('openChip');
    const api = typeof window !== 'undefined' && window.ledgerFS && window.ledgerFS.tpManager;
    if (!el || openBusy || Date.now() < openWait) return;
    openBusy = true;
    let positions = [];
    try {
      const r = api && api.request ? await api.request('get_positions', {}) : null;
      if (r && r.ok && r.data && Array.isArray(r.data.positions)) positions = r.data.positions;
      else openWait = Date.now() + 10000;
    } catch (e) { openWait = Date.now() + 10000; }
    const key = positions.map(p => p.ticket).sort().join(',');
    if (key !== openKey) { openKey = key; openPts = [0]; }
    if (positions.length) openPts = openPts.concat(openTotal(positions)).slice(-60);
    let r1 = 0;
    try { if (typeof lxToday === 'function') r1 = (lxToday() || {}).r1 || 0; } catch (e) {}
    const pill = buildOpenPill(positions, openPts, r1, document.documentElement.lang);
    el.className = 'todaychip ' + pill.cls;
    if (el._html !== pill.html) { el._html = pill.html; el.innerHTML = pill.html; }
    openBusy = false;
  }

  if (typeof document !== 'undefined') setInterval(updateOpenChip, 2000);

  function renderDashboard(containerId) {
    if (typeof document === 'undefined') return;
    const host = document.getElementById(containerId || 'dashboardRoot');
    if (!host) return;

    let camps = [], tradesArr = [], oppsArr = [];
    try { if (typeof mtAnVisibleCampaigns === 'function') camps = mtAnVisibleCampaigns() || []; } catch (e) {}
    try { if (typeof trades !== 'undefined' && Array.isArray(trades)) tradesArr = trades; } catch (e) {}
    try { if (typeof opportunities !== 'undefined' && Array.isArray(opportunities)) oppsArr = opportunities; } catch (e) {}

    const now = new Date();
    if (calViewYear === null || calViewMonth === null) {
      calViewYear = now.getFullYear();
      calViewMonth = now.getMonth();
    }
    const calViewDate = new Date(calViewYear, calViewMonth, 1);
    const s = computeDashboardSummary(camps, tradesArr, oppsArr, currentRange, now);

    // Recent campaigns for Inbox (most recent 5 in all visible campaigns, unlogged badge count)
    const recentCamps = camps.slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return tb - ta;
    }).slice(0, 5);

    const inboxRows = recentCamps.map(c => {
      let linkedTr = null;
      try { if (typeof mtAnTradeForCampaign === 'function') linkedTr = mtAnTradeForCampaign(c); } catch (e) {}
      return { camp: c, linkedTr };
    });
    const totalUnjournaled = camps.filter(c => {
      try { return typeof mtAnTradeForCampaign === 'function' ? !mtAnTradeForCampaign(c) : true; } catch (e) { return true; }
    }).length;

    let calChain = {};
    let calMt5Map = null;
    try { if (typeof computeChain === 'function') calChain = computeChain() || {}; } catch (e) {}
    try { if (typeof calMt5Days === 'function') calMt5Map = calMt5Days(); } catch (e) {}
    const resolveDay = (typeof calResolveDay === 'function')
      ? (key => {
        try {
          if (typeof calIsSkipped === 'function' && calIsSkipped(key)) return { pnl: null };
          return calResolveDay(key, calMt5Map);
        } catch (e) { return null; }
      })
      : null;

    const cal = buildMiniCalendarHtml(s.allDayPl, calViewDate, now, calChain, resolveDay);
    const maxSessAbs = Math.max(1, ...s.sessions.map(x => Math.abs(x.pl)));
    const tagColors = ['var(--lx-s1, var(--gold))', 'var(--lx-s2, var(--win))', 'var(--lx-s3, #38BDF8)', 'var(--lx-s4, #A78BFA)'];

    const pfText = s.profitFactor == null ? '—' : (s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2));
    const rrText = s.avgRR != null ? `1:${s.avgRR.toFixed(2)}` : '';
    const wrText = s.winRate == null ? '—' : `${s.winRate.toFixed(1)}%`;
    const ddLabel = currentRange === 'today' ? 'Worst Point Today' : 'Max Drawdown';
    const ddVal = currentRange === 'today'
      ? (s.trough < 0 ? fmtMoney(s.trough) : '$0.00')
      : (s.maxDd > 0 ? `-${fmtMoney(s.maxDd).replace('+', '')}` : '$0.00');
    const ddSub = s.peak > 0 ? `Best: ${fmtMoney(s.peak)} · peak` : 'Peak-to-trough in range';

    const chainSlots = s.recentDays.length ? s.recentDays : [{ pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }];
    let dailyTargetVal = 0;
    try {
      if (currentRange === 'today') {
        const ch = calChain[localDayKey(now)];
        if (ch && ch.targetVal > 0) dailyTargetVal = ch.targetVal;
      }
    } catch (e) {}

    const pva = (() => { try { const r = buildPlanVsActual(s.scopedCamps, currentRange, now, calChain, dailyTargetVal); return r || null; } catch (e) { return null; } })();
    const unitMode = getDashUnit();
    const layout = getDashLayout();
    const layoutCustom = isDashLayoutCustom(layout);
    const dndOn = isDashDndEnabled();

    host.innerHTML = `
      <div class="dash-wrap${dndOn ? ' dnd-on' : ''}">
        <!-- Toolbar (Clean: Title + Range Switcher + DnD Reset when active) -->
        ${dndOn && layoutCustom ? `<div class="dash-toolbar dash-toolbar-reset"><button type="button" class="dash-reset-btn" id="dashResetLayoutBtn">↺ Reset layout</button></div>` : ''}

        ${buildNextTradeHtml()}

        <!-- ROW 1: Exact 5-Card KPI Strip -->
        <div class="dash-row-slot" data-dash-row="kpis">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="kpis" title="Drag row up or down">⋮⋮</button>
        <div class="dash-kpis">
          <div class="dash-kpi hero" data-dash-card="net" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl dash-kpi-lbl-sw"><span title="XAUUSD Net P&amp;L · ${escHtml(s.title)}">Net P&amp;L</span>
              <span class="dash-hero-sw"><span class="dash-range">${[['today', 'D', 'Today'], ['week', 'W', 'This Week'], ['month', 'M', 'This Month']].map(r => `<button type="button" data-dash-range="${r[0]}" class="${currentRange === r[0] ? 'active' : ''}" title="${r[2]} (whole Dashboard)">${r[1]}</button>`).join('')}</span>${unitSwitchHtml()}</span></div>
            <div class="dash-hero-period">${escHtml(s.title)}</div>
            <div class="dash-kpi-mid">
              <span class="dash-kpi-num ${s.netPl >= 0 ? 'dash-amber' : 'dash-loss'}">${unitMode === 'R' ? (s.totalR != null ? fmtR(s.totalR, 2) : '—') : fmtMoney(s.netPl)}</span>
              ${buildSparklineSvg(s.eqPoints)}
            </div>
            ${unitMode === 'R' ? `<div class="dash-kpi-foot">
              <span class="${s.netPl >= 0 ? 'dash-win' : 'dash-loss'}" style="font-weight:700;">${s.totalR != null && s.totalCamps ? `Avg ${fmtR(s.totalR / s.totalCamps, 2)}/camp` : 'no R yet'}</span>
              <span>${fmtMoney(s.netPl)}</span>
            </div>` : `<div class="dash-kpi-foot">
              <span class="${s.netPl >= 0 ? 'dash-win' : 'dash-loss'}" style="font-weight:700;">${s.totalR != null ? `${s.totalR >= 0 ? '+' : ''}${s.totalR.toFixed(1)}R` : `${s.totalCamps} camps`}</span>
              <span>${s.netPerLot != null ? `${fmtMoney(s.netPerLot, 0)}/lot · ` : ''}${s.totalLots.toFixed(2)}L</span>
            </div>`}
          </div>

          <div class="dash-kpi row-flex" data-dash-card="wr" data-dash-group="kpis" draggable="true">
            <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
              <div class="dash-kpi-lbl">Win Rate</div>
              <div class="dash-kpi-num">${wrText}</div>
              <div class="dash-kpi-foot">${s.wins} Wins / ${s.losses} Losses</div>
            </div>
            ${buildWinDonutSvg(s.winRate)}
          </div>

          <div class="dash-kpi" data-dash-card="pf" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">Profit Factor · R:R</div>
            <div class="dash-kpi-inline">
              <span class="dash-kpi-num">${pfText}</span>
              ${rrText ? `<span class="dash-win" style="font-size:12px;font-weight:600;">${rrText}</span>` : ''}
            </div>
            <div class="dash-kpi-foot">Win ${s.avgWin != null ? fmtMoney(s.avgWin, 0) : '—'} / Loss ${s.avgLoss != null ? `-$${Math.round(s.avgLoss)}` : '—'}</div>
          </div>

          <div class="dash-kpi" data-dash-card="dd" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">${ddLabel}</div>
            <div class="dash-kpi-num ${s.maxDd > 0 || s.trough < 0 ? 'dash-loss' : ''}">${ddVal}</div>
            <div class="dash-kpi-foot">${ddSub}</div>
          </div>

          <div class="dash-kpi" data-dash-card="hold" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">Avg Hold &amp; Giveback</div>
            <div class="dash-kpi-num">${fmtHold(s.avgHoldMin)}</div>
            <div class="dash-kpi-foot">${s.totalCamps} campaigns · ${s.avgGiveback != null ? `$${Math.round(s.totalGiveback)} left` : '—'}</div>
          </div>

        </div>
        </div>

        <!-- ROW 2: Action Workspace (MT5 Positions Inbox + Missed Opportunities) -->
        <div class="dash-row-slot" data-dash-row="row2">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row2" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row2">
          <div class="dash-card" data-dash-card="inbox" data-dash-group="row2" draggable="true">
            <div class="dash-card-hd">
              <div class="dash-card-title">
                <h3>MT5 Positions Inbox</h3>
                <span class="dash-pill ${totalUnjournaled > 0 ? 'loss' : 'win'}">${totalUnjournaled} unjournaled</span>
              </div>
              <span class="dash-card-sub">1-click Journal (auto-linked) or M1–H1 Candle + Tail Chart</span>
            </div>
            ${inboxRows.length ? `<div class="dash-inbox-wrap">
              <table class="dash-inbox-tbl">
                <thead>
                  <tr>
                    <th>ID / NY</th>
                    <th>Dir / Lots</th>
                    <th>P&amp;L / Left</th>
                    <th>MAE / MFE</th>
                    <th>Tags / Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${inboxRows.map(({ camp: c, linkedTr }, idx) => {
                    const pl = Number(c.realizedPl) || 0;
                    const left = (typeof c.giveback === 'number' && c.giveback > 0) ? `(-$${Math.round(c.giveback)})` : '';
                    const isLong = String(c.direction || '').toUpperCase().startsWith('B') || String(c.direction || '').toUpperCase() === 'LONG';
                    const maeTxt = typeof c.maeR === 'number' ? `${c.maeR.toFixed(2)}R` : (typeof c.maeUsd === 'number' ? `-$${Math.round(Math.abs(c.maeUsd))}` : '—');
                    const mfeTxt = typeof c.mfeR === 'number' ? `+${c.mfeR.toFixed(2)}R` : (typeof c.mfeUsd === 'number' ? `+$${Math.round(Math.abs(c.mfeUsd))}` : '—');
                    const statusHtml = linkedTr
                      ? ((linkedTr.tags || []).slice(0, 2).map(tg => `<span class="dash-tag-chip">${escHtml(tg)}</span>`).join('') || '<span class="dash-win" style="font-weight:600;">✓ Linked</span>')
                      : '<span class="dash-amber" style="font-weight:600;">● Unjournaled</span>';
                    return `<tr>
                      <td><strong>${escHtml(c.id)}</strong> <span class="dash-muted">${escHtml(fmtShortTime(c.openTime || c.closeTime))}</span></td>
                      <td><span class="dash-dir-tag ${isLong ? 'long' : 'short'}">${isLong ? 'LONG' : 'SHORT'}</span> <span class="dash-muted">${Number(c.volume || 0).toFixed(2)}</span>${unitCount(c.volume) ? ` <span class="dash-unit-chip" title="Size in your entry units">${unitCount(c.volume)}</span>` : ''}</td>
                      <td>${(unitMode === 'R' && c.plannedRiskR > 0)
                        ? `<strong class="${pl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtR(pl / c.plannedRiskR, 2)}</strong> <span class="dash-muted">${fmtMoney(pl)}</span>`
                        : `<strong class="${pl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtMoney(pl)}</strong> ${left ? `<span class="dash-muted">${left}</span>` : ''}`}</td>
                      <td><span class="dash-loss">${maeTxt}</span> / <span class="dash-win">${mfeTxt}</span></td>
                      <td>${statusHtml}</td>
                      <td>
                        <button type="button" class="dash-act-btn" data-dash-chart="${idx}">Chart</button>
                        ${linkedTr
                          ? `<button type="button" class="dash-act-btn" data-dash-view-tr="${escHtml(linkedTr.id)}">View</button>`
                          : `<button type="button" class="dash-act-btn dash-link-btn" data-dash-link="${idx}" title="Attach this position to a trade you already logged">\u{1F517} Link</button>
                             <button type="button" class="dash-act-btn primary" data-dash-nav="fastlog">Journal</button>`}
                      </td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>` : `<div class="dash-empty">No MT5 campaigns loaded yet — connect your EA in the MT5 tab.</div>`}
          </div>

          <div class="dash-card dash-live" data-dash-card="live" data-dash-group="row2" draggable="true">
            <div id="dashLiveHost" class="lx-live"></div>
          </div>
        </div>
        </div>

        <!-- ROW 3: Floating Equity Curve (4 Selectable Styles + Giveback Strip) + Mon-Fri Mini Calendar Heatmap -->
        <div class="dash-row-slot" data-dash-row="row3">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row3" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row3">
          <div class="dash-card" data-dash-card="equity" data-dash-group="row3" draggable="true">
            <div style="display:flex;flex-direction:column;gap:8px;flex:1;">
              <div class="dash-card-hd">
                <h3>${currentRange === 'today' ? 'Today vs target' : 'P&amp;L vs plan'}</h3>
                <div class="dash-pva-key">
                  <span class="dash-pva-dot a"></span>Actual
                  <span class="dash-pva-dot p"></span>${currentRange === 'today' ? 'Target' : 'Plan'}
                  ${pva && pva.gap != null ? `<b class="dash-pva-gap ${pva.gap >= 0 ? 'dash-win' : 'dash-loss'}">${pva.gap >= 0 ? '+' : '\u2212'}$${Math.abs(Math.round(pva.gap)).toLocaleString('en-US')} ${pva.gap >= 0 ? 'ahead' : 'behind'}</b>` : ''}
                </div>
              </div>
              ${pva ? pva.svg : `<div class="dash-empty">No closed MT5 campaigns in this range yet.</div>`}
            </div>
          </div>

          <div class="dash-card" data-dash-card="minical" data-dash-group="row3" draggable="true">
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div class="dash-card-hd">
                <h3>Mini Calendar Heatmap (Mon–Fri)</h3>
                <div class="dash-cal-nav">
                  ${unitSwitchHtml()}
                  <button type="button" class="dash-cal-tri" id="dashCalPrev" title="Previous month" aria-label="Previous month">◀</button>
                  <button type="button" class="dash-cal-mo" id="dashCalNow" title="Jump to current month">${escHtml(cal.monthLbl)}</button>
                  <button type="button" class="dash-cal-tri" id="dashCalNext" title="Next month" aria-label="Next month">▶</button>
                </div>
              </div>
              ${cal.gridHtml}
            </div>
            <div class="dash-cal-foot">
              <span class="dash-win">${cal.greenDays} Green</span> · <span class="dash-loss">${cal.redDays} Red</span>${cal.targetHits > 0 ? ` · <span class="dash-amber">✓ ${cal.targetHits} Target</span>` : ''}
            </div>
          </div>
          <div class="dash-card" data-dash-card="opps" data-dash-group="row3" draggable="true">
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="dash-card-hd">
                <h3>Missed Opportunities</h3>
                <span class="dash-pill amber">Queue: ${s.openOpps.length}</span>
              </div>
              ${s.openOpps.length ? `<div class="dash-opp-stack">
                ${s.openOpps.slice(0, 2).map(o => {
                  const dirLbl = o.direction === 'long' ? 'LONG' : o.direction === 'short' ? 'SHORT' : 'OPP';
                  const reason = (o.missReasons && o.missReasons[0])
                    ? (typeof t === 'function' ? t(o.missReasons[0]) : o.missReasons[0])
                    : 'To Review';
                  const note = String(o.notes || '').split('\n')[0].trim() || 'Click to open screenshots & details';
                  return `<div class="dash-opp-card" data-dash-opp="${escHtml(o.id)}">
                    <div class="dash-opp-top">
                      <span class="dash-opp-title">${escHtml((o.date || '').slice(5))} · ${dirLbl}${o.time ? ' · ' + escHtml(o.time) : ''}</span>
                      <span class="dash-loss" style="font-size:11.5px;font-weight:600;">${escHtml(reason)}</span>
                    </div>
                    <div class="dash-opp-note">${escHtml(note)}</div>
                  </div>`;
                }).join('')}
              </div>` : `<div class="dash-empty">No pending missed setups — queue is clean.</div>`}
            </div>
            <button type="button" class="dash-dashed-btn" data-dash-action="log-opp">+ Quick-Log Missed Setup (Ctrl+V)</button>
          </div>
        </div>
        </div>

        <!-- ROW 4: Session Performance | Streak & Discipline | Trade Setup Efficiency -->
        <div class="dash-row-slot" data-dash-row="row4">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row4" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row4">
          <div class="dash-card" data-dash-card="sessions" data-dash-group="row4" draggable="true">
            <div class="dash-card-hd">
              <h3>Session Performance</h3>
              <span class="dash-card-sub">R &amp; Net $</span>
            </div>
            <div class="dash-sess-list">
              ${s.sessions.map(ss => {
                const pct = Math.min(100, (Math.abs(ss.pl) / maxSessAbs) * 100);
                const pos = ss.pl >= 0;
                const rLbl = ss.hasR ? `${ss.r >= 0 ? '+' : ''}${ss.r.toFixed(1)}R ` : '';
                return `<div class="dash-sess-row">
                  <div class="dash-sess-top">
                    <span style="font-weight:500;">${escHtml(ss.name)}</span>
                    <span>
                      ${rLbl ? `<strong class="${pos ? 'dash-win' : 'dash-loss'}" style="margin-right:6px;">${rLbl}</strong>` : ''}
                      <strong class="${pos ? 'dash-win' : 'dash-loss'}">${fmtMoney(ss.pl, 0)}</strong>
                    </span>
                  </div>
                  <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${pct.toFixed(1)}%;background:${pos ? 'var(--win)' : 'var(--loss)'};"></div></div>
                </div>`;
              }).join('')}
            </div>
          </div>

          <div class="dash-card" data-dash-card="streak" data-dash-group="row4" draggable="true">
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="dash-card-hd"><h3>Streak &amp; Discipline</h3></div>
              <div style="font-size:12px;">Current Streak: <strong class="dash-win">${s.curStreak} Green Days</strong></div>
              <div class="dash-chain">
                ${chainSlots.map((d, idx) => `
                  <span class="dash-chain-dot ${d.pl > 0 ? 'win' : d.pl < 0 ? 'loss' : 'flat'}" title="${d.day ? d.day + ': ' + fmtMoney(d.pl) : ''}">${d.pl > 0 ? '✓' : d.pl < 0 ? '✕' : '·'}</span>
                  ${idx < chainSlots.length - 1 ? '<span class="dash-chain-line"></span>' : ''}
                `).join('')}
              </div>
              ${buildDisciplineHeatmapHtml(tradesArr, s.allDayPl, now)}
            </div>
            <div class="dash-gauge-foot">
              <div style="display:flex;flex-direction:column;gap:4px;">
                <div><span class="dash-muted">Best Streak:</span> <strong>${s.bestStreak} Days</strong></div>
                <div><span class="dash-muted">Plan Followed:</span> <strong class="dash-win">${s.planPct != null ? `${s.planPct.toFixed(1)}%` : '—'}</strong></div>
              </div>
              ${buildComplianceGaugeSvg(s.planPct != null ? s.planPct : 0)}
            </div>
          </div>

          <div class="dash-card" data-dash-card="setups" data-dash-group="row4" draggable="true">
            <div class="dash-card-hd">
              <h3>Trade Setup Efficiency</h3>
              ${(() => {
                const sm = getSetupMode();
                return `<div class="dash-setup-seg" id="dashSetupModeSeg" role="tablist" aria-label="Setup grouping mode">
                  <button type="button" class="dash-setup-btn${sm === 'combo' ? ' active' : ''}" data-setup-mode="combo">Combos</button>
                  <button type="button" class="dash-setup-btn${sm === 'single' ? ' active' : ''}" data-setup-mode="single">Single Tags</button>
                </div>`;
              })()}
            </div>
            ${(() => {
              const activeSetups = getSetupMode() === 'combo' ? (s.topCombos || []) : (s.topTags || []);
              return activeSetups.length ? `<div class="dash-setup-wrap">
              ${buildSetupDonutSvg(activeSetups)}
              <div class="dash-setup-legend">
                ${activeSetups.map((tg, idx) => {
                  const wr = Math.round((tg.wins / Math.max(1, tg.count)) * 100);
                  return `<div class="dash-setup-row">
                    <span style="display:flex;align-items:center;gap:6px;overflow:hidden;">
                      <i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${tagColors[idx % tagColors.length]};flex-shrink:0;"></i>
                      <span title="${escHtml(tg.tag)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(tg.tag)}</span>
                    </span>
                    <span style="font-weight:700;white-space:nowrap;">${wr}% <span class="dash-muted" style="font-weight:400;">${tg.pl !== 0 ? fmtMoney(tg.pl, 0) : `${tg.count}×`}</span></span>
                  </div>`;
                }).join('')}
              </div>
            </div>` : `<div class="dash-empty">Tag trades in Log to see setup efficiency here.</div>`;
            })()}
          </div>
        </div>
        </div>
      </div>
    `;

    // Live 1-minute chart card (src/livechart.js keeps its own timer and state)
    if (window.LedgerLive) window.LedgerLive.mount(host.querySelector('#dashLiveHost'));
    wireNextTrade(host);

    // Apply persisted row & card ordering
    const dashWrap = host.querySelector('.dash-wrap');
    if (dashWrap) {
      layout.rows.forEach(rk => {
        const slot = dashWrap.querySelector(`.dash-row-slot[data-dash-row="${rk}"]`);
        if (slot) dashWrap.appendChild(slot);
      });
    }
    ['kpis', 'row2', 'row3', 'row4'].forEach(grp => {
      const slot = host.querySelector(`.dash-row-slot[data-dash-row="${grp}"]`);
      const container = slot?.querySelector('.dash-kpis, .dash-row2, .dash-row3, .dash-row4');
      if (container && Array.isArray(layout[grp])) {
        layout[grp].forEach(ck => {
          const card = container.querySelector(`[data-dash-card="${ck}"]`);
          if (card) container.appendChild(card);
        });
      }
    });

    // Wire Drag & Drop for cards (within row) and row grips (vertical) only when enabled in Settings
    if (!dndOn) {
      host.querySelectorAll('[data-dash-card]').forEach(c => c.setAttribute('draggable', 'false'));
      host.querySelectorAll('.dash-row-grip').forEach(g => { g.hidden = true; });
    } else {
    let dragState = null;
    const clearDndClasses = () => {
      host.querySelectorAll('.dash-dragging, .dash-drag-over, .dash-row-over').forEach(el => {
        el.classList.remove('dash-dragging', 'dash-drag-over', 'dash-row-over');
      });
    };
    host.querySelectorAll('[data-dash-card]').forEach(card => {
      card.addEventListener('dragstart', e => {
        if (e.target.closest('button, select, input, a, textarea')) {
          e.preventDefault();
          return;
        }
        dragState = { type: 'card', group: card.dataset.dashGroup, key: card.dataset.dashCard };
        try { e.dataTransfer.setData('text/plain', card.dataset.dashCard); e.dataTransfer.effectAllowed = 'move'; } catch (err) {}
        card.classList.add('dash-dragging');
      });
      card.addEventListener('dragover', e => {
        if (!dragState || dragState.type !== 'card') return;
        if (card.dataset.dashGroup !== dragState.group || card.dataset.dashCard === dragState.key) return;
        e.preventDefault();
        card.classList.add('dash-drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('dash-drag-over'));
      card.addEventListener('drop', e => {
        if (!dragState || dragState.type !== 'card') return;
        if (card.dataset.dashGroup !== dragState.group || card.dataset.dashCard === dragState.key) return;
        e.preventDefault();
        const arr = layout[dragState.group].slice();
        const from = arr.indexOf(dragState.key), to = arr.indexOf(card.dataset.dashCard);
        if (from >= 0 && to >= 0) {
          arr.splice(from, 1);
          arr.splice(to, 0, dragState.key);
          layout[dragState.group] = arr;
          saveDashLayout(layout);
          clearDndClasses();
          dragState = null;
          renderDashboard(containerId);
        }
      });
      card.addEventListener('dragend', () => { clearDndClasses(); dragState = null; });
    });

    host.querySelectorAll('[data-dash-row-drag]').forEach(grip => {
      grip.addEventListener('dragstart', e => {
        e.stopPropagation();
        const rk = grip.dataset.dashRowDrag;
        dragState = { type: 'row', key: rk };
        try { e.dataTransfer.setData('text/plain', rk); e.dataTransfer.effectAllowed = 'move'; } catch (err) {}
        grip.closest('.dash-row-slot')?.classList.add('dash-dragging');
      });
      grip.addEventListener('dragend', () => { clearDndClasses(); dragState = null; });
    });
    host.querySelectorAll('.dash-row-slot').forEach(slot => {
      slot.addEventListener('dragover', e => {
        if (!dragState || dragState.type !== 'row' || slot.dataset.dashRow === dragState.key) return;
        e.preventDefault();
        slot.classList.add('dash-row-over');
      });
      slot.addEventListener('dragleave', () => slot.classList.remove('dash-row-over'));
      slot.addEventListener('drop', e => {
        if (!dragState || dragState.type !== 'row' || slot.dataset.dashRow === dragState.key) return;
        e.preventDefault();
        const arr = layout.rows.slice();
        const from = arr.indexOf(dragState.key), to = arr.indexOf(slot.dataset.dashRow);
        if (from >= 0 && to >= 0) {
          arr.splice(from, 1);
          arr.splice(to, 0, dragState.key);
          layout.rows = arr;
          saveDashLayout(layout);
          clearDndClasses();
          dragState = null;
          renderDashboard(containerId);
        }
      });
    });

    host.querySelector('#dashResetLayoutBtn')?.addEventListener('click', () => {
      resetDashLayout();
      renderDashboard(containerId);
    });
    }

    // Wire all Dashboard interactions
    host.querySelectorAll('[data-dash-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentRange = btn.getAttribute('data-dash-range') || 'month';
        renderDashboard(containerId);
      });
    });
    host.querySelectorAll('[data-dash-nav]').forEach(el => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-dash-nav');
        if (typeof window.activateTab === 'function') window.activateTab(target);
        else document.querySelector(`.tab[data-tab="${target}"]`)?.click();
      });
    });
    host.querySelectorAll('[data-dash-action="log-opp"]').forEach(el => {
      el.addEventListener('click', () => {
        if (typeof window.activateTab === 'function') window.activateTab('fastlog');
        setTimeout(() => document.getElementById('flTypeOpp')?.click(), 30);
      });
    });
    host.querySelectorAll('[data-dash-action="sync-mt5"]').forEach(el => {
      el.addEventListener('click', () => {
        if (typeof window.mtAnRefreshAll === 'function') window.mtAnRefreshAll();
        else if (typeof window.activateTab === 'function') window.activateTab('stats');
      });
    });
    host.querySelectorAll('[data-dash-chart]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-dash-chart'));
        const row = inboxRows[idx];
        if (row && row.camp && typeof window.mtAnOpenCampaignPop === 'function') {
          window.mtAnOpenCampaignPop(row.camp);
        } else if (typeof window.activateTab === 'function') {
          window.activateTab('stats');
        }
      });
    });
    host.querySelectorAll('[data-dash-link]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const row = inboxRows[Number(btn.getAttribute('data-dash-link'))];
        if (row && row.camp) dashOpenLinkPicker(row.camp, containerId);
      });
    });
    host.querySelectorAll('[data-dash-view-tr]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-dash-view-tr');
        if (id && typeof window.openModal === 'function') window.openModal(id);
      });
    });
    host.querySelectorAll('[data-dash-opp]').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-dash-opp');
        if (id && typeof window.openOppModal === 'function') window.openOppModal(id);
      });
    });
    host.querySelectorAll('#dashSetupModeSeg [data-setup-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        setSetupMode(btn.getAttribute('data-setup-mode'));
        renderDashboard(containerId);
      });
    });
    host.querySelectorAll('[data-dash-unit]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        setDashUnit(btn.getAttribute('data-dash-unit'));
        renderDashboard(containerId);
      });
    });
    host.querySelector('#dashCalPrev')?.addEventListener('click', () => {
      calViewMonth -= 1;
      if (calViewMonth < 0) { calViewMonth = 11; calViewYear -= 1; }
      renderDashboard(containerId);
    });
    host.querySelector('#dashCalNext')?.addEventListener('click', () => {
      calViewMonth += 1;
      if (calViewMonth > 11) { calViewMonth = 0; calViewYear += 1; }
      renderDashboard(containerId);
    });
    host.querySelector('#dashCalNow')?.addEventListener('click', () => {
      const t = new Date();
      calViewYear = t.getFullYear();
      calViewMonth = t.getMonth();
      renderDashboard(containerId);
    });
  }

  return {
    THEME_DEFS,
    THEME_ORDER,
    resolveThemeMeta,
    localDayKey,
    parseAnyDate,
    getRangeBounds,
    filterItemsByRange,
    classifySessionFromDate,
    computeDashboardSummary,
    buildEquitySeries,
    buildPlanVsActual,
    buildMiniCalendarHtml,
    getDashLayout,
    saveDashLayout,
    resetDashLayout,
    isDashDndEnabled,
    setDashDndEnabled,
    renderDashboard,
  };
}));
